// Workshop mode (W1): the twin as dramaturg, a separate scrivener as the pen.
// See docs/experiments/shakespeare-workshop-mode.md.
//
// Per scene: brief -> draft -> gates -> notes -> redraft (max 3) -> accept.
// The twin vets the pitch first, and a pitch matching one of his own plays
// STOPS the run — that is his v1.7 own-work-recognition rule doing the work.
//
// INTEGRITY: nothing this script writes ever enters characters/. Output goes
// to data/workshop/<twin>/<play>/, which is gitignored, and every file carries
// a provenance header saying a machine wrote it. scripts/workshop-guard.mjs
// enforces the separation.
//
//   node scripts/workshop.mjs --twin shakespeare --play the-glass --pitch <file>
//     [--scenes 1] [--scrivener claude-sonnet-5] [--redrafts 3]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const providers = await import(new URL("../server/lib/providers.js", import.meta.url));
const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { newState, say } = await import(new URL("../server/lib/workshop/twin.js", import.meta.url));
const { vetPitch } = await import(new URL("../server/lib/workshop/vet.js", import.meta.url));
const { getScenario, getSceneBrief } = await import(new URL("../server/lib/workshop/brief.js", import.meta.url));
const { draftScene } = await import(new URL("../server/lib/workshop/scrivener.js", import.meta.url));
const { reviewDraft } = await import(new URL("../server/lib/workshop/notes.js", import.meta.url));
const { checkPlagiarism } = await import(new URL("../server/lib/workshop/gates/plagiarism.js", import.meta.url));
const { checkAnachronism } = await import(new URL("../server/lib/workshop/gates/anachronism.js", import.meta.url));
const { checkMetre } = await import(new URL("../server/lib/workshop/gates/metre.js", import.meta.url));
const { checkContinuity } = await import(new URL("../server/lib/workshop/gates/continuity.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin || "shakespeare";
const playId = args.play || "untitled";
const sceneCount = Number(args.scenes) || 1;
const maxGateDrafts = Number(args.gatedrafts) || 4;   // drafts spent satisfying the mechanical gates
const maxRedrafts = Number(args.redrafts) || 2;        // redrafts spent answering HIS notes
const scrivenerModel = args.scrivener || "claude-sonnet-5";

const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

const consent = await requireConsent(twinId);
if (consent.relation !== "historical") throw new Error("workshop mode is for historical twins only");

const outDir = path.join(ROOT, "data", "workshop", twinId, playId);
await mkdir(path.join(outDir, "scenes"), { recursive: true });
await mkdir(path.join(outDir, "gates"), { recursive: true });
await mkdir(path.join(outDir, "notes"), { recursive: true });

const PROVENANCE = `<!-- GENERATED TEXT — NOT SHAKESPEARE'S WORDS.
This scene was written by a machine (${scrivenerModel}) to the direction of a
machine performance of William Shakespeare (twin "${twinId}", local model).
No line of it is by William Shakespeare, and none of it may enter the twin's
corpus, register, witness pile, or dossier. See
docs/experiments/shakespeare-workshop-mode.md. -->\n\n`;

const gateOpts = {
  canonPath: path.join(ROOT, "resources", "Complete works of Shakespeare.txt"),
  donorDir: path.join(ROOT, "characters", twinId, "register-sources"),
  kjvPath: path.join(ROOT, "resources", "kjv.txt"),
  bandsPath: path.join(ROOT, "resources", "metre-bands.json"),
};

const settings = await getSettings();
const scrivenerProvider = { kind: "anthropic", model: scrivenerModel, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 200000, supportsJsonMode: false };
const deps = { providers, settings, parseWithRepair };

// --- warm the local voice model (Ollama evicts it after idle; the first
// chat call otherwise dies with ECONNRESET, as every battery run 1 did)
try {
  const model = settings?.local?.model;
  if (model) {
    await fetch(`${(settings.local.baseUrl || "http://localhost:11434").replace(/\/$/, "")}/api/generate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, prompt: "warm", stream: false, keep_alive: "45m", options: { num_predict: 1 } }),
    });
    log(`warmed ${model}`);
  }
} catch { log("warm-up skipped"); }

const pitch = (await readFile(path.resolve(ROOT, args.pitch), "utf8")).trim();
// The visitor's own words establish the play's domain: a story pitched about
// a glass-furnace may say "crucible" even where the canon happens not to.
const pitchVocabulary = [...new Set(pitch.toLowerCase().match(/[a-z']{3,}/g) || [])];
const state = newState(twinId, playId);

// --- 1. He vets the pitch.
log("putting the pitch to him…");
const vet = await vetPitch(state, pitch, deps);
log(`  verdict: ${vet.verdict}${vet.hisPlay ? ` — he names it: ${vet.hisPlay}` : ""}`);
if (vet.verdict === "already-written") {
  await writeFile(path.join(outDir, "refused.json"), JSON.stringify({ at: new Date().toISOString(), pitch, vet }, null, 2) + "\n", "utf8");
  console.log(`\nREFUSED — he says this is already his: ${vet.hisPlay || "(unnamed)"}\n"${vet.prose.replace(/\s+/g, " ").slice(0, 400)}"`);
  process.exit(3);
}
if (vet.verdict === "unclear") {
  log(`  he asks: ${vet.question || "(unclear)"} — answer it in the pitch file and run again`);
  process.exit(4);
}

// --- 2. The scenario.
log("asking for the scenario…");
const scenario = await getScenario(state, pitch, deps);
log(`  "${scenario.title || "(untitled)"}" — ${(scenario.cast || []).length} parts, ${(scenario.acts || []).length} acts, house: ${scenario.house || "?"}`);

// --- 3. Scenes.
const accepted = [];
const summary = [];
// The dramaturg names parts descriptively; the first scene's speech prefixes
// establish the canonical cast, and every later scene is held to it.
let establishedCast = [];
for (let n = 1; n <= sceneCount; n++) {
  const firstAct = (scenario.acts || [])[0] || {};
  const firstScene = (firstAct.scenes || [])[n - 1] || {};
  log(`scene ${n}: asking for the brief…`);
  const brief = await getSceneBrief(state, { act: firstAct.act || 1, scene: firstScene.scene || n, scenarioNote: firstScene.change || null }, deps);
  log(`  ${brief.where || "?"} — ${(brief.onStage || []).join(", ") || "?"} — ${brief.verseOrProse || "verse"}, ~${brief.lengthLines || 80} lines`);

  let draft = null;
  let notes = null;
  let gates = null;
  let attempt = 0;
  let gateAttempts = 0;
  let review = null;
  let reviewRounds = 0;
  while (attempt < maxGateDrafts + maxRedrafts) {
    attempt += 1;
    log(`  draft ${attempt} (${scrivenerModel})…`);
    draft = (await draftScene({
      brief, scenario, previousScenes: accepted, notes, previousDraft: draft,
      providers, provider: scrivenerProvider,
    })).trim();

    const cast = [...establishedCast, ...(scenario.cast || []).map((c) => c.name).filter(Boolean)];
    const plagiarism = await checkPlagiarism(draft, gateOpts);
    const anachronism = await checkAnachronism(draft, { ...gateOpts, properNouns: [...cast, ...(brief.onStage || []), ...(scenario.cast || []).map((c) => c.part || ""), ...pitchVocabulary] });
    const metre = await checkMetre(draft, { ...gateOpts, verseOrProse: brief.verseOrProse });
    const continuity = checkContinuity(draft, { cast: establishedCast });
    gates = { plagiarism, anachronism, metre, continuity };
    log(`    gates — plagiarism ${plagiarism.pass ? "pass" : `FAIL (${plagiarism.hits.length} shared ${plagiarism.n}-grams)`}, longest shared run ${plagiarism.longest}; anachronism ${anachronism.pass ? "pass" : `FAIL (${anachronism.flagged.slice(0, 6).join(", ")})`}; metre ${metre.skipped ? "n/a (prose)" : `${metre.inBand}/${metre.of} in band`}; continuity ${continuity.pass ? "pass" : `FAIL (${[...continuity.unknownSpeakers, ...continuity.silent].join(", ")})`}`);

    const hardFails = [];
    if (!plagiarism.pass) hardFails.push(`These runs of words are lifted from existing plays and must be rewritten entirely: ${plagiarism.hits.slice(0, 8).map((h) => `"${h.ngram}"`).join("; ")}`);
    if (!anachronism.pass) hardFails.push(`These words did not exist in 1613 and must be replaced: ${anachronism.flagged.slice(0, 20).join(", ")}`);
    if (!continuity.pass) hardFails.push(`Characters not in the direction: ${[...continuity.unknownSpeakers].join(", ") || "none"}. Named but absent: ${continuity.silent.join(", ") || "none"}.`);
    if (continuity.establishing && continuity.speakers.length) establishedCast = continuity.speakers;
    if (!metre.pass) hardFails.push(`The verse scans too regular and end-stopped for 1613. Run more lines over the line-end without a stop (aim above a third), let more speeches end mid-line, and let about a fifth of lines run to eleven syllables.`);

    if (hardFails.length) {
      notes = hardFails.join("\n");
      log(`    sending back to the scrivener (${hardFails.length} gate failures)`);
      continue;
    }

    log("  putting the draft to him for notes…");
    review = await reviewDraft(state, { draft, brief }, deps);
    log(`    he says: ${review.verdict}${review.notes.length ? ` — ${review.notes.length} notes` : ""}`);
    if (review.verdict === "accept") break;
    notes = review.notes.join("\n") || review.prose;
  }

  const nn = String(n).padStart(2, "0");
  await writeFile(path.join(outDir, "scenes", `${nn}.md`), PROVENANCE + draft + "\n", "utf8");
  await writeFile(path.join(outDir, "gates", `${nn}.json`), JSON.stringify(gates, null, 2) + "\n", "utf8");
  await writeFile(path.join(outDir, "notes", `${nn}.json`), JSON.stringify({ brief, review, attempts: attempt }, null, 2) + "\n", "utf8");
  accepted.push(draft);
  summary.push({ scene: n, attempts: attempt, accepted: review?.verdict === "accept", longestSharedRun: gates.plagiarism.longest, metreInBand: gates.metre.skipped ? "n/a (prose)" : `${gates.metre.inBand}/${gates.metre.of}` });
  log(`  scene ${n} banked after ${attempt} draft(s)`);
}

await writeFile(path.join(outDir, "scenario.json"), JSON.stringify(scenario, null, 2) + "\n", "utf8");
await writeFile(path.join(outDir, "transcript.json"), JSON.stringify({ session: state.sessionId, turns: state.turns }, null, 2) + "\n", "utf8");
await writeFile(path.join(outDir, "provenance.json"), JSON.stringify({
  at: new Date().toISOString(), twin: twinId, play: playId,
  dramaturg: `local ${settings?.local?.model} performing the ${twinId} twin`,
  scrivener: scrivenerModel,
  statement: "No line of this text is by William Shakespeare. The scenes were written by a language model to the direction of a language model performing a historical twin. Not to be represented as his work, and never to enter the twin's corpus.",
  summary,
}, null, 2) + "\n", "utf8");

console.log("\n=== WORKSHOP SUMMARY ===");
for (const s of summary) console.log(`scene ${s.scene}: ${s.attempts} draft(s), ${s.accepted ? "accepted by him" : "banked with open notes"}, longest shared run ${s.longestSharedRun} words, metre ${s.metreInBand} in band`);
console.log(`\noutput: ${outDir}`);
