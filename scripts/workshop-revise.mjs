// A DESIGNED revision pass: the dramaturg's own re-lay map, executed through
// the engine scene by scene. Where the reading pass mends what HIS reading
// flags, this pass mends what a settled design (his consults with the patron,
// on the record beside the run) has already decided — the map says which
// scenes stand, which are mended, which are struck and new-set, and what new
// scenes extend the play.
//
// Everything runs through the ordinary machinery: the twin re-briefs each
// target scene in the run's own conversation (a fresh session would deny the
// play is his), the scrivener drafts under the four gates, the twin reviews
// the fair copy, the bank step files scene/gates/notes and audits the ledger.
// The driver only points the cursor and carries the charge.
//
//   node scripts/workshop-revise.mjs --twin shakespeare --play <id> --map <file>
//
// The map file (kept beside the run for provenance):
//   {
//     preamble: "one message to the dramaturg framing the pass, or null",
//     castAdd: [{ name, part }],            // new parts for the scenario's cast list
//     finalBeat: "new ending, or null",     // re-arms the ending-guard
//     limitsScenes: 19,                     // extend the run past its old cap, or null
//     grid: [{ act, scene, where?, who?, change? }],  // scenario grid updates
//     act5: [{ scene, where, who, change }],          // replace one act's scene list
//     act5act: 5,
//     targets: [{ n, kind: "mend" | "new-set" | "new", charge, penNote? }]
//   }
import { copyFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const providers = await import(new URL("../server/lib/providers.js", import.meta.url));
const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { loadRun, saveRun, advance, runDir } = await import(new URL("../server/lib/workshop/run.js", import.meta.url));
const { loadProfile, gateOptsFrom } = await import(new URL("../server/lib/workshop/profile.js", import.meta.url));
const { say } = await import(new URL("../server/lib/workshop/twin.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const token = process.argv[i];
  if (!token.startsWith("--")) continue;
  const next = process.argv[i + 1];
  const key = token.replace(/^--/, "");
  if (next && !next.startsWith("--")) { args[key] = next; i++; } else { args[key] = true; }
}
const twinId = args.twin || "shakespeare";
const playId = args.play;
if (!playId || !args.map) throw new Error("usage: --twin <id> --play <id> --map <file>");

const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

const consent = await requireConsent(twinId);
if (consent.relation !== "historical") throw new Error("workshop mode is for historical twins only");

const run = await loadRun(ROOT, twinId, playId);
if (!run) throw new Error(`no run at data/workshop/${twinId}/${playId}`);
const map = JSON.parse(await readFile(path.resolve(ROOT, args.map), "utf8"));
if (!Array.isArray(map.targets) || !map.targets.length) throw new Error("map has no targets");

// The pass rewrites banked scenes in place; the pre-pass run document is the
// only full record of what stood before. Keep it.
// Minute-grained stamp: a second pass on the same day must not clobber the
// first pass's backup.
const stamp = new Date().toISOString().slice(0, 16).replace(/:/g, "-");
const dir = runDir(ROOT, twinId, playId);
await copyFile(path.join(dir, "run.json"), path.join(dir, `run.pre-revision-${stamp}.json`));
try { await copyFile(path.join(dir, "play.md"), path.join(dir, `play.pre-revision-${stamp}.md`)); } catch {}
log(`backed up run.json and play.md as *.pre-revision-${stamp}.*`);

const settings = await getSettings();
const profile = await loadProfile(ROOT, twinId);
const pitchVocabulary = [...new Set(run.pitch.toLowerCase().match(/[a-z']{3,}/g) || [])];
const deps = {
  root: ROOT,
  providers, settings, parseWithRepair,
  pitchVocabulary,
  profile,
  scrivenerProvider: { kind: "anthropic", model: run.scrivener, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 200000, supportsJsonMode: false },
  gateOpts: gateOptsFrom(profile),
};
if (!deps.scrivenerProvider.apiKey) throw new Error("ANTHROPIC_API_KEY is not set — the scrivener cannot draft");

// Warm the local voice model (Ollama evicts the weights after idle).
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

// The pass adds ~6-8 turns per target to the run's conversation, and every
// /api/chat call replays the whole history through the local model. Fold the
// middle when it grows long — the full exchanges survive in state.turns.
function compact(state) {
  if ((state.messages || []).length <= 110) return;
  const keep = 8;
  const removed = state.messages.length - keep;
  state.messages.splice(keep, removed,
    { role: "user", text: "(The pass of mending went forward: scene upon scene you directed anew to the settled design, the pen set each fair, you heard each read and judged it; all stands in the book.)" },
    { role: "assistant", text: "(He directed the mending through; the book holds it.)", speaker: state.twinId });
  log(`compacted his history: ${removed} folded, now ${state.messages.length}`);
}

// Apply the map's scenario changes before any briefing: the grid's `change`
// rides into every brief ask, so it must describe the REVISED design.
if (Array.isArray(map.castAdd)) {
  run.scenario.cast = run.scenario.cast || [];
  for (const c of map.castAdd) {
    if (!run.scenario.cast.some((x) => x.name === c.name)) run.scenario.cast.push({ forPlayer: null, ...c });
  }
  log(`cast: +${map.castAdd.map((c) => c.name).join(", ")}`);
}
for (const g of map.grid || []) {
  const act = (run.scenario.acts || []).find((a) => a.act === g.act);
  const sc = act?.scenes?.find((s) => s.scene === g.scene);
  if (!sc) { log(`grid: no scene ${g.act}.${g.scene} — skipped`); continue; }
  if (g.where) sc.where = g.where;
  if (g.who) sc.who = g.who;
  if (g.change) sc.change = g.change;
}
if (Array.isArray(map.act5)) {
  const act = (run.scenario.acts || []).find((a) => a.act === (map.act5act || 5));
  if (!act) throw new Error(`no act ${map.act5act || 5} in the scenario`);
  act.scenes = map.act5.map((s) => ({ where: null, who: null, change: null, ...s }));
  log(`act ${act.act} grid replaced: ${act.scenes.length} scene(s)`);
}
if (map.finalBeat) {
  run.scenario.finalBeat = String(map.finalBeat).slice(0, 600);
  log(`final beat re-armed: ${run.scenario.finalBeat.slice(0, 100)}…`);
}
if (map.limitsScenes) {
  const gridTotal = (run.scenario.acts || []).reduce((n, a) => n + (a.scenes || []).length, 0);
  run.limits.scenes = Math.min(Number(map.limitsScenes), gridTotal || Number(map.limitsScenes));
  log(`limits.scenes = ${run.limits.scenes} (grid holds ${gridTotal})`);
}
// A guided run would pause at every brief hold; the pass is its own designed
// supervision, so it runs the engine unheld.
run.mode = "autopilot";
run.passes = run.passes || [];
run.passes.push({ kind: "revision", at: new Date().toISOString(), map: path.basename(args.map), targets: map.targets.map((t) => `${t.n}:${t.kind}`) });
await saveRun(ROOT, run);

if (map.preamble) {
  log("preamble to the dramaturg…");
  const reply = await say(run.conversation, map.preamble);
  log("he says:", reply.slice(0, 160).replace(/\n/g, " ") + "…");
  await saveRun(ROOT, run);
}

const describe = (event) => {
  const d = event.detail || {};
  switch (event.event) {
    case "brief": return `scene ${d.scene} brief: ${d.where} — ${(d.onStage || []).join(", ")} — ${d.verseOrProse}, ~${d.lengthLines} lines`;
    case "draft": return `scene ${d.scene} draft ${d.attempt}: plagiarism ${d.gates.plagiarism ? "pass" : "FAIL"} (longest ${d.gates.longestSharedRun}), anachronism ${d.gates.anachronism ? "pass" : `FAIL ${d.gates.flagged.join(", ")}`}, metre ${d.gates.metre}, continuity ${d.gates.continuity ? "pass" : "FAIL"}${d.failures ? ` -> ${d.failures} gate failure(s)` : ""}`;
    case "review": return `scene ${d.scene}: he says ${d.verdict}${d.notes ? ` with ${d.notes} notes` : ""}`;
    case "banked": return `scene ${d.scene} banked after ${d.attempts} draft(s)${d.accepted ? " — accepted by him" : " — open notes"}`;
    default: return `${event.event} ${JSON.stringify(d).slice(0, 140)}`;
  }
};

const MEND_PEN_NOTE = "The dramatist has re-directed this scene: the direction above is the NEW direction, and your earlier setting of the scene stands below as your last draft. Mend it to the new direction — keep every line and passage the new direction does not touch, and set down fresh what it changes.";

for (const t of map.targets) {
  const n = Number(t.n);
  log(`\n=== TARGET scene ${n} (${t.kind}) ===`);
  let scene = run.scenes.find((s) => s.n === n);
  if (t.kind !== "new") {
    if (!scene) throw new Error(`target ${n} is "${t.kind}" but the run has no such scene`);
    scene.status = "drafting";
    scene.attempts = 0; scene.gateAttempts = 0; scene.noteRounds = 0; scene.metreAttempts = 0;
    scene.gateNotes = null; scene.openGateFailures = null; scene.review = null;
    if (t.kind === "mend") {
      // The pen mends the standing text: keep only the banked draft as "your
      // last draft", and carry the mend framing as the dramatist's note.
      scene.drafts = scene.drafts.slice(-1);
      scene.humanNote = [MEND_PEN_NOTE, t.penNote || null].filter(Boolean).join("\n");
    } else {
      // new-set: struck and set down fresh — a first draft with the (already
      // revised) previous scene as continuity context.
      scene.drafts = [];
      scene.humanNote = null;
      delete scene.text;
    }
  } else if (scene) {
    throw new Error(`target ${n} is "new" but scene ${n} already exists`);
  }
  run.pendingNote = t.charge || null;
  run.cursor = { step: "brief", scene: n };
  run.status = "open";
  run.waitingFor = null;
  await saveRun(ROOT, run);

  let steps = 0;
  for (;;) {
    if (++steps > 24) throw new Error(`scene ${n}: ${steps} steps without banking — aborted`);
    let event;
    try {
      ({ event } = await advance(run, deps));
    } catch (error) {
      run.log.push({ at: new Date().toISOString(), event: "step-error", detail: { step: run.cursor.step, scene: run.cursor.scene, message: String(error?.message || error).slice(0, 300) } });
      await saveRun(ROOT, run);
      throw error;
    }
    log(describe(event));
    await saveRun(ROOT, run);
    if (event.event === "banked" && event.detail?.scene === n) break;
    if (run.status !== "open") throw new Error(`run went "${run.status}" at scene ${n}, step ${run.cursor.step} — resolve and re-run (finished targets are banked)`);
  }
  compact(run.conversation);
  await saveRun(ROOT, run);
}

// The last bank set the cursor; leave the run wherever the engine left it
// (done if the final target was the last scene of the grid).
if (run.cursor.scene > run.limits.scenes || (run.cursor.step === "done")) { run.status = "done"; run.cursor.step = "done"; }
else if (run.scenes.every((s) => s.text)) { run.status = "done"; run.cursor = { step: "done", scene: run.limits.scenes }; }
await saveRun(ROOT, run);

console.log("\n=== REVISION PASS ===");
console.log(`status: ${run.status}; ${map.targets.length} target(s) through the engine`);
for (const t of map.targets) {
  const s = run.scenes.find((x) => x.n === Number(t.n));
  const gates = s?.drafts?.[s.drafts.length - 1]?.gates;
  console.log(`scene ${t.n} (${t.kind}): ${s?.attempts} draft(s), ${s?.review?.verdict === "accept" ? "accepted by him" : "banked with open notes"}, longest shared run ${gates?.plagiarism?.longest ?? "?"}, metre ${gates?.metre?.skipped || `${gates?.metre?.inBand}/${gates?.metre?.of}`}`);
}
console.log(`\noutput: ${dir}`);
