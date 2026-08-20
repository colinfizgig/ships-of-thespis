import { displayName } from "./cast.js";
import { parseWithRepair } from "./json-repair.js";
import { chatCompletion } from "./providers.js";

// ---------------------------------------------------------------------------
// Scene brief — the director's call sheet for a living scene, written before
// the first line. It gives every character a situation instead of a room:
// what has just happened, what they are doing as the curtain rises, what
// they know, want, and feel, how they stand toward the others, and how the
// scene opens. It compiles into every prompt as "The scene, as it opens" and
// seeds the ledger, the inner life, and the relationships on round one.
// ---------------------------------------------------------------------------

const clip = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export function normalizeBrief(raw) {
  if (!raw || typeof raw !== "object") return null;
  const brief = {
    premise: clip(raw.premise, 1200),
    moment: clip(raw.moment, 600),
    stakes: clip(raw.stakes, 600),
    opening: { kind: "visitor", speaker: "", text: "" },
    characters: {},
  };
  if (raw.opening && typeof raw.opening === "object") {
    const kind = ["character", "stage", "visitor"].includes(raw.opening.kind) ? raw.opening.kind : "visitor";
    brief.opening = { kind, speaker: clip(raw.opening.speaker, 80), text: clip(raw.opening.text, 800) };
  }
  if (raw.characters && typeof raw.characters === "object") {
    for (const [id, entry] of Object.entries(raw.characters)) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || !entry || typeof entry !== "object") continue;
      const toward = {};
      if (entry.toward && typeof entry.toward === "object") {
        for (const [name, text] of Object.entries(entry.toward)) {
          const n = clip(name, 80);
          const t = clip(text, 400);
          if (n && t) toward[n] = t;
        }
      }
      brief.characters[id] = {
        where: clip(entry.where, 300),
        doing: clip(entry.doing, 300),
        knows: clip(entry.knows, 600),
        wants: clip(entry.wants, 300),
        feels: clip(entry.feels, 300),
        secret: clip(entry.secret, 600),
        toward,
      };
    }
  }
  const empty = !brief.premise && !brief.moment && !brief.stakes && !Object.values(brief.characters).some((c) => Object.values(c).some((v) => (typeof v === "string" ? v : Object.keys(v).length)));
  return empty ? null : brief;
}

// The prompt layer for one character. Their own secret is private; the others'
// entries are not shown (they perceive, they don't read minds).
export function briefSection(brief, figure, { nameOf = (id) => id, visitorName = "the visitor" } = {}) {
  if (!brief) return "";
  const own = brief.characters?.[figure.id] || {};
  const lines = [];
  if (brief.premise) lines.push(`- What has led to this moment: ${brief.premise}`);
  if (brief.moment) lines.push(`- As the scene opens: ${brief.moment}`);
  if (own.where || own.doing) lines.push(`- You: ${[own.where, own.doing].filter(Boolean).join("; ")}`);
  if (own.knows) lines.push(`- What you know going in: ${own.knows}`);
  if (own.wants) lines.push(`- What you want as this begins: ${own.wants}`);
  if (own.feels) lines.push(`- How you feel as this begins: ${own.feels}`);
  if (own.secret) lines.push(`- Yours alone, and not to be revealed: ${own.secret}`);
  for (const [name, text] of Object.entries(own.toward || {})) lines.push(`- Toward ${name}: ${text}`);
  if (brief.stakes) lines.push(`- What this scene is about: ${brief.stakes}`);
  if (!lines.length) return "";
  return `# The scene, as it opens

This is the situation you are in — not a summary you were told, but the last hours as you lived them, and the moment you are standing in now. Everything below is already true when the first word is spoken. Do not recap it; be inside it. Where it contradicts the setting or occasion your role describes, this is where you actually are.

${lines.join("\n")}`;
}

// Seed the continuity ledger from the brief so round one starts inside the
// situation rather than in an empty room.
export function ledgerFromBrief(brief, { cast, nameOf, visitorName }) {
  if (!brief) return null;
  const chars = cast.map((figure) => ({ figure, entry: brief.characters?.[figure.id] || {} }));
  const location = chars.map(({ entry }) => entry.where).find(Boolean) || "";
  const characterState = chars
    .filter(({ entry }) => entry.where || entry.doing)
    .map(({ figure, entry }) => `${nameOf(figure.id)} — ${[entry.where, entry.doing].filter(Boolean).join(", ")}`)
    .join("; ");
  const events = [brief.premise, brief.moment].filter(Boolean).map((text) => text.slice(0, 160));
  const openThreads = brief.stakes ? [brief.stakes.slice(0, 140)] : [];
  const feeling = chars
    .map(({ figure, entry }) => (entry.toward?.[visitorName] ? `${nameOf(figure.id)} — ${entry.toward[visitorName]}` : ""))
    .filter(Boolean)
    .join("; ");
  return { location, characterState, visitorState: "", events, learned: [], feelingTowardVisitor: feeling, openThreads, multi: cast.length > 1 };
}

// Text for the appraiser on the opening round: set each character's mood and
// intention to match the brief.
export function briefForAppraisal(brief, cast, nameOf) {
  if (!brief) return "";
  const lines = [];
  if (brief.premise) lines.push(`Premise: ${brief.premise}`);
  if (brief.moment) lines.push(`As the scene opens: ${brief.moment}`);
  for (const figure of cast) {
    const entry = brief.characters?.[figure.id];
    if (!entry) continue;
    const bits = [];
    if (entry.feels) bits.push(`feels: ${entry.feels}`);
    if (entry.wants) bits.push(`wants: ${entry.wants}`);
    for (const [name, text] of Object.entries(entry.toward || {})) bits.push(`toward ${name}: ${text}`);
    if (bits.length) lines.push(`- ${figure.id} (${nameOf(figure.id)}): ${bits.join("; ")}`);
  }
  return lines.join("\n");
}

// Draft a structured brief from a prose premise (a small utility-model call).
const DRAFT_SYSTEM = `You are a stage director preparing a scene for improvising actors who play fictional characters from novels. Given the premise, you write each character's call sheet — concrete, playable, in the character's terms — and decide how the scene opens. Return JSON only.`;

export async function draftBrief({ provider, premise, cast, playAs, visitor, nameOf }) {
  const roster = cast
    .map((figure) => `- id "${figure.id}": ${displayName(figure)}${figure.id === playAs ? " (played by the visitor)" : ""} — ${figure.manifest?.description || ""}${figure.psyche?.temperament?.core ? ` Nature: ${figure.psyche.temperament.core}` : ""}`)
    .join("\n");
  const visitorLine = playAs ? `The visitor plays ${nameOf(playAs)}.` : visitor?.name ? `The visitor is ${visitor.name}${visitor.description ? ` — ${visitor.description}` : ""}.` : "The visitor is an unnamed stranger present in the scene.";
  const aiIds = cast.filter((f) => f.id !== playAs).map((f) => f.id);
  const raw = await chatCompletion({
      tag: "brief-draft",
    provider,
    system: DRAFT_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Characters present:
${roster}
${visitorLine}

Premise (from the director): ${premise}

Write the scene brief. For EACH character listed with an id (including a played one), fill their call sheet from THEIR point of view. Return:
{
  "premise": "two or three sentences: what has led to this moment, as fact",
  "moment": "one or two sentences: the instant the curtain rises — who is where, doing what, mid-what",
  "stakes": "one sentence: what this scene is really about / what could change",
  "characters": {
    "<id>": {
      "where": "where they are, physically, one phrase",
      "doing": "what they were doing as the scene opens, one phrase",
      "knows": "what they know going in that matters — and what they do NOT know, if it matters",
      "wants": "one concrete want as this begins, in their terms",
      "feels": "how they feel as this begins, a few words",
      "secret": "something they are hiding in this scene, or empty",
      "toward": { "<name of another present person, e.g. ${[...cast.map((f) => displayName(f)), visitor?.name].filter(Boolean).slice(0, 3).join(" / ")}>": "how they stand toward them right now, one sentence" }
    }
  },
  "opening": { "kind": "character|stage|visitor", "speaker": "id of the character who speaks first if kind is character (one of ${aiIds.join(", ") || "none"})", "text": "if character: a private note on their first beat; if stage: the stage note the scene opens on (present tense, one or two sentences, no dialogue); if visitor: empty" }
}
Keep every field short and concrete. Never invent facts that contradict the characters' stories; the premise may diverge from the book only where the director's premise says so.`,
      },
    ],
    temperature: 0.5,
    maxTokens: 1400,
    responseFormat: { type: "json_object" },
  });
  const { parsed } = await parseWithRepair({ raw, provider });
  const brief = normalizeBrief(parsed);
  if (!brief) throw new Error("The model did not return a usable brief");
  // Only present characters keep entries; opening speaker must be AI-driven.
  const present = new Set(cast.map((f) => f.id));
  for (const id of Object.keys(brief.characters)) if (!present.has(id)) delete brief.characters[id];
  if (brief.opening.kind === "character" && !aiIds.includes(brief.opening.speaker)) brief.opening.speaker = aiIds[0] || "";
  return brief;
}
