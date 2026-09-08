// The scrivener's bench — and, since the drafting A/B, the instrument that
// compares DRAFTING ARCHITECTURES on the same frozen briefs:
//   arm a: direct period drafting (the ratcheted s-spec, one seat)
//   arm b: two-stage — modern-English substance first, then period
//          re-composition (server/lib/workshop/two-stage.js)
// One law from the house applies here too: one draft is not a measurement —
// each arm draws --drafts per task and the comparison reads the means.
//
//   node scripts/scrivener-bench.mjs --twin shakespeare [--arm a|b|both]
//     [--drafts 2] [--scrivener claude-sonnet-5] [--judge claude-sonnet-5]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const providers = await import(new URL("../server/lib/providers.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { draftScene, SPEC_VERSION } = await import(new URL("../server/lib/workshop/scrivener.js", import.meta.url));
const { draftTwoStage } = await import(new URL("../server/lib/workshop/two-stage.js", import.meta.url));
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
const armArg = (args.arm || "both").toLowerCase();
const arms = armArg === "both" ? ["a", "b"] : [armArg];
const draftsPerCell = Number(args.drafts) || 2;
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

// The judge counts the W4 tells as NUMBERS. It never quotes canon and never
// knows which arm or spec wrote the draft.
const JUDGE_SYSTEM = `You are scoring one scene written in imitation of the London stage manner of 1613, counting specific departures from that manner. Count precisely; do not round up for emphasis. Return JSON only:
{
  "novelisticDirections": <number of stage directions describing mood, atmosphere, or a character's inner state rather than functional action>,
  "witMoments": <number of moments of period-shaped wit: a quibble or pun landed, a periodic prose build that turns at its close, a clown's inversion>,
  "registerShifts": <number of genuine register changes inside the scene: a song, a bawdy or low turn, comic business inside grave matter>,
  "archaismVeneer": <1-5: 5 = thou/hath sprinkled over plainly modern syntax throughout; 1 = the syntax itself is period-shaped>,
  "periodPlausibility": <1-10: 10 = could sit in a 1623 folio before a careful reader; judge the syntax and movement, not the spelling>,
  "notes": ["at most three short observations, no quotations from any real play"]
}`;

async function judgeDraft(text) {
  // 6000, not 2000: Claude 5's adaptive thinking is charged against
  // max_tokens, and 2000 silently starved the judge on longer drafts —
  // three arm-b cells came back undefined and were zero-filled into the
  // aggregate (the Evelyn-interrogator failure, again, in a new seat).
  const raw = await providers.chatCompletion({ provider: judge, system: JUDGE_SYSTEM, messages: [{ role: "user", content: text.slice(0, 12000) }], maxTokens: 6000, stream: true, onDelta: () => {} });
  const { parsed } = await parseWithRepair({ raw, provider: judge });
  return parsed || {};
}

async function produce(arm, task) {
  const base = { brief: task.brief, scenario: task.scenario, previousScenes: [], notes: null, previousDraft: null, establishedCast: task.establishedCast, providers, provider: scrivener };
  if (arm === "a") return { period: (await draftScene(base)).trim(), modern: null };
  const { modern, period } = await draftTwoStage(base);
  return { period, modern };
}

// ---------- draft, gate, judge — per arm, per task, per draft ----------
const cells = [];
for (const arm of arms) {
  for (const task of bench.tasks) {
    for (let d = 1; d <= draftsPerCell; d++) {
      log(`arm ${arm} · ${task.id} · draft ${d} (${arm === "a" ? `spec ${SPEC_VERSION}, one seat` : "two-stage"})…`);
      const { period, modern } = await produce(arm, task);
      const gates = {
        plagiarism: await checkPlagiarism(period, gateOpts),
        anachronism: await checkAnachronism(period, { ...gateOpts, properNouns: Object.values(task.brief).flatMap((v) => String(v || "").toLowerCase().match(/[a-z']{3,}/g) || []) }),
        metre: await checkMetre(period, { ...gateOpts, verseOrProse: task.brief.verseOrProse }),
      };
      const scores = await judgeDraft(period);
      log(`  gates: longest ${gates.plagiarism.longest}, anachronism ${gates.anachronism.pass ? "pass" : `FAIL ${gates.anachronism.flagged.slice(0, 4).join(",")}`}, metre ${gates.metre.skipped || `${gates.metre.inBand}/${gates.metre.of}`} · tells: nov ${scores.novelisticDirections}, wit ${scores.witMoments}, shifts ${scores.registerShifts}, veneer ${scores.archaismVeneer}/5, plaus ${scores.periodPlausibility}/10`);
      cells.push({ arm, task: task.id, draft: d, chars: period.length, gates: { longest: gates.plagiarism.longest, anachronism: gates.anachronism.pass, flagged: gates.anachronism.flagged.slice(0, 6), metre: gates.metre.skipped || `${gates.metre.inBand}/${gates.metre.of}`, metreInBand: gates.metre.skipped ? null : gates.metre.inBand }, scores, period, modern });
    }
  }
}

// ---------- aggregate ----------
const KEYS = ["novelisticDirections", "witMoments", "registerShifts", "archaismVeneer", "periodPlausibility"];
const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
const agg = {};
for (const arm of arms) {
  const rows = cells.filter((c) => c.arm === arm);
  agg[arm] = Object.fromEntries(KEYS.map((k) => [k, Number(mean(rows.map((r) => Number(r.scores[k]) || 0)).toFixed(2))]));
  agg[arm].metreInBandMean = Number(mean(rows.filter((r) => r.gates.metreInBand !== null).map((r) => r.gates.metreInBand)).toFixed(2));
  agg[arm].maxBorrow = Math.max(...rows.map((r) => r.gates.longest));
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const outFile = path.join(benchDir, `ab-${arms.join("")}-${SPEC_VERSION}-${stamp}.json`);
await writeFile(outFile, JSON.stringify({
  at: new Date().toISOString(), spec: SPEC_VERSION, arms, draftsPerCell, scrivener: scrivenerModel, judge: judgeModel,
  aggregates: agg,
  cells: cells.map(({ period, modern, ...c }) => c),
  texts: Object.fromEntries(cells.map((c) => [`${c.arm}-${c.task}-d${c.draft}`, { period: c.period, modern: c.modern }])),
}, null, 2) + "\n", "utf8");

console.log(`\n===== DRAFTING A/B (spec ${SPEC_VERSION}, ${draftsPerCell} draft(s)/cell, means) =====`);
console.log("arm  novelistic  wit  shifts  veneer  plausibility  metre-in-band  max-borrow");
for (const arm of arms) {
  const a = agg[arm];
  console.log(`  ${arm}  ${String(a.novelisticDirections).padStart(9)} ${String(a.witMoments).padStart(5)} ${String(a.registerShifts).padStart(6)} ${String(a.archaismVeneer).padStart(6)}/5 ${String(a.periodPlausibility).padStart(9)}/10 ${String(isNaN(a.metreInBandMean) ? "—" : a.metreInBandMean + "/4").padStart(12)} ${String(a.maxBorrow).padStart(9)}`);
}
console.log(`saved ${outFile}`);
