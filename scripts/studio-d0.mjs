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
//       [--provider local --model gemma4:26b --think on|off --arm d0g]
//                       the same d0 prompt on a local Ollama seat ($0);
//                       --arm prefixes the game ids and the summary file
//
// Needs ANTHROPIC_API_KEY (CLAUDE.md rule 23). Run scripts/studio-guard.mjs
// after.
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { frontierCall } from "../server/lib/studio/frontier.js";
import { localCall, warmLocal } from "../server/lib/studio/local.js";
import { d0Messages, D0_SPEC_VERSION } from "../server/lib/studio/d0.js";
import { extractInk } from "../server/lib/studio/ink.js";
import { analyseGame } from "../server/lib/studio/analyse.js";
import { gameDir, writeGeneratedInk } from "../server/lib/studio/files.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = { samples: "3", model: "claude-sonnet-5-5", effort: "high", concurrency: "3", provider: "anthropic", think: "off", arm: "d0" };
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
for (const pitch of pitches) for (let s = 1; s <= SAMPLES; s++) jobs.push({ pitch, sample: s, gameId: `${args.arm}-${pitch}-s${s}` });
const LOCAL = args.provider === "local";
if (LOCAL && args.model === "claude-sonnet-5-5") args.model = "gemma4:26b";
if (LOCAL) args.concurrency = "1"; // one GPU
if (LOCAL && !args.reanalyse) { console.log(`warming ${args.model}…`); await warmLocal(args.model); }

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
    const analysis = analyseGame(ink, { knownComplete: old.stopReason === "end_turn" || old.stopReason === "stop" });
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
  // Local seat: done_reason "length" is the mirror of max_tokens, and gets
  // the same single retry with more room.
  // --ctx N fixes the context window (the model's own Modelfile setting):
  // the output budget is sized to fit inside it, and a length stop is
  // RECORDED, never retried with a larger window — the window is part of
  // the arm being measured.
  const FIXED_CTX = args.ctx ? Number(args.ctx) : null;
  const promptTokens = Math.ceil(JSON.stringify(d0Messages(pitchText)).length / 3) + 64;
  let numPredict = FIXED_CTX ? Math.max(1024, FIXED_CTX - promptTokens - 256) : 30000;
  for (let attempt = 1; LOCAL && attempt <= 2; attempt++) {
    try {
      const r = await localCall({ model: args.model, messages: d0Messages(pitchText), numPredict, numCtx: FIXED_CTX || numPredict + 4096, think: args.think === "on" });
      reply = { text: r.text, stopReason: r.doneReason === "length" ? "max_tokens" : r.doneReason, stopDetails: null, usage: { output_tokens: r.evalCount, input_tokens: r.promptEvalCount }, cost: 0, ms: r.ms };
      attempts.push({ attempt, numPredict, numCtx: FIXED_CTX || numPredict + 4096, doneReason: r.doneReason, outputTokens: r.evalCount, thinkingChars: r.thinkingChars, tokensPerSecond: r.tokensPerSecond, ms: r.ms, cost: 0 });
      if (r.doneReason !== "length" || numPredict >= 60000 || FIXED_CTX) break;
      numPredict = 60000;
    } catch (error) {
      attempts.push({ attempt, numPredict, error: String(error.message) });
      reply = null;
      break;
    }
  }
  for (let attempt = 1; !LOCAL && attempt <= 2; attempt++) {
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
  const meta = { gameId, pitch, sample, designer: D0_SPEC_VERSION, provider: args.provider, model: args.model, effort: LOCAL ? null : args.effort, think: LOCAL ? args.think : "adaptive", ctx: FIXED_CTX, at: new Date().toISOString(), attempts };
  let report;
  if (!reply) {
    report = { ...meta, outcome: "api-error" };
  } else {
    await writeFile(path.join(dir, "reply.md"), `<!-- GENERATED TEXT — WRITTEN BY A MACHINE (${args.model}, ${D0_SPEC_VERSION}). Raw reply. -->\n\n${reply.text}\n`, "utf8");
    const ink = extractInk(reply.text);
    await writeGeneratedInk(ROOT, gameId, "game.ink", ink, { seats: { designer: `${args.model} (bare prompt)` }, specVersions: { designer: D0_SPEC_VERSION } });
    const analysis = analyseGame(ink, { knownComplete: reply.stopReason === "end_turn" || reply.stopReason === "stop" });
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
await writeFile(path.join(ROOT, "data", "studio", `${args.arm}-summary.json`), JSON.stringify({ at: new Date().toISOString(), designer: D0_SPEC_VERSION, model: args.model, effort: args.effort, rows, totalCost }, null, 2) + "\n", "utf8");
