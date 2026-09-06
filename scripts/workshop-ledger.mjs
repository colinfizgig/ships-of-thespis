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
const { extractPromises, auditScene } = await import(new URL("../server/lib/workshop/ledger.js", import.meta.url));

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

const deps = { providers, settings, parseWithRepair };

// ---------- 1. extraction (shared lib; local utility) ----------
log(`extracting promises (utility: ${utility.model || utility.kind})…`);
const promises = await extractPromises({ pitch: run.pitch, vetProse: run.vet?.prose, scenarioProse: run.scenario?.prose, deps });
for (const p of promises) log(`  ${p.id} [${p.source}, by act ${p.window}] ${p.text}`);

// ---------- 2. audit, scene by scene (shared lib; pluggable judge) ----------
const banked = run.scenes.filter((s) => s.status === "banked" && s.text);
for (const scene of banked) {
  const label = `${scene.act}.${scene.scene}`;
  log(`auditing ${label} (judge: ${judge.model || judge.kind})…`);
  await auditScene({ promises, text: scene.text, label, judge, deps });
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
