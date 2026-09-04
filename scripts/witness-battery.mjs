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
      results.push({ condition: condition.id, run, session: data.session, judge: data.judge, replies: data.replies, veryHim, notHim });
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

const summary = { at: new Date().toISOString(), twin: twinId, runsPer, targets: Number(targets), conditions: CONDITIONS.map((c) => ({ id: c.id, label: c.label })), results };
await writeFile(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");

console.log("\n=== BATTERY SUMMARY ===");
for (const condition of CONDITIONS) {
  const rows = results.filter((r) => r.condition === condition.id && !r.error);
  const failed = results.filter((r) => r.condition === condition.id && r.error).length;
  const total = (key) => rows.reduce((n, r) => n + r[key], 0);
  console.log(`${condition.id} (${condition.label}): ${rows.length} runs${failed ? ` (+${failed} failed)` : ""} · very-him ${total("veryHim")} · not-him ${total("notHim")} · verdicts/run ${(rows.length ? (total("veryHim") + total("notHim")) / rows.length : 0).toFixed(1)}`);
}
console.log(`\nsummary: ${path.join(outDir, "summary.json")}`);
