// The witness-loop evidence battery: repeated interrogations of a historical
// twin under fixed conditions, verdicts collected to data/eval/<twin>/ instead
// of the corrections journal (--dry), so the twin's spec stays frozen while
// the seats are measured. The twin's voice and spec are held constant; only
// the interrogator and judge seats vary.
//
//   node scripts/witness-battery.mjs --twin marcus [--runs 3] [--targets 6]
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin || "marcus";
const runsPer = Number(args.runs) || 3;
const targets = String(Number(args.targets) || 6);

const ALL_CONDITIONS = [
  { id: "A-local", label: "local interrogator + local judge (baseline)", extra: [] },
  { id: "B-opus-judge", label: "local interrogator + Opus 5 judge", extra: ["--judge", "claude-opus-5"] },
  { id: "C-frontier", label: "Sonnet 5 interrogator + Opus 5 judge", extra: ["--interrogator", "claude-sonnet-5", "--judge", "claude-opus-5"] },
];
// --only C-frontier (comma-separable) runs a subset — e.g. tracking a new
// spec version under the strongest condition without re-running baselines.
const CONDITIONS = typeof args.only === "string"
  ? ALL_CONDITIONS.filter((c) => args.only.split(",").includes(c.id))
  : ALL_CONDITIONS;
if (!CONDITIONS.length) {
  console.error(`--only matched nothing; conditions: ${ALL_CONDITIONS.map((c) => c.id).join(", ")}`);
  process.exit(2);
}

const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
const outDir = path.join(ROOT, "data", "eval", twinId, `battery-${stamp}`);
await mkdir(outDir, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);
log(`battery: ${CONDITIONS.length} conditions × ${runsPer} runs × ${targets} targets → ${outDir}`);

// Warm the local voice model before the first run. Every battery's run 1 has
// failed with ECONNRESET at the first chat request after a long idle: Ollama
// evicts the 26B weights after five minutes, the reload outlives the server's
// request, and the socket drops. A one-token generate with a long keep_alive
// loads the weights and keeps them for the whole battery.
// The summary records which model voiced the twin and which spec
// version it measured. Two batteries on different voice models are different
// instruments, and nothing else in the output says which one ran.
// The seats are resolved with the server's own rule (scripts/lib/run-seats.mjs):
// provider kind and model for voice and utility, and effort / max_tokens for
// a Claude voice — not settings.local.model, which is wrong for a cloud voice.
let seats = { voiceModel: null, voice: null, utility: null, utilityFollowsVoice: null };
let specVersion = null;
// Evidence recall: the embedding model that ranks dossier notes into the
// prompt at chat time, or "none". McLuhan's first two batteries ran with no
// embedder installed and nothing in their output said so.
let embedder = "unknown";
try {
  const manifest = JSON.parse(await readFile(path.join(ROOT, "characters", twinId, "manifest.json"), "utf8"));
  specVersion = manifest?.twin?.specVersion || null;
} catch { /* a twin without a manifest still runs; the summary says null */ }
try {
  const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
  const settings = await getSettings();
  const { resolveRunSeats, describeSeatLine, warmSeats } = await import(new URL("./lib/run-seats.mjs", import.meta.url));
  seats = await resolveRunSeats(settings);
  log(describeSeatLine(seats));
  try {
    const { resolveEmbedder } = await import(new URL("../server/lib/retrieval.js", import.meta.url));
    embedder = settings?.retrieval?.enabled === false ? "off (settings)" : ((await resolveEmbedder(settings))?.id || "none");
  } catch { /* leave "unknown" */ }
  await warmSeats(seats, settings, log);
} catch (error) {
  log(`  warm-up skipped: ${String(error?.message || error).slice(0, 120)}`);
}

const results = [];
for (const condition of CONDITIONS) {
  for (let run = 1; run <= runsPer; run++) {
    const outFile = path.join(outDir, `${condition.id}-run${run}.json`);
    log(`${condition.id} run ${run}/${runsPer} …`);
    try {
      const modeArgs = typeof args.mode === "string" ? ["--mode", args.mode] : [];
      execFileSync(
        "node",
        [path.join(ROOT, "scripts", "witness-interrogator.mjs"), "--twin", twinId, "--targets", targets, "--dry", "1", "--out", outFile, ...modeArgs, ...condition.extra],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
      const data = JSON.parse(await readFile(outFile, "utf8"));
      const notHim = data.verdicts.filter((v) => v.verdict === "not-him").length;
      const veryHim = data.verdicts.filter((v) => v.verdict === "very-him").length;
      results.push({ condition: condition.id, run, session: data.session, judge: data.judge, replies: data.replies, veryHim, notHim, usage: data.usage || null });
      log(`  → ${data.replies} replies, ${veryHim} very-him, ${notHim} not-him (session ${data.session})`);
    } catch (error) {
      // execFileSync's message is just the command line; the interrogator's
      // actual error (a frontier API status, "no targets drafted", a chat
      // 500) is on its stderr — keep the tail so a failed run is diagnosable.
      const stderr = String(error?.stderr || "").trim().split("\n").filter(Boolean).slice(-6).join(" | ");
      const detail = stderr ? `${String(error?.message || error).slice(0, 120)} — stderr: ${stderr.slice(-600)}` : String(error?.message || error).slice(0, 300);
      results.push({ condition: condition.id, run, error: detail });
      log(`  → FAILED: ${detail.slice(0, 400)}`);
    }
  }
}

// Token usage by seat over every run (counts only; scripts/usage-report.mjs
// prices it), and the prompt-cache condition of the script seats.
const { mergeUsage } = await import(new URL("../server/lib/usage.js", import.meta.url));
const { promptCacheFromEnv } = await import(new URL("../server/lib/prompt-cache.js", import.meta.url));
const summary = { at: new Date().toISOString(), twin: twinId, specVersion, ...seats, embedder, runsPer, targets: Number(targets), conditions: CONDITIONS.map((c) => ({ id: c.id, label: c.label })), results, usage: mergeUsage(...results.map((r) => r.usage)), promptCache: { scriptSeats: promptCacheFromEnv() } };
await writeFile(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");

console.log("\n=== BATTERY SUMMARY ===");
for (const condition of CONDITIONS) {
  const rows = results.filter((r) => r.condition === condition.id && !r.error);
  const failed = results.filter((r) => r.condition === condition.id && r.error).length;
  const total = (key) => rows.reduce((n, r) => n + r[key], 0);
  console.log(`${condition.id} (${condition.label}): ${rows.length} runs${failed ? ` (+${failed} failed)` : ""} · very-him ${total("veryHim")} · not-him ${total("notHim")} · verdicts/run ${(rows.length ? (total("veryHim") + total("notHim")) / rows.length : 0).toFixed(1)}`);
}
console.log(`\nsummary: ${path.join(outDir, "summary.json")}`);
