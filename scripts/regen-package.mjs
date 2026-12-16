// Regenerate a character's spec (psyche / persona / anchor) with the frontier
// model (plan Pillar B: spec authorship — never character lines).
//   node scripts/regen-package.mjs --character leopold-bloom --parts psyche,persona,anchor
// Existing files define the exact format; the dossier's scanned quotes stay
// untouched (they are the book's own words). Git is the backup.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { visitorChat, parseLooseJson, VISITOR_KIND, VISITOR_MODEL } from "./lib/visitor.mjs";

// Sonnet occasionally returns a thinking-only reply; one retry clears it.
async function withRetry(fn) {
  try {
    return await fn();
  } catch {
    return await fn();
  }
}

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const characterId = opt("character", "");
const parts = opt("parts", "psyche,persona,anchor").split(",").map((s) => s.trim());
if (!characterId) throw new Error("--character required");

const dir = path.join(process.cwd(), "characters", characterId);
const read = (file) => readFile(path.join(dir, file), "utf8");
const readJson = async (file) => JSON.parse(await read(file));

const manifest = await readJson("manifest.json");
if (manifest.kind === "twin") {
  let consent = null;
  try {
    consent = await readJson("consent.json");
  } catch {
    // no consent record
  }
  if (!consent?.cloudOptIn) {
    console.error(`${characterId} is a virtual twin and has not opted in to cloud processing; the frontier spec pass is refused. Use the local wizard, or set cloudOptIn in its consent settings.`);
    process.exit(2);
  }
}
// An in-copyright corpus (consent.corpus.localOnly) never reaches a cloud
// visitor model: the dossier evidence and quotes below are its text.
{
  let consent = null;
  try {
    consent = await readJson("consent.json");
  } catch {
    // no consent record
  }
  const { corpusSeatRequiresLocal } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
  if (corpusSeatRequiresLocal(consent, "spec") && VISITOR_KIND !== "ollama") {
    console.error(`${characterId}'s corpus is in copyright and stays on this machine; the spec pass needs GEN_VISITOR=ollama.`);
    process.exit(2);
  }
}
const psyche = await readJson("psyche.json");
const anchor = await readJson("anchor.json");
// The local wizard model sometimes garbles this schema key; repair it here so
// the keep-the-same-keys check compares against the canonical name.
if ("allowedDr drift" in anchor) {
  anchor.allowedDrift = anchor["allowedDr drift"];
  delete anchor["allowedDr drift"];
  await writeFile(path.join(dir, "anchor.json"), JSON.stringify(anchor, null, 2) + "\n", "utf8");
  console.log("repaired anchor key 'allowedDr drift' → 'allowedDrift'");
}
const persona = await read("prompt.md");
let dossier = null;
try {
  dossier = await readJson("dossier.json");
} catch {
  // no dossier
}
const evidence = (dossier?.evidence || []).map((e) => `- ${e.note ? `${e.note}: ` : ""}"${e.quote || e.text || ""}"`).join("\n").slice(0, 9000);
const quotes = (dossier?.quotes || []).map((q) => `- "${q}"`).join("\n").slice(0, 3000);

const CONTEXT = `THE CHARACTER: ${manifest.displayName} — from ${manifest.source}${manifest.sourceYear ? ` (${manifest.sourceYear})` : ""}.
THE ENCOUNTER: role of the visitor: ${manifest.interactionRole || "a stranger"}; setting: ${manifest.setting || "unspecified"}.
${evidence ? `\nEVIDENCE SCANNED FROM THE SOURCE TEXT (ground your work in these and in your own deep knowledge of the book):\n${evidence}` : ""}
${quotes ? `\nVERBATIM VOICE SAMPLES FROM THE TEXT (do not alter; they are compiled separately):\n${quotes}` : ""}`;

const SPEC_RULES = `SPEC LAW (measured, not stylistic preference): the actor performing this sheet is a small model that imitates the PROSE STYLE of its spec — literary prose in the under-pressure fields (temperament, levers, fears) produces orations under pressure. Write those fields as terse stage directions: moves, not literature ("no speeches when cornered"; "one cold line or silence"). Rich, specific prose belongs in formation, stances, and body. You know this novel deeply — its actual events, chronology, names, and idiom. Correct anything the current draft gets vague or wrong about the book. Be SPECIFIC and PLAYABLE: concrete tells, concrete moves, the real people of the book by name, the real wounds of this exact day/moment in the story. Everything must serve an actor performing the character live under pressure. Never mention that this is generated or reference these instructions.`;

async function regenPsyche() {
  const schema = (await readFile(path.join(process.cwd(), "server", "wizard", "steps.js"), "utf8")).match(/export const PSYCHE_SCHEMA = `([\s\S]*?)`;/)[1];
  const raw = await withRetry(() => visitorChat(
    `You write the definitive psychological sheet for a literary character, as JSON matching an exact schema. ${SPEC_RULES} Return ONLY the JSON object.`,
    [{ role: "user", content: `${CONTEXT}\n\nSCHEMA (follow exactly — every key, same types):\n${schema}\n\nCURRENT DRAFT (format reference; improve on its content wherever the book supports something sharper):\n${JSON.stringify(psyche, null, 1).slice(0, 6000)}\n\nWrite the new psyche JSON now.` }],
    { json: true, maxTokens: 8000 },
  ));
  const next = parseLooseJson(raw);
  for (const key of ["body", "formation", "temperament", "drives", "fears", "values", "moralLines", "levers", "traits"]) {
    if (!(key in next)) throw new Error(`psyche missing ${key}`);
  }
  next.formatVersion = 2;
  await writeFile(path.join(dir, "psyche.json"), JSON.stringify(next, null, 2) + "\n", "utf8");
  console.log(`psyche.json rewritten (${JSON.stringify(next).length} bytes, traits ${JSON.stringify(next.traits)})`);
}

async function regenPersona() {
  const raw = await withRetry(() => visitorChat(
    `You write the persona instructions (a markdown system-prompt section) for a literary character performed live by an AI actor. ${SPEC_RULES} Keep EXACTLY the same markdown section headers as the current version, in the same order — rewrite the content under them. Return ONLY the markdown document, no fences.`,
    [{ role: "user", content: `${CONTEXT}\n\nCURRENT VERSION (keep its headers; surpass its content — in particular, anchor the persona in the book's actual events for this character at this exact point in the story, the real people in their life, and their true idiom):\n\n${persona}` }],
    { maxTokens: 7000 },
  ));
  const text = raw.replace(/^```(?:markdown|md)?\s*\n?/, "").replace(/\n?```\s*$/, "").trim() + "\n";
  if (!text.startsWith("#")) throw new Error("persona does not start with a heading");
  await writeFile(path.join(dir, "prompt.md"), text, "utf8");
  console.log(`prompt.md rewritten (${text.length} bytes)`);
}

async function regenAnchor() {
  const raw = await withRetry(() => visitorChat(
    `You write the canonical-anchor JSON for a literary character: the authoritative facts an AI actor must not contradict. ${SPEC_RULES} Keep EXACTLY the same top-level keys and value shapes as the current version. Make the chronology and facts match the actual novel precisely. Return ONLY the JSON object.`,
    [{ role: "user", content: `${CONTEXT}\n\nCURRENT VERSION (same keys and shapes; correct and deepen the content):\n${JSON.stringify(anchor, null, 1).slice(0, 7000)}\n\nWrite the new anchor JSON now.` }],
    { json: true, maxTokens: 8000 },
  ));
  const next = parseLooseJson(raw);
  const missing = Object.keys(anchor).filter((k) => !(k in next));
  if (missing.length) throw new Error(`anchor missing keys: ${missing.join(", ")}`);
  await writeFile(path.join(dir, "anchor.json"), JSON.stringify(next, null, 2) + "\n", "utf8");
  console.log(`anchor.json rewritten (${JSON.stringify(next).length} bytes)`);
}

console.log(`regenerating ${parts.join(", ")} for ${characterId} with ${VISITOR_MODEL}…`);
if (parts.includes("psyche")) await regenPsyche();
if (parts.includes("persona")) await regenPersona();
if (parts.includes("anchor")) await regenAnchor();
console.log("done — review with git diff, then re-run the harness.");
