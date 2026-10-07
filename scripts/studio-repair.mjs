// G1 side experiment: can a compile gate alone rescue a local author's ink?
// For each banked game of an arm that does not compile, the SAME local model
// is shown, in the same conversation, the compiler's errors (with the
// offending lines quoted) and asked for the whole corrected game; up to
// --rounds times. Every round is banked and measured — including SIZE,
// because a model can "fix" a game by deleting what was broken, and a
// repair that compiles by halving the game must read as exactly that.
//
//   node scripts/studio-repair.mjs --arm d0g-off --think off [--rounds 5]
//   node scripts/studio-repair.mjs --arm d0g-on --think on
//
// Local seat only ($0). Run scripts/studio-guard.mjs after.
import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { localCall, warmLocal } from "../server/lib/studio/local.js";
import { d0Messages } from "../server/lib/studio/d0.js";
import { compileInk, extractInk } from "../server/lib/studio/ink.js";
import { validateDraft } from "../server/lib/studio/validate.js";
import { analyseGame } from "../server/lib/studio/analyse.js";
import { gameDir, writeGeneratedInk } from "../server/lib/studio/files.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = { rounds: "5", model: "gemma4:26b", think: "off" };
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i].replace(/^--/, "");
  const next = process.argv[i + 1];
  if (next === undefined || next.startsWith("--")) args[key] = true;
  else { args[key] = next; i++; }
}
if (!args.arm) throw new Error("--arm is required (e.g. d0g-off)");
const ROUNDS = Number(args.rounds);
const PITCH_DIR = path.join(ROOT, "scripts", "studio", "pitches", "dev");
export const REPAIR_SPEC_VERSION = "r0.1";

const stripHeader = (t) => String(t).replace(/^<!--[\s\S]*?-->\s*/, "");
const size = (ink) => {
  const c = compileInk(ink);
  return {
    chars: ink.length,
    knots: (ink.match(/^\s*={2,}\s*\w/gm) || []).length, // "==" and "===" both declare a knot
    choices: (ink.match(/^\s*[*+]/gm) || []).length,
    compiles: c.ok,
    errors: c.errors.map((e) => e.message),
  };
};

/** The repair note: every compiler error (capped), each with the line it
 * names quoted, so the model need not count lines. Nothing about design. */
function repairNote(ink, errors) {
  const lines = ink.split("\n");
  const shown = errors.slice(0, 8).map((e) => {
    const m = e.message.match(/line (\d+)/);
    const n = m ? Number(m[1]) : null;
    const quoted = n && lines[n - 1] !== undefined ? `\n    line ${n}: ${lines[n - 1].trim()}` : "";
    return `- ${e.message}${quoted}`;
  });
  return [
    "The ink compiler rejected this game:",
    "",
    ...shown,
    errors.length > 8 ? `- … and ${errors.length - 8} more` : null,
    "",
    "Fix the errors and return the complete corrected game as ink in a single ```ink code block.",
  ].filter((l) => l !== null).join("\n");
}

const dirs = (await readdir(path.join(ROOT, "data", "studio"))).filter((d) => d.startsWith(`${args.arm}-`) && !d.endsWith(".json")).sort();
console.log(`warming ${args.model}…`);
await warmLocal(args.model);

const results = [];
for (const gameId of dirs) {
  const dir = gameDir(ROOT, gameId);
  const report = JSON.parse(await readFile(path.join(dir, "report.json"), "utf8"));
  const pitchText = await readFile(path.join(PITCH_DIR, `${report.pitch}.txt`), "utf8");
  const original = stripHeader(await readFile(path.join(dir, "reply.md"), "utf8"));
  let ink = extractInk(original);
  const trajectory = [{ round: 0, ...size(ink) }];
  if (trajectory[0].compiles) {
    console.log(`${gameId}: compiles already — nothing to repair`);
    results.push({ gameId, pitch: report.pitch, rounds: 0, trajectory, rescued: null });
    continue;
  }
  const messages = [...d0Messages(pitchText), { role: "assistant", content: original }];
  let rescued = false;
  let lastDone = "stop";
  let exhausted = false;
  // --ctx N: the arm's fixed window. The conversation grows every round, so
  // the output budget shrinks with it; when too little room is left for a
  // whole game, the repair stops and says so ("context exhausted") rather
  // than quietly widening the window being measured.
  const FIXED_CTX = args.ctx ? Number(args.ctx) : null;
  for (let round = 1; round <= ROUNDS; round++) {
    const errors = compileInk(ink).errors;
    messages.push({ role: "user", content: repairNote(ink, errors) });
    const promptTokens = Math.ceil(JSON.stringify(messages).length / 3) + 64;
    const numPredict = FIXED_CTX ? FIXED_CTX - promptTokens - 256 : 30000;
    if (FIXED_CTX && numPredict < Math.ceil(ink.length / 3) + 512) {
      exhausted = true;
      console.log(`${gameId} round ${round}: context exhausted (${promptTokens} prompt tokens in a ${FIXED_CTX} window; no room for a whole game)`);
      break;
    }
    const r = await localCall({ model: args.model, messages, numPredict, numCtx: FIXED_CTX || 49152, think: args.think === "on" });
    lastDone = r.doneReason;
    messages.push({ role: "assistant", content: r.text });
    ink = extractInk(r.text);
    await writeGeneratedInk(ROOT, gameId, path.join("repair", `round-${round}.ink`), ink, { seats: { designer: `${args.model} (bare prompt)`, repair: `${args.model} (compile errors only)` }, specVersions: { designer: "d0.1", repair: REPAIR_SPEC_VERSION } });
    const s = size(ink);
    // A round counts only if validateDraft passes FIRST: an empty reply (the
    // window spent on thinking) compiles vacuously, and a reply cut off by
    // the window can compile by accident. The first Qwen run counted both.
    const v = validateDraft(ink, { knownComplete: r.doneReason === "stop" });
    s.valid = v.ok;
    if (!v.ok) s.invalid = v.why;
    trajectory.push({ round, ...s, doneReason: r.doneReason, outputTokens: r.evalCount, thinkingChars: r.thinkingChars, ms: r.ms });
    const verdict = !s.valid ? `INVALID (${s.invalid.slice(0, 90)}; done ${r.doneReason})` : s.compiles ? "COMPILES" : `still failing (${s.errors[0]?.slice(0, 90)})`;
    console.log(`${gameId} round ${round}: ${verdict} — ${s.knots} knots, ${s.chars} chars`);
    if (s.valid && s.compiles) { rescued = true; break; }
  }
  const analysis = rescued ? analyseGame(ink, { knownComplete: lastDone === "stop" }) : null;
  const result = {
    gameId,
    pitch: report.pitch,
    model: args.model,
    think: args.think,
    repair: REPAIR_SPEC_VERSION,
    rescued,
    contextExhausted: exhausted,
    ctx: FIXED_CTX,
    rounds: trajectory.length - 1,
    sizeRetained: +(trajectory.at(-1).chars / trajectory[0].chars).toFixed(2),
    knotsRetained: trajectory[0].knots ? +(trajectory.at(-1).knots / trajectory[0].knots).toFixed(2) : null,
    trajectory,
    analysis,
  };
  await mkdir(path.join(dir, "repair"), { recursive: true });
  await writeFile(path.join(dir, "repair", "repair.json"), JSON.stringify(result, null, 2) + "\n", "utf8");
  if (analysis) console.log(`   → gate ${analysis.gate.pass ? "PASS" : `FAIL: ${analysis.gate.hard[0]}`}`);
  results.push(result);
}

const repaired = results.filter((r) => r.rescued !== null);
const rescued = repaired.filter((r) => r.rescued);
const byRound = Array.from({ length: ROUNDS }, (_, i) => repaired.filter((r) => r.rescued && r.rounds <= i + 1).length);
const summary = {
  at: new Date().toISOString(),
  arm: args.arm,
  model: args.model,
  think: args.think,
  repair: REPAIR_SPEC_VERSION,
  games: repaired.length,
  rescued: rescued.length,
  cumulativeRescuedByRound: byRound,
  gatePassAfterRescue: rescued.filter((r) => r.analysis?.gate?.pass).length,
  medianSizeRetained: rescued.length ? rescued.map((r) => r.sizeRetained).sort((a, b) => a - b)[Math.floor(rescued.length / 2)] : null,
  contextExhausted: repaired.filter((r) => r.contextExhausted).length,
  rows: results.map((r) => ({ gameId: r.gameId, rescued: r.rescued, contextExhausted: r.contextExhausted, rounds: r.rounds, sizeRetained: r.sizeRetained, knotsRetained: r.knotsRetained, gate: r.analysis ? (r.analysis.gate.pass ? "PASS" : r.analysis.gate.hard[0]) : null })),
};
await writeFile(path.join(ROOT, "data", "studio", `${args.arm}-repair-summary.json`), JSON.stringify(summary, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ games: summary.games, rescued: summary.rescued, cumulativeRescuedByRound: byRound, gatePassAfterRescue: summary.gatePassAfterRescue, medianSizeRetained: summary.medianSizeRetained }));
