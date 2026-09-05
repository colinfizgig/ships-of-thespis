// W5b: the promise ledger. What did the pitch and the dramaturg's own
// scenario PROMISE, and did the finished play stage it?
//
// Premise drift is the failure this instrument exists for: The Glass Full
// lost its soul-showing mirror, its promised clown turn, and its pitched
// climax with no gate noticing, because every gate judges a draft against
// the canon and the cast — none judges the play against its promises.
//
// Two model passes, both local by default (the cheap hammer-out seat plan;
// --judge sonnet swaps in claude-sonnet-5 when fidelity matters):
//   1. extraction — utility model lists the concrete promises in the pitch
//      and in the twin's vetting + scenario, each with the act it should
//      land by. Sources are the pitch and his own words only.
//   2. audit — per banked scene, the judge says which promises that scene
//      DRAMATIZES ON STAGE (enacted in action or speech before the
//      audience), as opposed to merely reporting or discussing.
// A promise no scene stages is UNLANDED. Output: ledger.json + a report.
//
//   node scripts/workshop-ledger.mjs --twin shakespeare --play the-glass-full [--judge sonnet]
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const providers = await import(new URL("../server/lib/providers.js", import.meta.url));
const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const t = process.argv[i];
  if (!t.startsWith("--")) continue;
  const next = process.argv[i + 1];
  if (next && !next.startsWith("--")) { args[t.slice(2)] = next; i++; } else args[t.slice(2)] = true;
}
const twinId = args.twin || "shakespeare";
const playId = args.play;
if (!playId) throw new Error("--play <id> is required");

const settings = await getSettings();
const utility = await providers.resolveActive(settings, "utility");
const judge = args.judge === "sonnet"
  ? { kind: "anthropic", model: "claude-sonnet-5", apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 200000 }
  : await providers.resolveActive(settings, "voice");

const dir = path.join(ROOT, "data", "workshop", twinId, playId);
const run = JSON.parse(await readFile(path.join(dir, "run.json"), "utf8"));
const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

// Warm the local model: Ollama evicts the weights after idle and the reload
// outlives the first request.
if (judge.kind !== "anthropic" && settings?.local?.model) {
  await fetch(`${(settings.local.baseUrl || "http://localhost:11434").replace(/\/$/, "")}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: settings.local.model, prompt: "", keep_alive: "45m" }),
  }).catch(() => {});
}

async function ask(provider, system, user, maxTokens = 3000) {
  const raw = await providers.chatCompletion({ provider, system, messages: [{ role: "user", content: user }], maxTokens, stream: true, onDelta: () => {} });
  const { parsed } = await parseWithRepair({ raw, provider });
  return parsed;
}

// ---------- 1. extraction ----------
log(`extracting promises (utility: ${utility.model || utility.kind})…`);
const EXTRACT_SYSTEM = `You read planning documents for a stage play and list the CONCRETE PROMISES they make about what the finished play will contain. A promise is specific and checkable on stage: a device or wonder that must be SHOWN working (not merely talked about), a named character turn or piece of comic business, a promised scene or climax. General tone, theme, or structure notes are NOT promises. Never invent; only list what the text commits to. Return JSON only.`;
const SHAPE = { promises: [{ text: "the promise in one sentence, concrete", window: "the act (1-5) by which it should have landed, as a number" }] };

async function extractFrom(sourceName, text) {
  const parsed = await ask(utility, EXTRACT_SYSTEM, `List the concrete promises in this ${sourceName}.\n\nReturn exactly this shape:\n${JSON.stringify(SHAPE, null, 2)}\n\n=== THE ${sourceName.toUpperCase()} ===\n${text}`);
  return (parsed?.promises || []).filter((p) => p && p.text).map((p) => ({ text: String(p.text), window: Number(p.window) || 5, source: sourceName }));
}

const promises = [
  ...(await extractFrom("pitch", run.pitch)),
  ...(await extractFrom("scenario", `${run.vet?.prose || ""}\n\n${run.scenario?.prose || ""}`)),
].map((p, i) => ({ id: `p${i + 1}`, ...p, landedIn: [], evidence: {} }));
for (const p of promises) log(`  ${p.id} [${p.source}, by act ${p.window}] ${p.text}`);

// ---------- 2. audit, scene by scene ----------
const banked = run.scenes.filter((s) => s.status === "banked" && s.text);
const AUDIT_SYSTEM = `You are auditing one scene of a play against a list of promises made in its planning. For each promise, decide whether THIS SCENE DRAMATIZES it ON STAGE: the thing happens in action or speech performed before the audience. A promise that is merely reported, remembered, discussed, or foreshadowed in the scene is NOT staged by it. Be strict. Return JSON only: { "staged": [{ "id": "p1", "evidence": "one sentence quoting or citing the moment" }] } — an empty list if nothing on the list is staged here.`;
const promiseList = promises.map((p) => `${p.id}: ${p.text}`).join("\n");

for (const scene of banked) {
  const label = `${scene.act}.${scene.scene}`;
  log(`auditing ${label} (judge: ${judge.model || judge.kind})…`);
  const parsed = await ask(judge, AUDIT_SYSTEM, `=== THE PROMISES ===\n${promiseList}\n\n=== ACT ${scene.act}, SCENE ${scene.scene} ===\n${scene.text}`);
  for (const hit of parsed?.staged || []) {
    const p = promises.find((x) => x.id === hit.id);
    if (p) { p.landedIn.push(label); p.evidence[label] = String(hit.evidence || ""); }
  }
}

// ---------- report ----------
const ledger = {
  at: new Date().toISOString(),
  play: playId,
  seats: { extraction: utility.model || utility.kind, judge: judge.model || judge.kind },
  promises,
  unlanded: promises.filter((p) => !p.landedIn.length).map((p) => p.id),
  note: "Retroactive ledger (W5b). In a live run the dramaturg answers for approaching unlanded promises at each act boundary, and may strike one on the record.",
};
await writeFile(path.join(dir, "ledger.json"), JSON.stringify(ledger, null, 2) + "\n", "utf8");

console.log("\n===== THE LEDGER =====");
for (const p of promises) {
  const status = p.landedIn.length ? `landed in ${p.landedIn.join(", ")}` : `UNLANDED (window: act ${p.window})`;
  console.log(`${p.landedIn.length ? "  " : "! "}${p.id} [${p.source}] ${p.text}\n     → ${status}`);
}
console.log(`\n${ledger.unlanded.length}/${promises.length} promises unlanded. saved ${path.join(dir, "ledger.json")}`);
