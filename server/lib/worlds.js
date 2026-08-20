import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseWithRepair } from "./json-repair.js";
import { chatCompletion } from "./providers.js";
import { batchPassages, segmentText } from "./textscan.js";
import { estimateTokens } from "./tokens.js";

// ---------------------------------------------------------------------------
// Worlds: a story world as a first-class package that characters can be
// native to. Built from one or more texts (a novel, a stack of pulp stories,
// a Wikipedia article, an original synopsis) by extracting world evidence in
// batches and synthesizing a WORLD BIBLE + a keyword lorebook.
//
//   worlds/<id>/world.json
//   { id, name, description, sources:[{name, kind, chars}], notes, bible,
//     entries:[lorebook], tokenBudget, generatedAt, provider }
//
// Several texts blend into ONE world; the bible records the seams.
// ---------------------------------------------------------------------------

export const WORLDS_ROOT = path.join(process.cwd(), "worlds");
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const MAX_BATCHES_PER_SOURCE = 14;
const BATCH_TOKENS = 5000;

export const WORLD_NOTE_TYPES = ["setting", "place", "era", "technology", "rules", "society", "manners", "faction", "figure", "event", "conflict", "everyday", "tone", "vocabulary", "object"];

export function assertValidWorldId(id) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) throw Object.assign(new Error("Invalid world id"), { statusCode: 400 });
  const dir = path.join(WORLDS_ROOT, id);
  if (!path.resolve(dir).startsWith(WORLDS_ROOT + path.sep)) throw Object.assign(new Error("Invalid world id"), { statusCode: 400 });
  return dir;
}

export function slugify(name) {
  return String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "world";
}

export async function listWorlds() {
  let entries = [];
  try {
    entries = await readdir(WORLDS_ROOT, { withFileTypes: true });
  } catch {
    return [];
  }
  const worlds = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue;
    try {
      const world = JSON.parse(await readFile(path.join(WORLDS_ROOT, entry.name, "world.json"), "utf8"));
      worlds.push({ id: world.id || entry.name, name: world.name || entry.name, description: world.description || "", sources: world.sources || [], generatedAt: world.generatedAt || null, entries: (world.entries || []).length, era: world.bible?.era || "" });
    } catch {
      // Not a world package.
    }
  }
  return worlds.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getWorld(id) {
  const dir = assertValidWorldId(id);
  const world = JSON.parse(await readFile(path.join(dir, "world.json"), "utf8"));
  return { ...world, id: world.id || id };
}

export async function getWorldOrNull(id) {
  try {
    return await getWorld(id);
  } catch {
    return null;
  }
}

export async function saveWorld(world) {
  const dir = assertValidWorldId(world.id);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "world.json"), JSON.stringify({ formatVersion: 1, ...world }, null, 2) + "\n", "utf8");
  return world;
}

export async function trashWorld(id) {
  const dir = assertValidWorldId(id);
  const trash = path.join(process.cwd(), "data", "trash");
  await mkdir(trash, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await rename(dir, path.join(trash, `world-${id}-${stamp}`));
}

// The bible as compact prose for a character's prompt (constant lore).
export function bibleText(bible, { maxChars = 2200 } = {}) {
  if (!bible || typeof bible !== "object") return "";
  const lines = [];
  if (bible.setting) lines.push(`Where and when: ${bible.setting}`);
  if (bible.era) lines.push(`The era: ${bible.era}`);
  if (bible.technologyOrRules) lines.push(`How things work here: ${bible.technologyOrRules}`);
  if (bible.socialOrder) lines.push(`How society is ordered: ${bible.socialOrder}`);
  if (Array.isArray(bible.manners) && bible.manners.length) lines.push(`Manners and expectations: ${bible.manners.slice(0, 6).join("; ")}`);
  if (Array.isArray(bible.factions) && bible.factions.length) lines.push(`Powers and factions: ${bible.factions.slice(0, 6).map((f) => (typeof f === "string" ? f : `${f.name} — ${f.note}`)).join("; ")}`);
  if (Array.isArray(bible.figures) && bible.figures.length) lines.push(`Names everyone knows: ${bible.figures.slice(0, 8).map((f) => (typeof f === "string" ? f : `${f.name} (${f.role})`)).join("; ")}`);
  if (Array.isArray(bible.timeline) && bible.timeline.length) lines.push(`What has happened: ${bible.timeline.slice(0, 10).map((t) => (typeof t === "string" ? t : `${t.when}: ${t.event}`)).join("; ")}`);
  if (Array.isArray(bible.conflicts) && bible.conflicts.length) lines.push(`What is at stake: ${bible.conflicts.slice(0, 4).join("; ")}`);
  if (bible.everydayLife) lines.push(`Everyday life: ${bible.everydayLife}`);
  if (bible.dangers) lines.push(`Dangers: ${bible.dangers}`);
  if (bible.tone) lines.push(`The feel of this world: ${bible.tone}`);
  if (Array.isArray(bible.vocabulary) && bible.vocabulary.length) lines.push(`Words of this world: ${bible.vocabulary.slice(0, 16).join(", ")}`);
  let text = lines.map((l) => `- ${l}`).join("\n");
  if (text.length > maxChars) text = text.slice(0, maxChars) + "…";
  return text;
}

// The lorebook a character inherits from its world: a constant "bible"
// entry plus the world's keyed entries.
export function worldEntriesFor(world) {
  const entries = [];
  const summary = bibleText(world.bible);
  if (summary) entries.push({ id: `world-${world.id}-bible`, title: world.name || "The world", keys: [], content: summary, constant: true, priority: 30, scanDepth: 4 });
  for (const entry of world.entries || []) if (entry?.id && entry?.content) entries.push({ ...entry, id: `world-${world.id}-${entry.id}` });
  return entries;
}

// ---------------------------------------------------------------------------
// Fetching a Wikipedia article as plain text.
// ---------------------------------------------------------------------------

export async function fetchWikipedia(titleOrUrl, { lang = "en" } = {}) {
  let title = String(titleOrUrl || "").trim();
  let language = lang;
  const match = title.match(/^https?:\/\/([a-z-]+)\.wikipedia\.org\/wiki\/([^#?]+)/i);
  if (match) {
    language = match[1];
    title = decodeURIComponent(match[2]).replace(/_/g, " ");
  }
  if (!title) throw new Error("Give a Wikipedia article title or URL");
  const url = `https://${language}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(title)}`;
  const response = await fetch(url, { headers: { "User-Agent": "ShipsOfThespis/0.1 (local character sandbox; contact: local user)" } });
  if (!response.ok) throw new Error(`Wikipedia answered ${response.status}`);
  const data = await response.json();
  const pages = data?.query?.pages || {};
  const page = Object.values(pages)[0];
  if (!page || page.missing !== undefined || !page.extract) throw new Error(`No article found for "${title}"`);
  return { title: page.title, text: page.extract, url: `https://${language}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}` };
}

// ---------------------------------------------------------------------------
// Building a world from sources.
// ---------------------------------------------------------------------------

const EXTRACT_SYSTEM = `You are a meticulous researcher building a WORLD BIBLE from a text: the setting, era, how things work, how people live and speak, who holds power, what has happened, what is at stake. You extract only what the text supports. Return JSON only.`;

async function extractWorldNotes({ provider, sourceName, batch, batchIndex, batchCount, signal }) {
  const passages = batch.map((hit) => `[Passage ${hit.index}]\n${hit.text}`).join("\n\n");
  const raw = await chatCompletion({
    tag: "world-notes",
    provider,
    system: EXTRACT_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Source: ${sourceName}. Batch ${batchIndex + 1} of ${batchCount}.

${passages}

From these passages ONLY, extract notes about the WORLD (not about any one character's inner life). Return:
{ "notes": [ { "type": "one of ${WORLD_NOTE_TYPES.join(" | ")}", "note": "one concrete sentence", "quote": "a short verbatim phrase that supports it (under 160 characters), or empty" } ] }

Type meanings — setting (where/when at large), place (a specific location and what it is like), era (period, its texture), technology (machines, tools, transport, weapons, medicine), rules (how magic/science/law/economy works, what is possible and impossible), society (classes, roles, who defers to whom, family, work), manners (forms of address, courtesy, taboos, what may not be said), faction (groups, powers, institutions), figure (a named person of public standing — who they are to this world), event (something that happened, when), conflict (what is contested, feared, fought over), everyday (food, dress, money, housing, routines), tone (the feel — grim, wry, lush), vocabulary (words, slang, titles, names for things), object (a thing of significance). Aim for 6-14 notes for a rich batch. Never invent.`,
      },
    ],
    temperature: 0.2,
    maxTokens: 2200,
    responseFormat: { type: "json_object" },
    signal,
  });
  const { parsed } = await parseWithRepair({ raw, provider });
  return (Array.isArray(parsed?.notes) ? parsed.notes : [])
    .filter((n) => n && typeof n.note === "string" && n.note.trim())
    .map((n) => ({ type: WORLD_NOTE_TYPES.includes(n.type) ? n.type : "setting", note: n.note.trim().slice(0, 300), quote: typeof n.quote === "string" ? n.quote.trim().slice(0, 160) : "", source: sourceName }));
}

function notesDigest(notes, maxChars = 14000) {
  const byType = {};
  for (const note of notes) (byType[note.type] ||= []).push(note);
  const parts = [];
  for (const type of WORLD_NOTE_TYPES) {
    const list = byType[type];
    if (!list?.length) continue;
    parts.push(`## ${type}\n${list.map((n) => `- ${n.note}${n.quote ? ` ("${n.quote}")` : ""} [${n.source}]`).join("\n")}`);
  }
  let text = parts.join("\n\n");
  if (text.length > maxChars) text = text.slice(0, maxChars) + "\n…(notes truncated)";
  return text;
}

const SYNTH_SYSTEM = `You are a dramaturg and world-builder. From research notes on one or more texts you write a WORLD BIBLE that original characters can be born into and live in truthfully, and a keyword lorebook of the world's places, powers, events, and things. Faithful to the notes first, vivid second. Return JSON only.`;

export async function synthesizeWorld({ provider, name, notes, sourceNames, operatorNotes, signal }) {
  const blend = sourceNames.length > 1;
  const header = `World: ${name}
Sources: ${sourceNames.join("; ")}
${operatorNotes ? `Operator notes: ${operatorNotes}\n` : ""}${blend ? `\nThese sources are DIFFERENT texts. Blend them into ONE coherent world: keep what they share, choose or reconcile where they conflict, and record every such choice under "seams" so the operator can see the joins.\n` : ""}
RESEARCH NOTES:
${notesDigest(notes)}`;

  // Two calls: the bible, then the lorebook — one call ran out of room.
  const rawBible = await chatCompletion({
    tag: "world-bible",
    provider,
    system: SYNTH_SYSTEM,
    messages: [
      {
        role: "user",
        content: `${header}

Write the WORLD BIBLE as JSON with exactly these keys:
{
  "description": "one sentence for a library card — the world in a breath",
  "bible": {
    "setting": "where and when, two sentences",
    "era": "the period and its texture, one or two sentences",
    "technologyOrRules": "how things work here — machines, magic, law, money — and what is impossible; two to four sentences",
    "socialOrder": "classes, roles, who defers to whom, family and work; two to four sentences",
    "manners": ["6-10 rules of conduct: forms of address, courtesy, taboos, what may not be said, how strangers are met, how the sexes and classes deal with each other"],
    "factions": [{ "name": "", "note": "who they are and what they want" }],
    "figures": [{ "name": "", "role": "", "note": "what everyone knows about them" }],
    "timeline": [{ "when": "", "event": "" }],
    "conflicts": ["3-6 things contested, feared, or fought over"],
    "everydayLife": "food, dress, housing, money, routines; two or three sentences",
    "dangers": "what can kill or ruin a person here",
    "tone": "the feel of the world in one or two sentences — the register a native would speak in",
    "vocabulary": ["12-24 words, titles, slang, and names for things a native would use — real words from the notes first"],
    "seams": ["where the sources disagreed and what you chose (empty if one source)"]
  }
}
Everything must follow from the notes; where the notes are silent, keep it plausible for the era and mark it with the word UNSURE.`,
      },
    ],
    temperature: 0.4,
    maxTokens: 3500,
    responseFormat: { type: "json_object" },
    signal,
  });
  const { parsed } = await parseWithRepair({ raw: rawBible, provider });
  if (!parsed?.bible) throw new Error("The model did not return a usable world bible");

  const rawEntries = await chatCompletion({
    tag: "world-lorebook",
    provider,
    system: SYNTH_SYSTEM,
    messages: [
      {
        role: "user",
        content: `${header}

The bible for this world is already written. Now write the LOREBOOK: 8-14 entries covering the important places, factions, public figures, events, and objects — what a native would carry as private memory. JSON:
{
  "entries": [
    { "id": "kebab-case-id", "title": "", "keys": ["3-8 whole WORDS or names that should pull this entry into memory when someone says them (never single letters)"], "content": "one rich paragraph, second person ('you know that…'), 60-140 words", "priority": 10 }
  ]
}
Priorities 10-25 (higher = more central). Everything must follow from the notes; mark guesses UNSURE.`,
      },
    ],
    temperature: 0.4,
    maxTokens: 4000,
    responseFormat: { type: "json_object" },
    signal,
  });
  const { parsed: parsedEntries } = await parseWithRepair({ raw: rawEntries, provider });
  const entries = (Array.isArray(parsedEntries?.entries) ? parsedEntries.entries : [])
    .filter((e) => e && typeof e.id === "string" && typeof e.content === "string" && e.content.trim())
    .map((e) => ({
      id: slugify(e.id),
      title: typeof e.title === "string" ? e.title.slice(0, 80) : e.id,
      keys: Array.isArray(e.keys) ? e.keys.filter((k) => typeof k === "string" && k.trim()).map((k) => k.trim().slice(0, 40)).slice(0, 10) : [],
      content: e.content.trim().slice(0, 1600),
      constant: Boolean(e.constant),
      priority: Number.isFinite(Number(e.priority)) ? Number(e.priority) : 10,
      scanDepth: 4,
    }));
  return { description: typeof parsed.description === "string" ? parsed.description.slice(0, 240) : "", bible: parsed.bible, entries };
}

// Full pipeline: sources → notes (per batch, sampled evenly for huge texts) → bible + lorebook.
export async function buildWorld({ provider, name, sources, operatorNotes = "", onProgress = () => {}, signal }) {
  const allNotes = [];
  const sourceMeta = [];
  let batchTotal = 0;
  const plans = sources.map((source) => {
    const passages = segmentText(source.text);
    const hits = passages.map((text, index) => ({ index, text }));
    let batches = batchPassages(hits, BATCH_TOKENS);
    // Sample evenly when a text is very long — the world shows up throughout.
    if (batches.length > MAX_BATCHES_PER_SOURCE) {
      const step = batches.length / MAX_BATCHES_PER_SOURCE;
      batches = Array.from({ length: MAX_BATCHES_PER_SOURCE }, (_, i) => batches[Math.floor(i * step)]);
    }
    batchTotal += batches.length;
    sourceMeta.push({ name: source.name, kind: source.kind || "text", chars: source.text.length, passages: passages.length, batches: batches.length });
    return { source, batches };
  });
  onProgress({ stage: "planned", sources: sourceMeta, batches: batchTotal });

  let done = 0;
  for (const { source, batches } of plans) {
    for (let i = 0; i < batches.length; i++) {
      if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
      const notes = await extractWorldNotes({ provider, sourceName: source.name, batch: batches[i], batchIndex: i, batchCount: batches.length, signal });
      allNotes.push(...notes);
      done += 1;
      onProgress({ stage: "extracting", done, total: batchTotal, notes: allNotes.length, source: source.name });
    }
  }
  onProgress({ stage: "synthesizing", notes: allNotes.length });
  const synth = await synthesizeWorld({ provider, name, notes: allNotes, sourceNames: sources.map((s) => s.name), operatorNotes, signal });
  return {
    id: slugify(name),
    name,
    description: synth.description,
    sources: sourceMeta,
    notes: operatorNotes,
    bible: synth.bible,
    entries: synth.entries,
    evidence: allNotes.slice(0, 600),
    tokenBudget: 1400,
    generatedAt: new Date().toISOString(),
    provider: { kind: provider.kind, model: provider.model },
  };
}

export function worldTokens(world) {
  return estimateTokens(bibleText(world.bible)) + (world.entries || []).reduce((sum, e) => sum + estimateTokens(e.content), 0);
}
