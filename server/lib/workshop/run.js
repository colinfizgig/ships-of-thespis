// The workshop engine: a persisted run document and an advance() that performs
// exactly ONE step per call.
//
// Why one step per call: the CLI used to run the whole loop synchronously with
// its state in local variables, so a crash lost the run (a 400 from the chat
// route once threw away three minutes of drafting mid-scene) and a UI could
// only watch a log scroll past. With the state in a document and the loop
// advanced a step at a time, a run resumes where it stopped, a screen can
// stream each step as it happens, and a human can intervene between steps.
// The CLI and the screen are both thin clients of this file.
//
// The run document is the whole state. Nothing important lives in a local.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { newState, say, extract } from "./twin.js";
import { vetPitch } from "./vet.js";
import { getActScenes, getScenario, getSceneBrief } from "./brief.js";
import { draftScene } from "./scrivener.js";
import { reviewDraft } from "./notes.js";
import { checkPlagiarism } from "./gates/plagiarism.js";
import { checkAnachronism } from "./gates/anachronism.js";
import { checkMetre, metreNotes } from "./gates/metre.js";
import { checkContinuity } from "./gates/continuity.js";
import { extractPromises, auditScene, actBoundaryNote, unlandedOf } from "./ledger.js";
import { sceneLengthNote } from "./profile.js";

// A run drawn from a written source keeps the tale beside the run document
// (data/workshop/<twin>/<play>/source.txt, written by the driver at create).
// The scrivener gets a window of it per scene, positioned proportionally —
// tales are roughly linear — sized so a scene's matter is dense without
// drowning the direction. The dramaturg never hears the source read (his
// asks stay conversational); the pitch tells him a written copy exists.
const sourceCache = new Map();
async function loadSource(root, run) {
  if (!run.source?.file) return null;
  const key = `${run.twinId}/${run.playId}`;
  if (sourceCache.has(key)) return sourceCache.get(key);
  try {
    const text = await readFile(path.join(runDir(root, run.twinId, run.playId), run.source.file), "utf8");
    sourceCache.set(key, text);
    return text;
  } catch { return null; }
}
export function sourceWindow(text, n, total, windowChars = 6000) {
  if (!text) return null;
  if (text.length <= windowChars) return text;
  const start = Math.floor(((n - 1) / Math.max(total, 1)) * (text.length - windowChars));
  return text.slice(start, start + windowChars);
}

export const STEPS = ["vet", "scenario", "brief", "draft", "review", "bank", "done"];

/** Where a run may pause for a human, in "guided" mode. */
export const HOLDS = {
  scenario: "human:approve-scenario",
  brief: "human:approve-brief",
  review: "human:accept-scene",
};

const SAFE_ID = /^[a-z0-9-]{1,60}$/;
export const runDir = (root, twinId, playId) => {
  // Engine-level backstop for the corpus-isolation rule: a crafted id must
  // never let a run document be written outside data/workshop/.
  if (!SAFE_ID.test(String(twinId)) || !SAFE_ID.test(String(playId))) {
    throw new Error(`unsafe workshop id: ${twinId}/${playId}`);
  }
  return path.join(root, "data", "workshop", twinId, playId);
};
const runFile = (root, twinId, playId) => path.join(runDir(root, twinId, playId), "run.json");

export function createRun({ twinId, playId, pitch, scrivener = "claude-sonnet-5", mode = "autopilot", scenes = 1, maxGateDrafts = 4, maxNoteRounds = 2 }) {
  return {
    formatVersion: 1,
    twinId,
    playId,
    pitch,
    scrivener,
    mode, // "autopilot" runs through; "guided" pauses at the HOLDS for a human
    limits: { scenes, maxGateDrafts, maxNoteRounds },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: "open", // open | refused | blocked | done
    cursor: { step: "vet", scene: 1 },
    waitingFor: null,
    vet: null,
    scenario: null,
    establishedCast: [],
    scenes: [],
    conversation: newState(twinId, playId),
    log: [],
  };
}

export async function loadRun(root, twinId, playId) {
  try {
    return JSON.parse(await readFile(runFile(root, twinId, playId), "utf8"));
  } catch {
    return null; // missing, unparsable, or an unsafe id — all read as "no run"
  }
}

export async function saveRun(root, run) {
  const dir = runDir(root, run.twinId, run.playId);
  await mkdir(dir, { recursive: true });
  run.updatedAt = new Date().toISOString();
  await writeFile(runFile(root, run.twinId, run.playId), JSON.stringify(run, null, 2) + "\n", "utf8");
  return run;
}

const note = (run, event, detail) => {
  run.log.push({ at: new Date().toISOString(), event, detail });
  return { event, detail };
};


/** A draft must be a scene, not an empty string or a fragment. Every gate
 * looks for something WRONG in the text, so all four pass trivially when there
 * is no text at all: an empty draft once sailed through the gates, was read to
 * the twin, "accepted", and banked as a 323-byte file of provenance header. */
export function validateDraft(text) {
  const body = String(text || "").trim();
  if (body.length < 400) return { ok: false, why: `the scrivener returned ${body.length} characters — no scene at all` };
  const prefixes = (body.match(/(?:^|\n)[A-Z][A-Z .'\u2019]+\.(?:\s|$)/g) || []).length;
  if (prefixes < 2) return { ok: false, why: `only ${prefixes} speech prefix(es) — not a playable scene` };
  // A scene ends on a stop, a dash, a quote, or a stage direction — never on
  // a bare letter or a comma. A budget-starved reply once returned 767
  // characters cut mid-word; it had two prefixes and 400+ characters, passed
  // every gate vacuously, was read to the twin, accepted, and banked.
  if (/[A-Za-z,;:]$/.test(body)) return { ok: false, why: "the text ends mid-sentence — a truncated reply, not a scene" };
  return { ok: true };
}

const currentScene = (run) => run.scenes.find((s) => s.n === run.cursor.scene) || null;

/** The nth scene of a run, mapped onto the scenario's act/scene grid. */
export function plannedScene(scenario, n) {
  const flat = [];
  for (const act of scenario?.acts || []) {
    const scenes = act.scenes && act.scenes.length ? act.scenes : [{ scene: 1 }];
    for (const scene of scenes) flat.push({ act: act.act || flat.length + 1, scene: scene.scene ?? flat.length + 1, change: scene.change || null, where: scene.where || null, who: scene.who || null });
  }
  if (flat[n - 1]) return flat[n - 1];
  // The scenario named fewer scenes than the run asks for: carry on in the
  // last act it described rather than silently re-briefing the first.
  const lastAct = flat.length ? flat[flat.length - 1].act : 1;
  return { act: lastAct, scene: n, change: null, where: null, who: null };
}


/** Is this run paused for a human decision? */
export const isWaiting = (run) => Boolean(run.waitingFor);

/** Clear a hold and record what the human decided. */
export function resolveHold(run, decision = {}) {
  const held = run.waitingFor;
  run.waitingFor = null;
  if (!held) return run;
  if (held === HOLDS.review) {
    const scene = currentScene(run);
    if (scene) {
      if (decision.accept) {
        scene.review = { ...(scene.review || {}), verdict: "accept", byHuman: true, humanNote: decision.note || null };
        run.cursor.step = "bank";
      } else {
        scene.humanNote = decision.note || null;
        run.cursor.step = "draft";
      }
    }
  }
  if (held === HOLDS.scenario) {
    if (decision.scenario) run.scenario = { ...run.scenario, ...decision.scenario };
    else if (decision.accept === false) {
      // "Send it round again" was a silent no-op for this hold; now it re-asks
      // the twin for the scenario, carrying the patron's note into the ask.
      run.cursor.step = "scenario";
      run.pendingNote = decision.note || null;
    }
  }
  if (held === HOLDS.brief) {
    const scene = currentScene(run);
    if (decision.brief && scene) scene.brief = { ...scene.brief, ...decision.brief };
    else if (decision.accept === false) {
      run.cursor.step = "brief";
      run.pendingNote = decision.note || null;
    }
  }
  note(run, "human", { held, decision: Object.keys(decision) });
  return run;
}

function hold(run, which) {
  if (run.mode !== "guided") return false;
  run.waitingFor = which;
  return true;
}

/**
 * Perform exactly one step. Returns { run, event } where event describes what
 * just happened, so a caller can stream it. Never advances past a hold.
 */
export async function advance(run, deps) {
  const { root, gateOpts, providers, settings, parseWithRepair, scrivenerProvider, pitchVocabulary = [] } = deps;
  const twinDeps = { providers, settings, parseWithRepair };
  if (run.status !== "open") return { run, event: note(run, "noop", { status: run.status }) };
  if (isWaiting(run)) return { run, event: note(run, "waiting", { waitingFor: run.waitingFor }) };

  switch (run.cursor.step) {
    case "vet": {
      const vet = await vetPitch(run.conversation, run.pitch, twinDeps);
      run.vet = vet;
      if (vet.verdict === "already-written") {
        run.status = "refused";
        return { run, event: note(run, "refused", { hisPlay: vet.hisPlay, prose: vet.prose }) };
      }
      if (vet.verdict === "unclear") {
        run.status = "blocked";
        return { run, event: note(run, "blocked", { question: vet.question, prose: vet.prose }) };
      }
      run.cursor.step = "scenario";
      return { run, event: note(run, "vetted", { verdict: vet.verdict, source: vet.source }) };
    }

    case "scenario": {
      const guidance = run.pendingNote ? `Your patron adds: "${run.pendingNote}". ` : "";
      run.pendingNote = null;
      // The author's own numbers, in his own idiom, at the moment the shape
      // is set: the cast note (thin casts were the arc's most stubborn
      // out-of-band residual, and cast size is decided HERE, not at drafts).
      const shapeGuidance = [deps.profile?.idiom?.castNote, run.source ? deps.profile?.idiom?.sourceOffer : null].filter(Boolean).join(" ") || null;
      run.scenario = await getScenario(run.conversation, guidance + run.pitch, twinDeps, shapeGuidance);
      // Break every act into scenes with one small ask per act. The
      // whole-scenario extraction reliably returns one vague scene (or none)
      // per act; the per-act answer is richer every time, so it replaces the
      // sketch wholesale rather than only filling gaps.
      for (const act of run.scenario?.acts || []) {
        const filled = await getActScenes(run.conversation, { act: act.act, summary: act.summary || null }, twinDeps);
        if (filled.scenes.length) {
          act.scenes = filled.scenes.map((sc, i) => ({ scene: sc.scene ?? i + 1, where: sc.where || null, who: sc.who || null, change: sc.change || null }));
        }
        note(run, "act-scenes", { act: act.act, scenes: (act.scenes || []).length });
      }
      // A run must not outlive its grid: plannedScene invents past the end,
      // and a 25-scene request on a 16-scene play should stop at 16.
      const gridTotal = (run.scenario?.acts || []).reduce((n, a) => n + (a.scenes || []).length, 0);
      if (gridTotal > 0 && run.limits.scenes > gridTotal) {
        note(run, "scenes-clamped", { requested: run.limits.scenes, grid: gridTotal });
        run.limits.scenes = gridTotal;
      }
      // Arc advisory on the grid, at the cheapest possible moment (spec
      // Part K.1): score what is knowable before a line is drafted.
      const arcBand = deps.profile?.arc;
      if (arcBand && gridTotal > 0) {
        const perAct = (run.scenario?.acts || []).map((a) => (a.scenes || []).length);
        const flags = [];
        if (gridTotal < arcBand.scenes?.min || gridTotal > arcBand.scenes?.max) flags.push(`scenes ${gridTotal} vs band ${arcBand.scenes.min}–${arcBand.scenes.max}`);
        if (Math.max(...perAct) > arcBand.scenesPerAct?.max || Math.min(...perAct) < arcBand.scenesPerAct?.min) flags.push(`scenes-per-act ${Math.min(...perAct)}–${Math.max(...perAct)} vs band ${arcBand.scenesPerAct.min}–${arcBand.scenesPerAct.max}`);
        if (flags.length) note(run, "arc-advisory", { flags });
      }
      // The device ask: the historical man's self-borrowing was at the level
      // of DEVICES — the disguise, the play-within, the statue — never lines
      // (the plagiarism gate keeps that second half true of the workshop
      // too). Asked deliberately, his named tricks become ledger promises
      // below, so they must land on a stage. No example devices are offered
      // in the ask: the comedy run proved he reaches for his own unprompted,
      // and examples would only bias which.
      let deviceProse = "";
      try {
        deviceProse = await say(run.conversation, deps.profile?.idiom?.deviceAsk ||
          "One thing more before we break the acts. Out of your own store — the devices you have proved upon a house and know will work — which will serve this tale? Name each trick plainly, and the act where it earns its place.");
        run.scenario.devicesProse = deviceProse;
        note(run, "devices", { chars: deviceProse.length });
      } catch (error) {
        note(run, "devices-error", { message: String(error?.message || error).slice(0, 200) });
      }
      // The ending-guard (the dying-fall finding, 2026-09-10): three settings
      // measured his hand turning the final beat dark at every grain — even
      // against his own conception — and the trail-based house prices what
      // plays last. The conception's FINAL BEAT is recorded now and re-stated
      // when the last scene is briefed. Advisory, never blocking.
      try {
        const fb = await extract({
          prose: run.scenario?.prose || "",
          instruction: "A playwright has laid out the whole shape of a play. Record how the play ENDS as he conceives it — the final scene's business, image, or state upon the stage at the very last moment. Quote him faithfully.",
          shape: { finalBeat: "how the play ends, one to three sentences, in his own words" },
          ...twinDeps,
        });
        if (fb?.finalBeat) {
          run.scenario.finalBeat = String(fb.finalBeat).slice(0, 600);
          note(run, "final-beat", { finalBeat: run.scenario.finalBeat.slice(0, 200) });
        }
      } catch (error) {
        note(run, "final-beat-error", { message: String(error?.message || error).slice(0, 200) });
      }
      // The promise ledger, LIVE: extracted here so the act-boundary reminders
      // can fire while the tone is still wet. The Glass Full's clown died at
      // brief time — promised in the scenario, attached to no scene, never in
      // any brief — and by the retroactive reading the dramaturg (coherently)
      // struck it. His devices ride into the extraction as scenario promises.
      // A ledger failure must never block a run.
      try {
        run.ledger = { promises: await extractPromises({ pitch: run.pitch, vetProse: run.vet?.prose, scenarioProse: `${run.scenario?.prose || ""}\n\n${deviceProse}`, deps: twinDeps }) };
        note(run, "ledger", { promises: run.ledger.promises.length });
      } catch (error) {
        note(run, "ledger-error", { message: String(error?.message || error).slice(0, 200) });
      }
      run.cursor.step = "brief";
      const event = note(run, "scenario", {
        title: run.scenario.title,
        house: run.scenario.house,
        parts: (run.scenario.cast || []).length,
        acts: (run.scenario.acts || []).length,
      });
      hold(run, HOLDS.scenario);
      return { run, event };
    }

    case "brief": {
      const n = run.cursor.scene;
      // Walk the scenario's whole act/scene grid: the nth scene of the run is
      // the nth planned scene across all acts, so a run longer than act one
      // does not keep re-briefing act one.
      const planned = plannedScene(run.scenario, n);
      // At an act boundary, remind him of promises not yet on any stage —
      // this is the ledger's whole point as a LIVE instrument.
      const previousScene = run.scenes.find((s) => s.n === n - 1);
      const newAct = n === 1 || (previousScene && planned.act !== previousScene.act);
      const ledgerNote = newAct && planned.act > 1 ? actBoundaryNote(run.ledger, planned.act) : null;
      if (ledgerNote) note(run, "ledger-reminder", { act: planned.act, unlanded: unlandedOf(run.ledger).map((p) => p.id) });
      // The scene-length band, in his idiom, once per act (per-scene would be
      // fifteen repetitions in one conversation): scene THINNESS is set at
      // brief time — the tragedy and comedy both sat at a third of canon
      // length, untouched by any number of reading passes.
      const bandNote = newAct && deps.profile ? sceneLengthNote(deps.profile) : null;
      // The ending-guard's second half: at the LAST scene's brief, his own
      // conceived ending is put back in his hand — what plays last is what
      // the house carries home.
      const endingNote = n === run.limits.scenes && run.scenario?.finalBeat
        ? `and mark: this is the LAST scene of the play, and what plays last is what the house carries home. When you laid the play out you ended it thus: ${run.scenario.finalBeat} Let this scene's final business be that very ending`
        : null;
      const scenarioNote = [run.pendingNote ? `your patron asks: ${run.pendingNote}` : null, ledgerNote, bandNote, endingNote, planned.change].filter(Boolean).join(" — ") || null;
      run.pendingNote = null;
      const brief = await getSceneBrief(run.conversation, { act: planned.act, scene: planned.scene, scenarioNote }, twinDeps);
      let scene = currentScene(run);
      if (!scene) {
        scene = { n, act: planned.act, scene: planned.scene, status: "drafting", attempts: 0, gateAttempts: 0, noteRounds: 0, drafts: [], review: null };
        run.scenes.push(scene);
      }
      scene.brief = brief;
      run.cursor.step = "draft";
      const event = note(run, "brief", { scene: n, where: brief.where, onStage: brief.onStage, verseOrProse: brief.verseOrProse, lengthLines: brief.lengthLines });
      hold(run, HOLDS.brief);
      return { run, event };
    }

    case "draft": {
      const scene = currentScene(run);
      const previous = run.scenes.filter((s) => s.n < scene.n && s.text).map((s) => s.text);
      const lastDraft = scene.drafts[scene.drafts.length - 1] || null;
      const notesForScrivener = [scene.gateNotes, scene.humanNote, scene.review && scene.review.verdict === "mend" ? (scene.review.notes || []).join("\n") : null]
        .filter(Boolean).join("\n") || null;
      const sourceText = await loadSource(root, run);
      const ask = () => draftScene({
        brief: scene.brief,
        scenario: run.scenario || {},
        previousScenes: previous,
        notes: notesForScrivener,
        previousDraft: lastDraft?.text || null,
        establishedCast: run.establishedCast,
        sourceExcerpt: sourceWindow(sourceText, scene.n, run.limits.scenes),
        providers,
        provider: scrivenerProvider,
      });
      // Empty returns and thrown stream errors are both usually transient (a
      // model that spends its budget thinking; an API 500 mid-stream that once
      // killed a full-play run at scene 8). One retry before anything counts.
      const askOnce = async () => {
        try {
          return (await ask()).trim();
        } catch (error) {
          note(run, "draft-error", { scene: scene.n, message: String(error?.message || error).slice(0, 200) });
          return "";
        }
      };
      let text = await askOnce();
      if (!validateDraft(text).ok) {
        note(run, "draft-retry", { scene: scene.n, attempt: scene.attempts + 1, chars: text.length });
        text = await askOnce();
      }
      scene.attempts += 1;
      scene.humanNote = null;

      // Guard BEFORE the gates: a degenerate draft must never reach them.
      const valid = validateDraft(text);
      if (!valid.ok) {
        scene.gateAttempts += 1;
        scene.gateNotes = `Your last reply was not a scene: ${valid.why}. Set the whole scene down again in full, from the first stage direction to the last speech.`;
        const failEvent = note(run, "draft-invalid", { scene: scene.n, attempt: scene.attempts, why: valid.why });
        if (scene.gateAttempts >= run.limits.maxGateDrafts) {
          run.status = "blocked";
          scene.status = "failed";
        }
        return { run, event: failEvent };
      }

      const cast = [...run.establishedCast, ...((run.scenario?.cast || []).map((c) => c.name).filter(Boolean))];
      // The dramaturg speaks as a man of 1613; every word of HIS brief is
      // period vocabulary by definition ("workshop" was flagged while being
      // the twin's own word for the setting).
      const briefWords = [scene.brief.prose, scene.brief.where, scene.brief.change, scene.brief.partAsks, scene.brief.audienceKnows]
        .flatMap((t) => String(t || "").toLowerCase().match(/[a-z']{3,}/g) || []);
      // The tale's PROPER NAMES are the play's domain too: the first
      // source-fed shakedown had the anachronism gate flagging Serafino and
      // Lucia and the continuity gate rejecting source-named speakers five
      // drafts running — the pen obediently renaming people to appease the
      // gates. Names only (capitalised tokens), never the source's common
      // vocabulary — a source may be modern prose, and whole-vocabulary
      // allowlisting would swallow real anachronisms.
      const sourceNames = sourceText ? [...new Set(sourceText.match(/\b[A-Z][a-z]{2,}\b/g) || [])] : [];
      const properNouns = [...cast, ...(scene.brief.onStage || []), ...((run.scenario?.cast || []).map((c) => c.part || "")), ...pitchVocabulary, ...briefWords, ...sourceNames];
      const gates = {
        plagiarism: await checkPlagiarism(text, gateOpts),
        anachronism: await checkAnachronism(text, { ...gateOpts, properNouns }),
        metre: await checkMetre(text, { ...gateOpts, verseOrProse: scene.brief.verseOrProse }),
        continuity: checkContinuity(text, { cast: run.establishedCast, onStage: [...(scene.brief.onStage || []), ...sourceNames] }),
      };
      scene.drafts.push({ at: new Date().toISOString(), model: run.scrivener, text, gates });
      if (gates.continuity.pass || gates.continuity.establishing) {
        run.establishedCast = [...new Set([...run.establishedCast, ...gates.continuity.speakers])];
      }

      const failures = [];
      if (!gates.plagiarism.pass) failures.push(`These runs of words are lifted from existing plays and must be rewritten entirely: ${gates.plagiarism.hits.slice(0, 8).map((h) => `"${h.ngram}"`).join("; ")}`);
      if (!gates.anachronism.pass) failures.push(`These words did not exist in 1613 and must be replaced: ${gates.anachronism.flagged.slice(0, 20).join(", ")}`);
      if (!gates.continuity.pass) failures.push(`Characters not in the direction: ${gates.continuity.unknownSpeakers.join(", ") || "none"}. Named but absent: ${gates.continuity.silent.join(", ") || "none"}.`);
      // Metre is REPORTED, not a hard gate (its own header says so, and the
      // driver treating it as hard made scene 11 oscillate between the metre
      // and anachronism gates until the budget burned): one dedicated redraft,
      // after that it only rides along with other failures.
      if (!gates.metre.pass) {
        const notes = metreNotes(gates.metre.distance);
        scene.metreAttempts = (scene.metreAttempts || 0) + 1;
        if (notes.length && (failures.length || scene.metreAttempts <= 1)) {
          failures.push(["The verse does not yet move like a play of 1613. Mend these, and change nothing else about the sense:"].concat(notes.map((n) => "- " + n)).join("\n"));
        }
      }

      const event = note(run, "draft", {
        scene: scene.n,
        attempt: scene.attempts,
        gates: {
          plagiarism: gates.plagiarism.pass, longestSharedRun: gates.plagiarism.longest,
          anachronism: gates.anachronism.pass, flagged: gates.anachronism.flagged.slice(0, 8),
          metre: gates.metre.skipped || `${gates.metre.inBand}/${gates.metre.of}`,
          continuity: gates.continuity.pass,
        },
        failures: failures.length,
      });

      if (failures.length && scene.gateAttempts < run.limits.maxGateDrafts) {
        scene.gateAttempts += 1;
        scene.gateNotes = failures.join("\n");
        return { run, event };
      }
      scene.gateNotes = null;
      scene.openGateFailures = failures.length ? failures : null;
      scene.text = text;
      run.cursor.step = "review";
      return { run, event };
    }

    case "review": {
      const scene = currentScene(run);
      const review = await reviewDraft(run.conversation, { draft: scene.text, brief: scene.brief }, twinDeps);
      scene.review = review;
      const event = note(run, "review", { scene: scene.n, verdict: review.verdict, notes: review.notes.length, praise: review.praise });
      if (review.verdict === "accept") {
        run.cursor.step = "bank";
        return { run, event };
      }
      scene.noteRounds += 1;
      if (scene.noteRounds > run.limits.maxNoteRounds) {
        run.cursor.step = "bank";
        return { run, event };
      }
      run.cursor.step = "draft";
      if (hold(run, HOLDS.review)) run.cursor.step = "review";
      return { run, event };
    }

    case "bank": {
      const scene = currentScene(run);
      scene.status = "banked";
      const nn = String(scene.n).padStart(2, "0");
      const dir = runDir(root, run.twinId, run.playId);
      await mkdir(path.join(dir, "scenes"), { recursive: true });
      await mkdir(path.join(dir, "gates"), { recursive: true });
      await mkdir(path.join(dir, "notes"), { recursive: true });
      const provenance = `<!-- GENERATED TEXT — NOT SHAKESPEARE'S WORDS.\nWritten by ${run.scrivener} to the direction of a machine performance of the\n"${run.twinId}" twin. No line of it is by William Shakespeare, and none of it\nmay enter the twin's corpus, register, witness pile, or dossier. See\ndocs/experiments/shakespeare-workshop-mode.md. -->\n\n`;
      const last = scene.drafts[scene.drafts.length - 1];
      await writeFile(path.join(dir, "scenes", `${nn}.md`), provenance + scene.text + "\n", "utf8");
      await writeFile(path.join(dir, "gates", `${nn}.json`), JSON.stringify(last?.gates || {}, null, 2) + "\n", "utf8");
      await writeFile(path.join(dir, "notes", `${nn}.json`), JSON.stringify({ brief: scene.brief, review: scene.review, attempts: scene.attempts, openGateFailures: scene.openGateFailures || null }, null, 2) + "\n", "utf8");

      // Keep the ledger current: audit the banked text against the promises
      // still unlanded, so the next act-boundary reminder names only what is
      // truly not yet on a stage. Advisory bookkeeping — never blocks.
      if (run.ledger) {
        try {
          const staged = await auditScene({ promises: unlandedOf(run.ledger), text: scene.text, label: `${scene.act}.${scene.scene}`, deps: twinDeps });
          if (staged.length) note(run, "ledger-landed", { scene: `${scene.act}.${scene.scene}`, staged });
        } catch (error) {
          note(run, "ledger-error", { message: String(error?.message || error).slice(0, 200) });
        }
      }

      const event = note(run, "banked", { scene: scene.n, attempts: scene.attempts, accepted: scene.review?.verdict === "accept" });
      if (scene.n >= run.limits.scenes) {
        run.cursor.step = "done";
        run.status = "done";
      } else {
        run.cursor.scene = scene.n + 1;
        run.cursor.step = "brief";
      }
      return { run, event };
    }

    default:
      run.status = "done";
      return { run, event: note(run, "done", { scenes: run.scenes.length }) };
  }
}

/** Advance until the run finishes, blocks, or pauses for a human. */
export async function advanceUntilPaused(run, deps, onEvent) {
  while (run.status === "open" && !isWaiting(run) && run.cursor.step !== "done") {
    try {
      const { event } = await advance(run, deps);
      if (onEvent) await onEvent(event, run);
    } catch (error) {
      // One step's failure must never crash the driver with the run's own
      // record of it unsaved. The run stays "open" at the same cursor; a
      // resume retries exactly this step.
      const event = note(run, "step-error", { step: run.cursor.step, scene: run.cursor.scene, message: String(error?.message || error).slice(0, 300) });
      if (onEvent) await onEvent(event, run);
      await saveRun(deps.root, run);
      return run;
    }
    await saveRun(deps.root, run);
  }
  return run;
}
