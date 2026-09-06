// The scrivener's own bench, so its spec can ratchet like the twin's.
//
// The twin has spec versions measured by the battery; the play has passes
// measured by the reading; the scrivener seat had a static system prompt
// while owning the best-characterised failures in the project (novelistic
// directions, monogeneric register, modern wit, veneer archaism — the W4
// tells). Rule applied here as everywhere: one fold, then measure.
//
// Fixed tasks: two briefs frozen from The Glass Full's run document (one
// prose shop scene, one verse court scene), written once with provenance to
// data/workshop/<twin>/scrivener-bench/bench.json (gitignored — the briefs
// are twin-generated prose and stay out of the repo per the workshop rules).
// Each bench run drafts both fresh with the CURRENT scrivener spec, runs the
// gates, and has a judge count the tells. Results are stamped with the
// scrivener spec version; the ratchet trail is the git log of scrivener.js.
//
//   node scripts/scrivener-bench.mjs --twin shakespeare [--scrivener claude-sonnet-5] [--judge claude-sonnet-5]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const providers = await import(new URL("../server/lib/providers.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { draftScene, SPEC_VERSION } = await import(new URL("../server/lib/workshop/scrivener.js", import.meta.url));
const { checkPlagiarism } = await import(new URL("../server/lib/workshop/gates/plagiarism.js", import.meta.url));
const { checkAnachronism } = await import(new URL("../server/lib/workshop/gates/anachronism.js", import.meta.url));
const { checkMetre } = await import(new URL("../server/lib/workshop/gates/metre.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const t = process.argv[i];
  if (!t.startsWith("--")) continue;
  const next = process.argv[i + 1];
  if (next && !next.startsWith("--")) { args[t.slice(2)] = next; i++; } else args[t.slice(2)] = true;
}
const twinId = args.twin || "shakespeare";
const scrivenerModel = args.scrivener || "claude-sonnet-5";
const judgeModel = args.judge || "claude-sonnet-5";
const apiKey = process.env.ANTHROPIC_API_KEY || null;
if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
const scrivener = { kind: "anthropic", model: scrivenerModel, apiKey, contextTokens: 200000, supportsJsonMode: false };
const judge = { kind: "anthropic", model: judgeModel, apiKey, contextTokens: 200000, supportsJsonMode: false };

const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

// ---------- the frozen tasks ----------
const benchDir = path.join(ROOT, "data", "workshop", twinId, "scrivener-bench");
await mkdir(benchDir, { recursive: true });
const benchFile = path.join(benchDir, "bench.json");
let bench;
try {
  bench = JSON.parse(await readFile(benchFile, "utf8"));
} catch {
  const run = JSON.parse(await readFile(path.join(ROOT, "data", "workshop", twinId, "the-glass-full", "run.json"), "utf8"));
  const take = (n) => {
    const s = run.scenes.find((x) => x.n === n);
    return { id: `${s.act}.${s.scene}`, brief: s.brief, establishedCast: [], scenario: { title: run.scenario?.title, house: run.scenario?.house, cast: run.scenario?.cast } };
  };
  bench = {
    provenance: "GENERATED TEXT — the briefs below are the machine twin's prose, frozen from the-glass-full run.json as a fixed scrivener benchmark. Never Shakespeare's words; never to enter the twin's corpus.",
    frozenAt: new Date().toISOString(),
    tasks: [take(1), take(10)], // 1.1 prose shop scene; 4.1 verse court scene
  };
  await writeFile(benchFile, JSON.stringify(bench, null, 2) + "\n", "utf8");
  log(`froze ${bench.tasks.length} bench tasks to ${benchFile}`);
}

const gateOpts = {
  canonPath: path.join(ROOT, "resources", "Complete works of Shakespeare.txt"),
  donorDir: path.join(ROOT, "characters", twinId, "register-sources"),
  kjvPath: path.join(ROOT, "resources", "kjv.txt"),
  bandsPath: path.join(ROOT, "resources", "metre-bands.json"),
};

// The judge counts the W4 tells as NUMBERS so folds are comparable. It never
// quotes canon and never sees which spec version wrote the draft.
const JUDGE_SYSTEM = `You are scoring one scene written in imitation of the London stage manner of 1613, counting specific departures from that manner. Count precisely; do not round up for emphasis. Return JSON only:
{
  "novelisticDirections": <number of stage directions describing mood, atmosphere, or a character's inner state rather than functional action>,
  "witMoments": <number of moments of period-shaped wit: a quibble or pun landed, a periodic prose build that turns at its close, a clown's inversion>,
  "registerShifts": <number of genuine register changes inside the scene: a song, a bawdy or low turn, comic business inside grave matter>,
  "archaismVeneer": <1-5: 5 = thou/hath sprinkled over plainly modern syntax throughout; 1 = the syntax itself is period-shaped>,
  "notes": ["at most three short observations, no quotations from any real play"]
}`;

async function judgeDraft(text) {
  const raw = await providers.chatCompletion({ provider: judge, system: JUDGE_SYSTEM, messages: [{ role: "user", content: text.slice(0, 12000) }], maxTokens: 2000, stream: true, onDelta: () => {} });
  const { parsed } = await parseWithRepair({ raw, provider: judge });
  return parsed || {};
}

// ---------- draft, gate, judge ----------
const results = [];
for (const task of bench.tasks) {
  log(`drafting ${task.id} (scrivener spec ${SPEC_VERSION}, ${scrivenerModel})…`);
  const text = (await draftScene({ brief: task.brief, scenario: task.scenario, previousScenes: [], notes: null, previousDraft: null, establishedCast: task.establishedCast, providers, provider: scrivener })).trim();
  const gates = {
    plagiarism: await checkPlagiarism(text, gateOpts),
    anachronism: await checkAnachronism(text, { ...gateOpts, properNouns: Object.values(task.brief).flatMap((v) => String(v || "").toLowerCase().match(/[a-z']{3,}/g) || []) }),
    metre: await checkMetre(text, { ...gateOpts, verseOrProse: task.brief.verseOrProse }),
  };
  log(`  gates: plagiarism ${gates.plagiarism.pass ? "pass" : "FAIL"} (longest ${gates.plagiarism.longest}), anachronism ${gates.anachronism.pass ? "pass" : `FAIL ${gates.anachronism.flagged.slice(0, 5).join(",")}`}, metre ${gates.metre.skipped || `${gates.metre.inBand}/${gates.metre.of}`}`);
  const scores = await judgeDraft(text);
  log(`  tells: novelistic ${scores.novelisticDirections}, wit ${scores.witMoments}, registerShifts ${scores.registerShifts}, veneer ${scores.archaismVeneer}/5`);
  results.push({ task: task.id, chars: text.length, gates: { longest: gates.plagiarism.longest, anachronism: gates.anachronism.pass, metre: gates.metre.skipped || `${gates.metre.inBand}/${gates.metre.of}` }, scores, text });
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const outFile = path.join(benchDir, `result-${SPEC_VERSION}-${stamp}.json`);
await writeFile(outFile, JSON.stringify({ at: new Date().toISOString(), spec: SPEC_VERSION, scrivener: scrivenerModel, judge: judgeModel, results: results.map(({ text, ...r }) => r), texts: Object.fromEntries(results.map((r) => [r.task, r.text])) }, null, 2) + "\n", "utf8");

console.log(`\n===== SCRIVENER BENCH, spec ${SPEC_VERSION} =====`);
for (const r of results) console.log(`  ${r.task}: novelistic ${r.scores.novelisticDirections}, wit ${r.scores.witMoments}, registerShifts ${r.scores.registerShifts}, veneer ${r.scores.archaismVeneer}/5, longest borrow ${r.gates.longest}, metre ${r.gates.metre}`);
console.log(`saved ${outFile}`);
