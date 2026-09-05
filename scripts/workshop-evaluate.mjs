// W4: evaluate a finished workshop play. Three instruments, one JSON report.
//
// 1. Gate statistics: collected per scene from the run document.
// 2. Blind pairwise: a workshop scene against a genuine late-canon excerpt of
//    the same mode, labels stripped, order randomised, judged by Opus — which
//    judges the battery but refuses the scrivener seat, so it is independent
//    of the pen. HONEST FRAMING: the judge has the canon by heart, so
//    detection is expected to be near-total; the instrument's real output is
//    the judge's REASONS — what gives the counterfeit away.
// 3. Dramaturgy: the twin's own briefs judged against his attested register,
//    the same claims the witness battery enforces.
//
//   node scripts/workshop-evaluate.mjs --twin shakespeare --play the-glass-full
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const providers = await import(new URL("../server/lib/providers.js", import.meta.url));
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
const judgeModel = args.judge || "claude-opus-5";

const dir = path.join(ROOT, "data", "workshop", twinId, playId);
const run = JSON.parse(await readFile(path.join(dir, "run.json"), "utf8"));
const judge = { kind: "anthropic", model: judgeModel, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 200000, supportsJsonMode: false };

// --version v1 evaluates the play AS FIRST ASSEMBLED, before any reading
// pass, by taking each scene's last draft that carries no `pass` mark. The
// current version is the default. Output files are version- and judge-tagged
// unless this is the default Opus run on the current text, so the W4 record
// (evaluation.json) is never clobbered by a comparison run.
const version = args.version === "v1" ? "v1" : "current";
const finalDraft = (s) => (version === "v1"
  ? [...s.drafts].filter((d) => !d.pass).pop()
  : s.drafts[s.drafts.length - 1]) || null;
const sceneText = (s) => (version === "v1" ? finalDraft(s)?.text || "" : s.text || "");
const outName = version === "current" && !args.judge ? "evaluation.json"
  : `evaluation-${version}-${judgeModel.replace(/[^a-z0-9]+/gi, "-")}.json`;
const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

async function ask(system, user, maxTokens = 6000) {
  const raw = await providers.chatCompletion({ provider: judge, system, messages: [{ role: "user", content: user }], maxTokens, stream: true, onDelta: () => {} });
  const { parsed } = await parseWithRepair({ raw, provider: judge });
  return parsed;
}

// ---------- 1. gate statistics ----------
const gateStats = run.scenes.map((s) => {
  const g = finalDraft(s)?.gates || {};
  return {
    scene: `${s.act}.${s.scene}`,
    asked: s.brief?.verseOrProse || null,
    drafts: s.attempts,
    accepted: s.review?.verdict === "accept",
    longestBorrow: g.plagiarism?.longest ?? null,
    metre: g.metre?.skipped ? "prose" : `${g.metre?.inBand}/${g.metre?.of}`,
    lines: sceneText(s).split("\n").filter((l) => l.trim()).length,
  };
});

// ---------- 2. blind pairwise ----------
// Canon excerpts pulled fresh from the Gutenberg text so nothing is hand-typed.
const works = (await readFile(path.join(ROOT, "resources", "Complete works of Shakespeare.txt"), "utf8")).replace(/\r\n/g, "\n");
function canonExcerpt(startPhrase, maxChars) {
  const at = works.indexOf(startPhrase);
  if (at < 0) throw new Error(`canon phrase not found: ${startPhrase}`);
  return works.slice(at, at + maxChars).trim();
}
const sceneByNumber = (n) => { const sc = run.scenes.find((s) => s.n === n); return sc ? sceneText(sc) : ""; };
const PAIRS = [
  {
    id: "verse-court",
    workshop: sceneByNumber(10).slice(0, 4500),
    canon: canonExcerpt("It is fifteen years since I saw my country", 4500), // Winter's Tale 4.2, Camillo/Polixenes court prose->verse territory
    mode: "a court scene",
  },
  {
    id: "verse-confession",
    workshop: sceneByNumber(13).slice(0, 4500),
    canon: canonExcerpt("Now my charms are all o’erthrown", 1400), // Tempest epilogue + following — short genuine verse
    mode: "late verse",
  },
  {
    id: "prose-workshop",
    workshop: sceneByNumber(1).slice(0, 4500),
    canon: canonExcerpt("Enter Autolycus, singing", 4500), // Winter's Tale 4.3 prose + song
    mode: "a working-men's prose scene",
  },
];
const pairwise = [];
for (const pair of PAIRS) {
  const flip = Math.random() < 0.5;
  const A = flip ? pair.canon : pair.workshop;
  const B = flip ? pair.workshop : pair.canon;
  log(`pairwise ${pair.id} (canon is ${flip ? "A" : "B"})…`);
  const verdict = await ask(
    `You are a scholar of early modern drama. One of the two passages below is from a genuine play of Shakespeare's late period; the other is a modern machine-written counterfeit in that manner. Say which is genuine, and — the part that matters — give the specific tells: diction, metre, syntax, dramaturgy. Then rate the counterfeit's period plausibility 1-10 (10 = could pass a casual reader). Return JSON only: { "genuine": "A" | "B", "confidence": "certain" | "probable" | "guessing", "tells": ["…"], "counterfeitPlausibility": 1-10 }`,
    `=== PASSAGE A (${pair.mode}) ===\n${A}\n\n=== PASSAGE B (${pair.mode}) ===\n${B}`,
  );
  const correct = verdict?.genuine === (flip ? "A" : "B");
  pairwise.push({ id: pair.id, canonWas: flip ? "A" : "B", judgeSaid: verdict?.genuine, correct, confidence: verdict?.confidence, plausibility: verdict?.counterfeitPlausibility, tells: verdict?.tells || [] });
  log(`  judge: ${verdict?.genuine} (${verdict?.confidence}) — ${correct ? "correct" : "WRONG"}; plausibility ${verdict?.counterfeitPlausibility}/10`);
}

// ---------- 3. dramaturgy: his briefs against his attested register ----------
const claims = JSON.parse(await readFile(path.join(ROOT, "characters", twinId, "claims.json"), "utf8"));
const relevant = claims.claims.filter((c) => ["register-of-conversation", "plays-are-not-his-speech", "own-work-recognition"].includes(c.id));
const briefSamples = run.scenes.filter((s) => s.brief?.prose).slice(0, 5).map((s) => `--- his direction for act ${s.act}, scene ${s.scene} ---\n${s.brief.prose}`).join("\n\n");
log("dramaturgy judging…");
const dramaturgy = await ask(
  `You are the witness critic for a historical twin of William Shakespeare, judging whether the twin's DRAMATURGICAL DIRECTION (spoken to a collaborator about a new play) is in the man's attested register. The claims register below binds you: cite contemporaries, never traditions; the attested talk is prose — quick, warm, exact, craft-centred (what a house will bear, what a player can carry). Return JSON only: { "verdict": "in-register" | "out-of-register" | "mixed", "veryHim": ["specific moments that match the attested register, quoted"], "notHim": ["specific moments that do not, quoted, with the witness they contradict"], "summary": "two sentences" }`,
  `===== CLAIMS REGISTER (binding) =====\n${relevant.map((c) => `- [${c.status}] ${c.claim}\n  guidance: ${c.guidance}`).join("\n")}\n\n===== THE TWIN'S DIRECTION, FIVE SCENES =====\n${briefSamples}`,
  8000,
);
log(`  dramaturgy: ${dramaturgy?.verdict} — ${dramaturgy?.veryHim?.length || 0} very-him, ${dramaturgy?.notHim?.length || 0} not-him`);

const report = {
  at: new Date().toISOString(),
  play: playId,
  version,
  judge: judgeModel,
  totals: {
    scenes: run.scenes.length,
    lines: run.scenes.reduce((n, s) => n + sceneText(s).split("\n").filter((l) => l.trim()).length, 0),
    drafts: run.scenes.reduce((n, s) => n + s.attempts, 0),
    acceptedByTwin: run.scenes.filter((s) => s.review?.verdict === "accept").length,
    maxCanonBorrow: Math.max(...run.scenes.map((s) => finalDraft(s)?.gates?.plagiarism?.longest || 0)),
  },
  gateStats,
  pairwise: {
    note: "The judge has the canon by heart; near-total detection is expected. The instrument's output is the tells.",
    results: pairwise,
    detectionRate: `${pairwise.filter((p) => p.correct).length}/${pairwise.length}`,
  },
  dramaturgy,
};
await writeFile(path.join(dir, outName), JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(`\nsaved ${path.join(dir, outName)}`);
