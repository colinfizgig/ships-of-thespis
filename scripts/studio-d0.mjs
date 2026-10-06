// G1: the d0 baseline on the development pitches (spec Part F1, Part H).
// For each pitch × sample: one bare-prompt call to the frontier seat, the
// reply's ink extracted and banked with its provenance header, and every G1
// instrument run over it. Resumes by default (a sample with a report is
// skipped). Reports are written whatever they say.
//
//   node scripts/studio-d0.mjs [--samples 3] [--model claude-sonnet-5-5]
//       [--effort high] [--only lost-links] [--concurrency 3] [--redo]
//       [--reanalyse]   re-score the banked games with the current
//                       instruments; no API calls, the games unchanged
//
// Needs ANTHROPIC_API_KEY (CLAUDE.md rule 23). Run scripts/studio-guard.mjs
// after.
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { frontierCall } from "../server/lib/studio/frontier.js";
import { d0Messages, D0_SPEC_VERSION } from "../server/lib/studio/d0.js";
import { extractInk } from "../server/lib/studio/ink.js";
import { analyseGame } from "../server/lib/studio/analyse.js";
import { gameDir, writeGeneratedInk } from "../server/lib/studio/files.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = { samples: "3", model: "claude-sonnet-5-5", effort: "high", concurrency: "3" };
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i].replace(/^--/, "");
  const next = process.argv[i + 1];
  if (next === undefined || next.startsWith("--")) args[key] = true;
  else { args[key] = next; i++; }
}
const SAMPLES = Number(args.samples);
const PITCH_DIR = path.join(ROOT, "scripts", "studio", "pitches", "dev");
const MAX_TOKENS = 64000; // thinking headroom + a whole game (rule 29)

const pitches = (await readdir(PITCH_DIR)).filter((f) => f.endsWith(".txt")).map((f) => f.replace(/\.txt$/, "")).filter((p) => !args.only || p === args.only).sort();
const jobs = [];
for (const pitch of pitches) for (let s = 1; s <= SAMPLES; s++) jobs.push({ pitch, sample: s, gameId: `d0-${pitch}-s${s}` });

async function exists(file) {
  try { await readFile(file); return true; } catch { return false; }
}

async function runJob({ pitch, sample, gameId }) {
  const dir = gameDir(ROOT, gameId);
  const reportFile = path.join(dir, "report.json");
  if (args.reanalyse) {
    if (!(await exists(reportFile))) return { gameId, pitch, sample, outcome: "missing" };
    const old = JSON.parse(await readFile(reportFile, "utf8"));
    if (!old.analysis) return old;
    // The banked game.ink, exactly as extracted at generation time (its
    // provenance header is an ink comment, invisible to every instrument).
    const ink = await readFile(path.join(dir, "game.ink"), "utf8");
    const analysis = analyseGame(ink);
    const report = { ...old, outcome: old.outcome === "refusal" ? "refusal" : analysis.stage, analysis, reanalysedAt: new Date().toISOString() };
    await writeFile(reportFile, JSON.stringify(report, null, 2) + "\n", "utf8");
    console.log(`reanalysed ${gameId}: ${report.outcome}${analysis.gate ? (analysis.gate.pass ? " — gate PASS" : ` — gate FAIL: ${analysis.gate.hard[0]}`) : ""}`);
    return report;
  }
  if (!args.redo && (await exists(reportFile))) {
    console.log(`skip ${gameId} (report exists)`);
    return JSON.parse(await readFile(reportFile, "utf8"));
  }
  await mkdir(dir, { recursive: true });
  const pitchText = await readFile(path.join(PITCH_DIR, `${pitch}.txt`), "utf8");
  const attempts = [];
  let reply = null;
  let maxTokens = MAX_TOKENS;
  // Rule 29: an empty reply is budget starvation until proven otherwise —
  // retry once with more room, and read stop_reason before calling it
  // anything else.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      reply = await frontierCall({ model: args.model, messages: d0Messages(pitchText), maxTokens, effort: args.effort });
      attempts.push({ attempt, maxTokens, stopReason: reply.stopReason, outputTokens: reply.usage?.output_tokens, cost: reply.cost, ms: reply.ms });
      // A truncated reply is starvation too, not only an empty one: the first
      // run lost two whole games to a 64000 ceiling mid-file.
      if (reply.stopReason !== "max_tokens" || maxTokens >= 128000) break;
      maxTokens = Math.min(maxTokens * 2, 128000);
    } catch (error) {
      attempts.push({ attempt, maxTokens, error: `${error.name || "Error"}: ${error.message}`, status: error.status || null });
      reply = null;
      break;
    }
  }
  const meta = { gameId, pitch, sample, designer: D0_SPEC_VERSION, model: args.model, effort: args.effort, at: new Date().toISOString(), attempts };
  let report;
  if (!reply) {
    report = { ...meta, outcome: "api-error" };
  } else {
    await writeFile(path.join(dir, "reply.md"), `<!-- GENERATED TEXT — WRITTEN BY A MACHINE (${args.model}, ${D0_SPEC_VERSION}). Raw reply. -->\n\n${reply.text}\n`, "utf8");
    const ink = extractInk(reply.text);
    await writeGeneratedInk(ROOT, gameId, "game.ink", ink, { seats: { designer: `${args.model} (bare prompt)` }, specVersions: { designer: D0_SPEC_VERSION } });
    const analysis = analyseGame(ink);
    report = { ...meta, outcome: reply.stopReason === "refusal" ? "refusal" : analysis.stage, stopReason: reply.stopReason, stopDetails: reply.stopDetails, usage: reply.usage, cost: attempts.reduce((a, b) => a + (b.cost || 0), 0), analysis };
  }
  await writeFile(reportFile, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`done ${gameId}: ${report.outcome}${report.analysis?.gate ? (report.analysis.gate.pass ? " — gate PASS" : ` — gate FAIL: ${report.analysis.gate.hard[0]}`) : ""}`);
  return report;
}

// A small worker pool.
const results = [];
let next = 0;
const workers = Array.from({ length: Math.max(1, Number(args.concurrency)) }, async () => {
  while (next < jobs.length) {
    const job = jobs[next++];
    try { results.push(await runJob(job)); }
    catch (error) { console.error(`FAILED ${job.gameId}: ${error.stack || error}`); results.push({ ...job, outcome: "crash", error: String(error.message) }); }
  }
});
await Promise.all(workers);

// Summary: per game, then per pitch means.
const row = (r) => {
  const a = r.analysis || {};
  const w = a.walk || {};
  return {
    game: r.gameId,
    outcome: r.outcome,
    gate: a.gate ? (a.gate.pass ? "PASS" : "FAIL") : "-",
    words: a.size?.words ?? null,
    units: a.size?.units ?? null,
    endings: w.endings?.length ?? null,
    reached: w.units ? `${w.reachedUnits.length}/${w.units.length}` : null,
    deadEnds: w.deadEnds?.length ?? null,
    agency: w.choicePoints?.agency ?? null,
    falseRate: w.choiceQuality?.falseRate ?? null,
    flavourRate: w.choiceQuality?.flavourRate ?? null,
    consequential: w.choiceQuality?.consequentialRate ?? null,
    undetermined: w.choiceQuality?.undeterminedRate ?? null,
    choicePts: w.choiceQuality?.points ?? null,
    stateUse: a.state?.utilisation ?? null,
    randomDeadEnd: a.random?.deadEndRate ?? null,
    meanChoices: a.random?.meanChoicesToEnd ?? null,
    shape: a.shape?.reading?.split(" (")[0] ?? null,
    complete: w.complete ?? null,
    states: w.states ?? null,
    cost: r.cost ?? null,
  };
};
const rows = results.map(row).sort((a, b) => a.game.localeCompare(b.game));
console.table(rows);
const totalCost = rows.reduce((a, r) => a + (r.cost || 0), 0);
console.log(`total frontier cost: $${totalCost.toFixed(2)}`);
await writeFile(path.join(ROOT, "data", "studio", "d0-summary.json"), JSON.stringify({ at: new Date().toISOString(), designer: D0_SPEC_VERSION, model: args.model, effort: args.effort, rows, totalCost }, null, 2) + "\n", "utf8");
