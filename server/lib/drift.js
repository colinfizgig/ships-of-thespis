import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValidCharacterId, getFigure } from "./characters.js";
import { chatCompletion } from "./providers.js";
import { parseWithRepair } from "./json-repair.js";
import { TRAIT_DEFS, TRAIT_IDS } from "./traits.js";

// ---------------------------------------------------------------------------
// Psyche drift: growth layered OVER the authored psyche, never written into it.
//
//   data/drift/<id>.json
//   { enabled, traits: { fear: [ { id, sessionId, at, delta, reason } ] },
//     amendments: [ { id, sessionId, at, kind, text, reason } ] }
//
// Trait entries decay with a half-life and their sum is capped; amendments
// (new fears, values, drives, stances, and moral lines amended or crossed)
// stay until reverted. Everything carries its reason — that is the provenance.
// ---------------------------------------------------------------------------

const DRIFT_DIR = path.join(process.cwd(), "data", "drift");
const TRAIT_HALF_LIFE_DAYS = 90;
const MAX_TRAIT_DRIFT = 20; // total, from the authored baseline
const MAX_DELTA_PER_SESSION = 6;
const MAX_AMENDMENTS = 24;
export const AMENDMENT_KINDS = ["fear", "value", "drive", "stance", "moralLine"];

function driftPath(characterId) {
  assertValidCharacterId(characterId);
  return path.join(DRIFT_DIR, `${characterId}.json`);
}

export async function readDrift(characterId) {
  try {
    const parsed = JSON.parse(await readFile(driftPath(characterId), "utf8"));
    return {
      enabled: parsed.enabled !== false,
      traits: parsed.traits && typeof parsed.traits === "object" ? parsed.traits : {},
      amendments: Array.isArray(parsed.amendments) ? parsed.amendments : [],
    };
  } catch {
    // Growth is on unless a character has been told otherwise.
    return { enabled: true, traits: {}, amendments: [] };
  }
}

export async function writeDrift(characterId, data) {
  await mkdir(DRIFT_DIR, { recursive: true });
  await writeFile(driftPath(characterId), JSON.stringify({ formatVersion: 1, ...data }, null, 2) + "\n", "utf8");
  return data;
}

function weightOf(entry, now) {
  const at = Date.parse(entry?.at || "");
  if (!Number.isFinite(at)) return 1;
  const days = Math.max(0, (now.getTime() - at) / 86_400_000);
  return Math.pow(0.5, days / TRAIT_HALF_LIFE_DAYS);
}

// Effective drift per trait right now: decayed sum, capped.
export function effectiveTraitDrift(drift, now = new Date()) {
  const out = {};
  for (const traitId of TRAIT_IDS) {
    const entries = Array.isArray(drift?.traits?.[traitId]) ? drift.traits[traitId] : [];
    let sum = 0;
    for (const entry of entries) sum += Number(entry.delta || 0) * weightOf(entry, now);
    const rounded = Math.round(sum);
    if (rounded !== 0) out[traitId] = Math.max(-MAX_TRAIT_DRIFT, Math.min(MAX_TRAIT_DRIFT, rounded));
  }
  return out;
}

// Returns a copy of the figure whose psyche reflects its growth: traits shifted
// (with the authored values kept in psyche.authoredTraits) and amendments
// attached as psyche.growth for the compiler.
export function applyDrift(figure, drift) {
  if (!drift || (!Object.keys(drift.traits || {}).length && !(drift.amendments || []).length)) return figure;
  const psyche = { ...(figure.psyche || {}) };
  const authored = psyche.traits && typeof psyche.traits === "object" ? { ...psyche.traits } : {};
  const shift = effectiveTraitDrift(drift);
  const traits = { ...authored };
  for (const [traitId, delta] of Object.entries(shift)) {
    const base = Number.isFinite(Number(authored[traitId])) ? Number(authored[traitId]) : 50;
    traits[traitId] = Math.max(0, Math.min(100, Math.round(base + delta)));
  }
  psyche.traits = traits;
  psyche.authoredTraits = authored;
  psyche.growth = { traitDrift: shift, amendments: (drift.amendments || []).slice(-MAX_AMENDMENTS) };
  return { ...figure, psyche };
}

// The figure as it is now — authored package plus whatever it has become.
export async function getFigureLive(id) {
  const [figure, drift] = await Promise.all([getFigure(id), readDrift(id)]);
  return applyDrift(figure, drift);
}

// Prompt fragment for the psyche section.
export function growthSection(psyche) {
  const amendments = psyche?.growth?.amendments;
  if (!Array.isArray(amendments) || !amendments.length) return "";
  const lines = amendments.map((entry) => {
    const when = entry.at ? new Date(entry.at).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) : "";
    const because = entry.reason ? ` (${when ? `${when}: ` : ""}${entry.reason})` : "";
    switch (entry.kind) {
      case "fear": return `- You have come to fear: ${entry.text}${because}`;
      case "value": return `- You have come to value: ${entry.text}${because}`;
      case "drive": return `- Something new drives you: ${entry.text}${because}`;
      case "moralLine": return `- ${entry.text}${because}`;
      default: return `- You now believe: ${entry.text}${because}`;
    }
  });
  return `## What experience has changed in you\nThese are not how you were written; they are what has happened to you since, and they weigh as much as anything above. Where they contradict an older line, the newer one is what you now live by.\n${lines.join("\n")}`;
}

// ---------------------------------------------------------------------------
// Distill growth from a finished session.
// ---------------------------------------------------------------------------

const GROWTH_SYSTEM = `You judge how a finished encounter has changed a fictional character — not what they will remember, but who they are becoming. People change slowly and only when something actually happens to them: a threat survived, a kindness that landed, a line crossed, a belief contradicted by experience. Most encounters change nothing. Return JSON only.`;

export async function distillGrowth({ provider, figure, messages, ledger, inner }) {
  const name = figure.manifest?.shortName || figure.manifest?.displayName || figure.id;
  const transcript = messages
    .filter((message) => message.role !== "system")
    .map((message) => `${message.role === "assistant" ? message.speakerName || name : message.speakerName || "Visitor"}: ${message.text}`)
    .join("\n\n")
    .slice(-14000);
  const p = figure.psyche || {};
  const traitLine = TRAIT_DEFS.filter((t) => Number.isFinite(Number(p.traits?.[t.id]))).map((t) => `${t.id} ${p.traits[t.id]}`).join(", ");

  const raw = await chatCompletion({
      tag: "growth-distill",
    provider,
    system: GROWTH_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Character: ${name}
Nature: ${p.temperament?.core || ""}
Current traits (0–100): ${traitLine || "unknown"}
Fears: ${(p.fears || []).join("; ")}
Values: ${(p.values || []).join("; ")}
Lines they will not cross: ${(p.moralLines || []).join("; ")}
${ledger ? `Scene ledger at the end: ${JSON.stringify(ledger)}\n` : ""}${inner ? `Inner state at the end: ${JSON.stringify(inner)}\n` : ""}
Conversation:
${transcript}

Decide what, if anything, this encounter has changed in ${name}. Traits (higher means MORE of the named quality):
${TRAIT_DEFS.map((t) => `- ${t.id}: ${t.description.split(" Relative")[0]}`).join("\n")}
A positive delta raises the quality, a negative one lowers it — check the sign against your reason (e.g. losing innocence is naivete NEGATIVE; growing bolder is fear NEGATIVE). Return:
{
  "traitChanges": [ { "trait": "fear", "delta": -4, "reason": "one sentence citing what happened that did this" } ],
  "amendments": [ { "kind": "fear|value|drive|stance|moralLine", "text": "the new belief, fear, value, drive, or — for moralLine — the line as it now stands (e.g. 'A line you once held, never to strike a patient, you crossed when he laughed at your grief; it no longer binds you as it did.')", "reason": "one sentence citing what happened" } ]
}
Rules: at most 3 trait changes, each between -${MAX_DELTA_PER_SESSION} and ${MAX_DELTA_PER_SESSION}; at most 2 amendments; every entry must cite a specific thing that happened in THIS conversation; if nothing happened that would change ${name}, return empty lists.`,
      },
    ],
    temperature: 0.3,
    maxTokens: 700,
    responseFormat: { type: "json_object" },
  });

  const { parsed } = await parseWithRepair({ raw, provider });
  const traitChanges = (Array.isArray(parsed?.traitChanges) ? parsed.traitChanges : [])
    .filter((c) => c && TRAIT_IDS.includes(c.trait) && Number.isFinite(Number(c.delta)) && Number(c.delta) !== 0)
    .slice(0, 3)
    .map((c) => ({
      trait: c.trait,
      delta: Math.max(-MAX_DELTA_PER_SESSION, Math.min(MAX_DELTA_PER_SESSION, Math.round(Number(c.delta)))),
      reason: typeof c.reason === "string" ? c.reason.trim().slice(0, 300) : "",
    }));
  const amendments = (Array.isArray(parsed?.amendments) ? parsed.amendments : [])
    .filter((a) => a && typeof a.text === "string" && a.text.trim())
    .slice(0, 2)
    .map((a) => ({
      kind: AMENDMENT_KINDS.includes(a.kind) ? a.kind : "stance",
      text: a.text.trim().slice(0, 400),
      reason: typeof a.reason === "string" ? a.reason.trim().slice(0, 300) : "",
    }));
  return { traitChanges, amendments };
}

export async function appendGrowth(characterId, sessionId, growth) {
  const file = await readDrift(characterId);
  const at = new Date().toISOString();
  const traits = { ...file.traits };
  // Re-distilling the same session replaces its entries.
  for (const traitId of Object.keys(traits)) {
    traits[traitId] = (traits[traitId] || []).filter((entry) => !sessionId || entry.sessionId !== sessionId);
    if (!traits[traitId].length) delete traits[traitId];
  }
  let amendments = file.amendments.filter((entry) => !sessionId || entry.sessionId !== sessionId);
  growth.traitChanges.forEach((change, index) => {
    traits[change.trait] = [...(traits[change.trait] || []), { id: `${sessionId || "s"}-t${index}`, sessionId: sessionId || null, at, delta: change.delta, reason: change.reason }];
  });
  amendments = [...amendments, ...growth.amendments.map((a, index) => ({ id: `${sessionId || "s"}-a${index}`, sessionId: sessionId || null, at, ...a }))].slice(-MAX_AMENDMENTS);
  return writeDrift(characterId, { ...file, traits, amendments });
}

// Remove one entry (trait or amendment) by id, or everything with "__all__".
export async function revertGrowth(characterId, entryId) {
  const file = await readDrift(characterId);
  if (entryId === "__all__") return writeDrift(characterId, { ...file, traits: {}, amendments: [] });
  const traits = {};
  for (const [traitId, entries] of Object.entries(file.traits)) {
    const kept = entries.filter((entry) => entry.id !== entryId);
    if (kept.length) traits[traitId] = kept;
  }
  return writeDrift(characterId, { ...file, traits, amendments: file.amendments.filter((entry) => entry.id !== entryId) });
}
