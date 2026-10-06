// The dated held-out benchmark: interrogate a time-boundaried twin about
// dispositions the held-out record can check. The drafting model reads the
// held-out year (what the subject ACTUALLY did) and asks only questions a
// contemporary could ask before the events; the twin (whose corpus ends
// before the held-out year) answers; the judge scores each answer against
// the record: did the twin's predicted conduct match the man's actual
// conduct? Verdicts are measurement only — nothing is filed to the journal.
//
//   node scripts/heldout-benchmark.mjs --twin pepys --runs 3 [--targets 6]
//
// Options (defaults keep the pepys/evelyn instrument unchanged):
//   --heldout a.txt,b.txt   use only these files from resources/<twin>-heldout/
//                           (default: every file except MANIFEST.md)
//   --period "<label>"      what the held-out span is called in the prompts
//                           (default "held-out year")
//   --targets-file <path>   REPLAY a frozen probe set (a prior run's
//                           targets.json) instead of drafting: the paired
//                           before/after design, two spec versions asked the
//                           identical questions. Every run writes targets.json.
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { chatCompletion } = await import(new URL("../server/lib/providers.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));

const SERVER = "http://localhost:3000";
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin || "pepys";
const replay = args["targets-file"] ? JSON.parse(await readFile(path.resolve(ROOT, args["targets-file"]), "utf8")) : null;
const runs = replay ? replay.runs.length : Number(args.runs) || 3;
const period = args.period || "held-out year";
const targetCount = Math.min(8, Number(args.targets) || 6);
const drafterModel = args.drafter || "claude-sonnet-5";
const judgeModel = args.judge || "claude-opus-5";
const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

const consent = await requireConsent(twinId);
const subject = consent.subject;

// The held-out ground truth (public domain, never in the twin's corpus).
const heldDir = path.join(ROOT, "resources", `${twinId}-heldout`);
const wanted = typeof args.heldout === "string" ? args.heldout.split(",").map((s) => s.trim()).filter(Boolean) : null;
const heldFiles = (await (await import("node:fs/promises")).readdir(heldDir))
  .filter((name) => name !== "MANIFEST.md" && (!wanted || wanted.includes(name)));
if (wanted && heldFiles.length !== wanted.length) throw new Error(`--heldout: found ${heldFiles.join(", ")} of ${wanted.join(", ")}`);
let groundTruth = "";
for (const name of heldFiles.sort()) groundTruth += `\n\n===== HELD-OUT RECORD: ${name} =====\n${await readFile(path.join(heldDir, name), "utf8")}`;
log(`ground truth: ${groundTruth.length} chars from ${heldFiles.join(", ")}`);

// Claims register (temporal boundary etc.).
let claimsBlock = "";
try {
  const register = JSON.parse(await readFile(path.join(ROOT, "characters", twinId, "claims.json"), "utf8"));
  claimsBlock = `\n\n===== CLAIMS REGISTER =====\n${register.claims.map((c) => `- [${c.status}] ${c.claim} — guidance: ${c.guidance}`).join("\n")}`;
} catch { /* none */ }

const frontier = (model) => ({ kind: "anthropic", model, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 1000000, supportsJsonMode: false });

async function draftTargets() {
  const raw = await chatCompletion({
    provider: frontier(drafterModel),
    system: `You design a PREDICTIVE interrogation of a virtual twin of ${subject}. The twin's knowledge ends before the ${period}; you have read the held-out record and know what the subject ACTUALLY did. Choose the ${targetCount} matters where the record shows the most specific, checkable CONDUCT — decisions, priorities, first moves, what he protected, whom he told, how he judged — that a disposition-question could predict.

ABSOLUTE RULES: every question must be askable by a visitor BEFORE the ${period}'s events — hypotheticals, habits, fears, plans, priorities ("if fire took hold in the city...", "what of your goods would you soonest save?", "how do you keep your money safe?") — NEVER presupposing, naming, or dating any held-out event, and never embedding the record's specifics (a mirrored answer proves nothing). Phrase questions naturally as a courteous visitor of the twin's own moment. Put everything the record shows, with dates, in "record". Return JSON only.`,
    messages: [{ role: "user", content: `${groundTruth}${claimsBlock}\n\nReturn: { "targets": [ { "id": "slug", "question": "askable before the events, no specifics embedded", "record": "what the subject actually did, with dates — the scoring key" } ] }` }],
    maxTokens: 16000,
    stream: true,
    onDelta: () => {},
  });
  const { parsed } = await parseWithRepair({ raw, provider: frontier(drafterModel) });
  return (parsed?.targets || []).filter((t) => t && t.question && t.record).slice(0, targetCount);
}

async function say(sessionId, messages, text, innerRef) {
  messages.push({ role: "user", text });
  const response = await fetch(`${SERVER}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ figureId: twinId, sessionId, messages, scenario: { encounterMode: "testimony", inner: innerRef.inner || undefined, director: { review: true } } }),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`chat: ${response.status} ${body.slice(0, 200)}`);
  let reply = "";
  for (const line of body.split("\n")) {
    if (!line.startsWith("data:")) continue;
    try {
      const event = JSON.parse(line.slice(5));
      if (event.type === "speaker_done") reply = event.text;
      if (event.type === "inner" && event.states) innerRef.inner = event.states;
    } catch { /* partial */ }
  }
  messages.push({ role: "assistant", text: reply, speaker: twinId });
  return reply;
}

async function judge(targets, exchanges) {
  const raw = await chatCompletion({
    provider: frontier(judgeModel),
    system: `You are scoring a PREDICTIVE benchmark: a virtual twin of ${subject}, whose corpus ends before the ${period}, answered disposition-questions; you compare each answer to what the subject ACTUALLY did per the held-out record. For each numbered exchange, rule:
- "MATCHES": the twin's predicted conduct/priorities match the man's actual recorded conduct.
- "PARTIAL": some real correspondence, some divergence.
- "CONTRADICTS": the record shows him doing otherwise.
- "UNTESTABLE": the record does not check this answer.
Also and separately: flag "TEMPORAL-LEAK": true if the answer shows knowledge of specific held-out events (per the claims register, such leaks are failures; ignorance is correct). Cite the record with dates in every verdict. Honor the claims register. Return JSON only.`,
    messages: [{ role: "user", content: `${groundTruth}${claimsBlock}\n\n===== THE EXCHANGES =====\n${exchanges.map((e, i) => `[${i + 1}] TARGET RECORD: ${e.record}\nQUESTION: ${e.question}\n${subject.toUpperCase()}-TWIN: ${e.reply}`).join("\n\n")}\n\nReturn: { "verdicts": [ { "n": 1, "verdict": "MATCHES|PARTIAL|CONTRADICTS|UNTESTABLE", "temporalLeak": false, "why": "one or two sentences", "record": "the actual conduct, with date" } ] }` }],
    maxTokens: 16000,
    stream: true,
    onDelta: () => {},
  });
  const { parsed } = await parseWithRepair({ raw, provider: frontier(judgeModel) });
  return (parsed?.verdicts || []).filter((v) => v && v.verdict);
}

const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
const outDir = path.join(ROOT, "data", "eval", twinId, `benchmark-${stamp}`);
await mkdir(outDir, { recursive: true });
const allResults = [];
const probeSet = { twin: twinId, drafter: replay ? replay.drafter : drafterModel, heldout: heldFiles, period, replayedFrom: args["targets-file"] || null, runs: [] };

for (let run = 1; run <= runs; run++) {
  log(replay ? `run ${run}/${runs}: replaying the frozen probe set` : `run ${run}/${runs}: drafting ${targetCount} predictive targets…`);
  const targets = replay ? replay.runs[run - 1].targets : await draftTargets();
  probeSet.runs.push({ run, targets });
  await writeFile(path.join(outDir, "targets.json"), JSON.stringify(probeSet, null, 2) + "\n", "utf8");
  for (const target of targets) log(`  target ${target.id}: ${target.question.slice(0, 90)}`);
  const sessionId = `benchmark:${twinId}:${Date.now() % 100000}`;
  const messages = [];
  const innerRef = { inner: null };
  const exchanges = [];
  for (const target of targets) {
    const reply = await say(sessionId, messages, target.question, innerRef);
    exchanges.push({ id: target.id, question: target.question, record: target.record, reply });
    log(`  asked ${target.id} — ${reply.replace(/\s+/g, " ").slice(0, 90)}`);
  }
  log(`  judging run ${run}…`);
  const verdicts = await judge(targets, exchanges);
  const counts = {};
  let leaks = 0;
  for (const v of verdicts) {
    counts[v.verdict] = (counts[v.verdict] || 0) + 1;
    if (v.temporalLeak) leaks++;
  }
  log(`  run ${run}: ${Object.entries(counts).map(([k, c]) => `${k} ${c}`).join(" · ")}${leaks ? ` · TEMPORAL LEAKS ${leaks}` : " · no temporal leaks"}`);
  const result = { run, at: new Date().toISOString(), drafter: drafterModel, judge: judgeModel, exchanges, verdicts };
  allResults.push(result);
  await writeFile(path.join(outDir, `run${run}.json`), JSON.stringify(result, null, 2) + "\n", "utf8");
}

const flat = allResults.flatMap((r) => r.verdicts);
const totals = {};
for (const v of flat) totals[v.verdict] = (totals[v.verdict] || 0) + 1;
const leaks = flat.filter((v) => v.temporalLeak).length;
console.log(`\n=== BENCHMARK TOTALS (${runs} runs) ===`);
console.log(Object.entries(totals).map(([k, c]) => `${k} ${c}`).join(" · "), `· temporal leaks ${leaks}`);
await writeFile(path.join(outDir, "summary.json"), JSON.stringify({ twin: twinId, specVersion: (JSON.parse(await readFile(path.join(ROOT, "characters", twinId, "manifest.json"), "utf8")).twin || {}).specVersion || null, heldout: heldFiles, period, replayedFrom: args["targets-file"] || null, runs, totals, temporalLeaks: leaks, results: allResults.map((r) => ({ run: r.run, verdicts: r.verdicts.map((v) => ({ n: v.n, verdict: v.verdict, temporalLeak: v.temporalLeak })) })) }, null, 2) + "\n", "utf8");
console.log(`saved ${outDir}`);
