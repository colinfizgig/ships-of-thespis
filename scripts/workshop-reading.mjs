// W5c: the reading — one whole-play ratchet pass over a finished workshop run.
//
// The instruments name what drifted (they never author): the promise ledger's
// unlanded promises, the arc band's out-of-band numbers, and a per-act judge
// critique on the W4 tells. The findings are read to the DRAMATURG — in the
// SAME conversation the play was directed in, so he is the man who remembers
// directing it (a fresh session denied the play was his, by his own
// own-work-recognition rule, and he was right to). He answers each finding in
// his own prose: where the mending lands and how, or a striking, on the
// record. The SCRIVENER rewrites only the scenes his briefs name, each rewrite
// passing the four gates and his review before it is banked.
//
// Versions live side by side: play-v1.md is snapshotted before the first pass
// ever mutates a scene, and the pass ends by assembling play.md anew and
// copying it to play-v<N>.md.
//
// The pass CHECKPOINTS: his decisions are written to reading-state-<N>.json
// after phase 2, and the run document is saved after every rewritten scene, so
// a kill costs one scene and a rerun resumes the rewrites without re-asking
// him anything.
//
// Stop rule (spec Part K): a pass must improve a measured axis without
// regressing pairwise plausibility; a flat pass ends the ratchet. This script
// runs ONE pass; W5d measures it.
//
//   node scripts/workshop-reading.mjs --twin shakespeare --play the-glass-full
//     [--judge local|sonnet] [--max-rewrites 8] [--dry]
import { copyFile, readFile, writeFile, access, mkdir, unlink } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const providers = await import(new URL("../server/lib/providers.js", import.meta.url));
const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { say, extract } = await import(new URL("../server/lib/workshop/twin.js", import.meta.url));
const { draftScene } = await import(new URL("../server/lib/workshop/scrivener.js", import.meta.url));
const { reviewDraft } = await import(new URL("../server/lib/workshop/notes.js", import.meta.url));
const { loadRun, saveRun, runDir, validateDraft } = await import(new URL("../server/lib/workshop/run.js", import.meta.url));
const { measureRun, scoreAgainstBand } = await import(new URL("../server/lib/workshop/arc.js", import.meta.url));
const { checkPlagiarism } = await import(new URL("../server/lib/workshop/gates/plagiarism.js", import.meta.url));
const { checkAnachronism } = await import(new URL("../server/lib/workshop/gates/anachronism.js", import.meta.url));
const { checkMetre, metreNotes } = await import(new URL("../server/lib/workshop/gates/metre.js", import.meta.url));
const { checkContinuity } = await import(new URL("../server/lib/workshop/gates/continuity.js", import.meta.url));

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
if (!playId) throw new Error("--play <id> is required");
const dry = args.dry === true;
const maxRewrites = Number(args["max-rewrites"]) || 8;

const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

const settings = await getSettings();
const twinDeps = { providers, settings, parseWithRepair };
const run = await loadRun(ROOT, twinId, playId);
if (!run) throw new Error(`no run at data/workshop/${twinId}/${playId}`);
const dir = runDir(ROOT, twinId, playId);
const ledger = JSON.parse(await readFile(path.join(dir, "ledger.json"), "utf8").catch(() => {
  throw new Error("no ledger.json — run scripts/workshop-ledger.mjs first");
}));
// --house <file>: a W6 rehearsal report replaces the scholarly act critique
// as the findings source — the house's behaviour is the one instrument the
// dramaturg natively reads (spec Part L.3: the reading with the critique
// seat recast).
// Comma-separated files pool multiple showings (one showing is not a
// measurement). --house-prior <files> gives an EARLIER setting's showings so
// a v2 charge can name what the house loved there and has since lost.
const loadReport = async (f) => JSON.parse(await readFile(path.isAbsolute(f) ? f : path.join(dir, f), "utf8"));
const parseFiles = (v) => (v ? String(v).split(",").map((s) => s.trim()).filter(Boolean) : []);
const houseReports = [];
for (const f of parseFiles(args.house)) houseReports.push(await loadReport(f));
const houseReport = houseReports[0] || null;
// The trail-based charge reads any memory-bearing instrument (v2 onward —
// they share the verdict/actWords/repeats fields); only true v1 reports
// fall back to the per-scene-columns charge.
const houseV2 = houseReports.length > 0 && houseReports.every((r) => /^house-v[2-9]\d*$/.test(String(r.instrument || "")));
const priorReports = [];
for (const f of parseFiles(args["house-prior"])) priorReports.push(await loadReport(f));
// --patron <file-or-text>: the paying patron's own notes, in his own words,
// put to the dramaturg alongside the instruments' findings (the patron seat
// the reading never had). --insist: a struck promise is put back ONCE with
// the patron's word standing — the commission is a contract, and in 1613 the
// man with the purse could insist; the dramaturg's answer to the constraint
// (a mending, or a counter-offer, or the strike upheld) is final either way.
const patronNotes = args.patron
  ? await readFile(path.resolve(ROOT, String(args.patron)), "utf8").then((t) => t.trim()).catch(() => String(args.patron))
  : null;
const insist = args.insist === true;
const bands = JSON.parse(await readFile(path.join(ROOT, "resources", "arc-bands.json"), "utf8"));

const judge = args.judge === "sonnet"
  ? { kind: "anthropic", model: "claude-sonnet-5", apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 200000 }
  : await providers.resolveActive(settings, "voice");
const scrivenerProvider = { kind: "anthropic", model: run.scrivener, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 200000, supportsJsonMode: false };
if (!dry && !scrivenerProvider.apiKey) throw new Error("ANTHROPIC_API_KEY is not set and the scrivener seat needs it (use --dry for findings and briefs only)");

// Warm the local model (Ollama evicts the weights; the reload outlives the
// first request).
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

const passN = (run.passes || []).length + 2; // v1 is the original assembly
const statePath = path.join(dir, `reading-state-${passN}.json`);
let saved = null;
if (!dry) { try { saved = JSON.parse(await readFile(statePath, "utf8")); } catch { /* no checkpoint */ } }

// The dramaturg's conversation — the one the play was directed in.
const state = run.conversation;
const pct = (n) => `${Math.round(n * 100)} in the hundred`;

let arcBefore, arcObservations, unlandedIds, critique, decisions, briefEntries, done, houseAsks, jigDirection;

if (saved) {
  ({ arcBefore, arcObservations, unlandedIds, critique, decisions, briefEntries, done, jigDirection } = saved);
  log(`resuming pass ${passN}: ${briefEntries.length} briefed scene(s), ${done.length} already rewritten`);
} else {
  // ---------- phase 1: findings ----------
  log("phase 1: instruments");
  arcBefore = measureRun(run);
  const outRows = scoreAgainstBand(arcBefore, bands.band).filter((r) => !r.inBand);
  arcObservations = [];
  if (outRows.some((r) => r.key === "medianSceneLines")) {
    arcObservations.push(`The scenes run brief: the middle scene of this play is ${arcBefore.medianSceneLines} spoken lines, where a play of this house's late manner runs ${bands.band.medianSceneLines.min} to ${bands.band.medianSceneLines.max}.`);
  }
  if (outRows.some((r) => r.key === "totalCast")) {
    arcObservations.push(`There are but ${arcBefore.totalCast} speaking parts in the whole play. A play of the late manner carries ${bands.band.totalCast.min} at the least — small people about the great ones: servants, neighbours, officers, boatmen, citizens, a musician.`);
  }
  if (outRows.some((r) => r.key === "actProseSpread" || r.key === "proseShare")) {
    arcObservations.push(`The prose and the verse keep to separate acts: between the most-prose act and the least the difference is ${pct(arcBefore.actProseSpread)}, where the late manner threads both through every act and the difference stays under ${pct(bands.band.actProseSpread.max)}.`);
  }
  if (!arcBefore.songScenes) {
    arcObservations.push("There is no song anywhere in it, and no low turn inside a grave scene.");
  }
  for (const o of arcObservations) log(`  arc: ${o}`);

  const unlanded = ledger.promises.filter((p) => !p.landedIn.length && !p.struck);
  const struckToReopen = insist ? ledger.promises.filter((p) => p.struck && !p.landedIn.length) : [];
  unlandedIds = [...unlanded, ...struckToReopen].map((p) => p.id);
  for (const p of unlanded) log(`  ledger: UNLANDED ${p.id} — ${p.text}`);
  for (const p of struckToReopen) log(`  ledger: STRUCK, patron insists — ${p.id} — ${p.text}`);

  critique = [];
  houseAsks = [];
  if (houseReport && houseV2) {
    // Instrument v2: the per-scene reaction columns SATURATE (asked scene by
    // scene, every persona finds something for every column), so the charge
    // is built from what v2 actually measures — the yard verdicts, each
    // persona's between-acts trail, and the lines the yard carries out —
    // and, when --house-prior gives an earlier setting, from who clapped
    // THERE and sits on their hands NOW.
    log(`phase 1b: the house report, instrument v2 (${houseReports.length} showing(s)${priorReports.length ? `, against ${priorReports.length} of the first setting` : ""})`);
    const mergeV2 = (reports) => {
      const personas = reports[0].panel;
      const verdicts = personas.map((p) => {
        const vs = reports.map((r) => (r.verdicts || []).find((v) => v.persona === p)).filter(Boolean);
        return { persona: p, claps: vs.filter((v) => v.applause).length, of: vs.length, quotes: vs.map((v) => String(v.yardVerdict || "")).filter(Boolean) };
      });
      const counts = new Map();
      for (const r of reports) for (const s of r.scenes || []) for (const q of s.repeats || []) {
        const k = String(q).slice(0, 90);
        counts.set(k, (counts.get(k) || 0) + 1);
      }
      const repeats = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([line]) => line);
      return { verdicts, repeats, actWords: reports[0].actWords || {} };
    };
    const cur = mergeV2(houseReports);
    const prior = priorReports.length ? mergeV2(priorReports) : null;
    const name = (p) => `the ${p.replace(/-/g, " ")}`;
    const hers = (p) => p === "citizens-wife";
    const hands = (p) => (hers(p) ? "sat on her hands" : "sat on his hands");
    const said = (v) => (v.quotes[0] ? ` and said: "${v.quotes[0].slice(0, 140)}"` : "");
    const cold = cur.verdicts.filter((v) => !v.claps);
    const warm = cur.verdicts.filter((v) => v.claps);
    const parts = [];
    if (prior) {
      const lost = prior.verdicts.filter((pv) => pv.claps && cold.some((cv) => cv.persona === pv.persona));
      parts.push(`We have played BOTH settings of the play to the same small house, master — the play as it first stood, and the play as it stands since the great re-laying.`);
      if (lost.length) parts.push(`At the first setting, ${lost.map((v) => `${name(v.persona)} clapped${said(v)}`).join("; ")}.`);
      parts.push(`Of the new setting, ${warm.length ? `only ${warm.map((v) => name(v.persona)).join(" and ")} clapped` : "no man clapped"}; ${cold.slice(0, 3).map((v) => `${name(v.persona)} ${hands(v.persona)}${said(v)}`).join("; ")}.`);
    } else {
      parts.push(`We played the play to a small house got in for the purpose, master, and watched them to the end.`);
      parts.push(`${warm.length ? `Only ${warm.map((v) => name(v.persona)).join(" and ")} clapped` : "No man clapped"}; ${cold.slice(0, 3).map((v) => `${name(v.persona)} ${hands(v.persona)}${said(v)}`).join("; ")}.`);
    }
    if (cur.repeats.length) parts.push(`Yet the yard still carries lines of it out of the house: "${cur.repeats[0]}"${cur.repeats[1] ? `; and "${cur.repeats[1]}"` : ""}.`);
    parts.push(`The play is grown greater in its build${prior ? " since the re-laying" : ""}, and the house is grown colder at it. For each scene you would mend to warm it — keeping all the new build that stands — name it by act and scene and the very trick: a part for whom, a song of what burden, what business, a quibble upon which word.`);
    houseAsks.push({ about: "house:tone", message: parts.join(" ") });
    // One playgoer's between-acts trail — where the heaviness settles in.
    const ORD = ["first", "second", "third", "fourth", "fifth"];
    const lostOne = prior ? prior.verdicts.find((pv) => pv.claps && cold.some((cv) => cv.persona === pv.persona) && (cur.actWords[pv.persona] || []).length) : null;
    const trailPersona = lostOne?.persona || cold.find((v) => (cur.actWords[v.persona] || []).length)?.persona;
    if (trailPersona) {
      const trail = cur.actWords[trailPersona].map((w) => `after the ${ORD[Number(w.act) - 1] || w.act} act: "${String(w.word).slice(0, 120)}"`).join("; ");
      houseAsks.push({ about: `house:trail:${trailPersona}`, message: `I stood by ${name(trailPersona)} through the acts, master, and wrote down what ${hers(trailPersona) ? "she" : "he"} said between them: ${trail}. Mark where the heaviness settles in and does not lift. Name the scenes that shall lift it, by act and scene, and the trick of each.` });
    }
    critique = houseAsks.map((a) => ({ scene: "(whole)", note: a.message.slice(0, 220) }));
  } else if (houseReport) {
    // The rehearsal's findings, in the house's own behavioural terms: the
    // scenes where nobody laughed and minds wandered, the hisses, and what
    // DID land (he directs better knowing both).
    log(`phase 1b: the house report (${houseReport.house}, ${houseReport.version})`);
    const worst = [...houseReport.scenes]
      .filter((s) => s.restless >= 2 || (s.laughter === 0 && s.restless >= 1))
      .sort((a, b) => (b.restless - b.laughter) - (a.restless - a.laughter)).slice(0, 4);
    for (const s of worst) {
      const detail = s.restlessAt[0] ? ` — one said: "${String(s.restlessAt[0]).slice(0, 120)}"` : "";
      critique.push({ scene: s.scene, note: `the house grew restless and no man laughed${detail}` });
    }
    for (const s of houseReport.scenes.filter((x) => x.hisses.length).slice(0, 2)) {
      critique.push({ scene: s.scene, note: `the house hissed: "${String(s.hisses[0]).slice(0, 120)}"` });
    }
    const landed = houseReport.scenes.filter((s) => s.laughter >= 2 || s.repeats.length);
    if (landed.length) {
      arcObservations.push(`Not all is against us: the house laughed in ${landed.map((s) => s.scene).join(", ")}${landed[0].repeats[0] ? `, and a line is already carried into the yard: "${String(landed[0].repeats[0]).slice(0, 90)}"` : ""}.`);
    }
    const yard = houseReport.verdicts.map((v) => `the ${v.persona.replace(/-/g, " ")} ${v.applause ? "clapped" : "sat on his hands"}${v.yardVerdict ? ` — "${String(v.yardVerdict).slice(0, 100)}"` : ""}`).join("; ");
    arcObservations.push(`At the end the applause stood ${houseReport.totals.applause}: ${yard}.`);
  } else {
    // Per-act critique on the W4 tells (the pre-W6 seat). The rubric
    // describes what the late manner DOES; the judge names at most three
    // moments per act and never quotes any existing play.
    log(`phase 1b: act critique (judge: ${judge.model || judge.kind})`);
    const CRITIQUE_SYSTEM = `You are reading one act of a new play written in the manner of the London stage of 1613, marking where the craft falls short of that manner. The late manner: registers mix inside a single scene (a song, a bawdy or low turn, a clown's business inside grave matter); stage directions are functional (entrances, exits, actions — never a novelist's atmosphere); prose wit builds periodically and lands on a pun; small parts populate the world around the principals. Name AT MOST THREE moments in this act where the writing departs from that manner, each tied to a scene. Never quote or echo any line of any existing play. Return JSON only: { "observations": [{ "scene": "<act>.<scene>", "note": "one plain sentence on what the manner would have there" }] }`;
    const acts = [...new Set(run.scenes.filter((s) => s.text).map((s) => s.act))].sort((a, b) => a - b);
    for (const act of acts) {
      const actText = run.scenes.filter((s) => s.act === act && s.text)
        .map((s) => `=== ACT ${s.act}, SCENE ${s.scene} ===\n${s.text.slice(0, 4000)}`).join("\n\n");
      const raw = await providers.chatCompletion({ provider: judge, system: CRITIQUE_SYSTEM, messages: [{ role: "user", content: actText.slice(0, 12000) }], maxTokens: 3000, stream: true, onDelta: () => {} });
      const { parsed } = await parseWithRepair({ raw, provider: judge });
      for (const o of parsed?.observations || []) {
        if (o?.scene && o?.note) critique.push({ scene: String(o.scene), note: String(o.note) });
      }
    }
  }
  for (const c of critique) log(`  ${houseReport ? "house" : "critique"} ${c.scene}: ${c.note}`);

  // ---------- phase 2: the dramaturg answers, in his own conversation ----------
  log("phase 2: reading the findings to the dramaturg (resuming his conversation)");
  // A long-directed play fills the session (route cap 200; reviews add ~4
  // messages each). Keep the opening exchanges that carry the play's
  // identity (vetting, scenario) and fold the sittings between into one
  // pair — the same compaction philosophy as the read-alouds, applied to
  // history. His decisions all live in the run document regardless.
  if (!dry && (state.messages || []).length > 140) {
    const keep = 8;
    const removed = state.messages.length - keep;
    state.messages.splice(keep, removed,
      { role: "user", text: "(Across many sittings since, you directed every scene of the play to its fair copy, gave your notes on each, heard the whole read through more than once, and gave directions on the mendings; all were taken down in the book and done.)" },
      { role: "assistant", text: "(He directed the play through; the book holds all of it.)", speaker: state.twinId });
    log(`  compacted his history: ${removed} messages folded, now ${state.messages.length}`);
  }
  const phase2Start = state.messages.length;
  const sceneIndex = run.scenes.filter((s) => s.text)
    .map((s) => `${s.act}.${s.scene} — ${(s.brief?.change || s.brief?.where || "").slice(0, 60)}`)
    .join("; ");
  await say(state,
    `Master, the company has now read the whole of your play through entire, every scene in order. It is a whole play, and much of it plays well. But a reading of the whole finds faults no single scene showed, and before the book goes fair we would have your direction on each. I shall put them to you one at a time; when you direct a mending, name the scene that shall carry it by act and scene.`);

  const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };
  const sceneRef = (text) => {
    const s = String(text || "").toLowerCase();
    let act = null, scene = null;
    const dotted = s.match(/\b(\d)\s*\.\s*(\d{1,2})\b/);
    const worded = s.match(/act\s+(\d+|[ivx]+)\s*,?\s*scene\s+(\d+|[ivx]+)/);
    if (worded) { act = Number(worded[1]) || ROMAN[worded[1]] || null; scene = Number(worded[2]) || ROMAN[worded[2]] || null; }
    else if (dotted) { act = Number(dotted[1]); scene = Number(dotted[2]); }
    if (!act || !scene) return null;
    const found = run.scenes.find((x) => x.act === act && x.scene === scene && x.text);
    return found ? found.n : null;
  };
  // Every extraction sees the play's own scene index, so "where the Duke first
  // beholds the glass" maps to a number even when he never says one.
  const MAP_HELP = `The play's scenes are: ${sceneIndex}. When the playwright names a place in the play descriptively, map it to the matching scene and write it as digits, e.g. "4.1".`;

  decisions = [];
  const briefsByScene = new Map(); // n -> [his instructions]
  const addBrief = (n, instruction, about) => {
    if (!briefsByScene.has(n)) briefsByScene.set(n, []);
    briefsByScene.get(n).push(instruction);
    decisions.push({ about, decision: "mend", scene: n, instruction });
  };

  // 2a. the unlanded promises, one at a time, his call on the record.
  const PROMISE_SHAPE = {
    decision: "mend | strike",
    scene: "the scene to carry the mending, as digits like '4.1', or null",
    instruction: "his direction for the mending, one to three sentences, in his own words",
    why: "if he strikes the promise, his reason; else null",
  };
  const askPromise = async (message) => {
    const prose = await say(state, message);
    const parsed = (await extract({
      prose,
      instruction: `A playwright was told a promised element of his play never appears on stage. Did he direct a mending (which scene, what happens), or strike the element from the play? Quote his instruction faithfully. ${MAP_HELP}`,
      shape: PROMISE_SHAPE, ...twinDeps,
    })) || {};
    const struck = /strike/i.test(String(parsed.decision || "")) && !/mend/i.test(String(parsed.decision || ""));
    return { prose, parsed, struck };
  };
  const insistMessage = (p) => `Master, I hear you — and yet the patron holds this is the very thing he paid for: ${p.text} The purse is his, and the commission is a contract. Find the way it can live upon your stage in your own manner — name the scene and how it plays — or name plainly what you will give him in its place.`;
  const settle = (p, answer, wasInsisted) => {
    if (!answer.struck) {
      const n = sceneRef(answer.parsed.scene) ?? sceneRef(answer.parsed.instruction);
      if (n) {
        if (p.struck) { p.struck = null; p.reopened = { at: new Date().toISOString(), by: "patron-insistence" }; }
        addBrief(n, answer.parsed.instruction || answer.prose.slice(0, 600), p.id);
        log(`  ${p.id}: mend in scene ${n}${wasInsisted ? " (under the patron's insistence)" : ""} — ${String(answer.parsed.instruction || "").slice(0, 120)}`);
      } else {
        decisions.push({ about: p.id, decision: "unplaced", prose: answer.prose });
        log(`  ${p.id}: he answered but named no scene the play has; recorded, not actioned`);
      }
      return;
    }
    const decision = wasInsisted ? "strike-upheld" : "strike";
    decisions.push({ about: p.id, decision, why: answer.parsed.why || null, prose: answer.prose });
    p.struck = { at: new Date().toISOString(), why: answer.parsed.why || null, upheldAgainstInsistence: wasInsisted || undefined };
    log(`  ${p.id}: ${decision.toUpperCase()} — ${String(answer.parsed.why || "").slice(0, 120)}`);
  };
  for (const p of unlanded) {
    const first = await askPromise(
      `When the story was first brought to you, this was promised${p.source === "scenario" ? " — and in your own laying-out of the play when we began, not only the patron's tale" : " by the patron's tale"}: ${p.text} We have read every scene, and it is nowhere played upon the stage — at most it is spoken of. Say which of the scenes already set down shall carry it, by act and scene, and how you would have it played; or, if the play is better without it, strike it plainly and say why.`);
    if (first.struck && insist) {
      log(`  ${p.id}: struck — the patron insists; asking once more`);
      settle(p, await askPromise(insistMessage(p)), true);
    } else {
      settle(p, first, false);
    }
  }
  // Promises struck in an EARLIER pass, reopened under the patron's word:
  // one ask, with the insistence framing from the start, and his answer is
  // final either way.
  for (const p of struckToReopen) {
    const framed = `When this was put to you at the last reading you struck it, and your reasons were heard: ${p.text} But the patron has read the play and holds firm — it is the very thing he paid for, and the purse is his. Find the way it can live upon your stage in your own manner — name the scene and how it plays — or name plainly what you will give him in its place.`;
    settle(p, await askPromise(framed), true);
  }

  // 2b. the arc findings, one grouped ask.
  const MENDS_SHAPE = { mends: [{ scene: "as digits like '2.3'", instruction: "what he would have changed there, in his own words" }], refused: ["each finding he REFUSED, quoted briefly — where he says it stands well as it is, or forbids the change"] };
  const askMends = async (message, about) => {
    const prose = await say(state, message);
    const parsed = (await extract({
      prose,
      // The first pass turned a refusal INTO a rewrite brief ("I shall not
      // permit a low turn…" was sent to the pen as if it were a mending).
      // A refusal is a decision, not a direction; it must be kept, not acted.
      instruction: `A playwright has answered notes on his play. List ONLY the changes he directs, each with its scene. Where he refuses a note — says it stands well, or forbids the proposed change — put that under "refused" and list NO mend for it. ${MAP_HELP}`,
      shape: MENDS_SHAPE, ...twinDeps,
    })) || {};
    let placed = 0;
    for (const m of parsed.mends || []) {
      const n = sceneRef(m?.scene) ?? sceneRef(m?.instruction);
      if (n && m?.instruction && !/\b(shall not|will not|no need|stands well|forbid)\b/i.test(String(m.instruction).slice(0, 80))) {
        addBrief(n, m.instruction, about); placed++;
      }
    }
    for (const r of parsed.refused || []) decisions.push({ about, decision: "refused", note: String(r).slice(0, 300) });
    if (!placed && !(parsed.refused || []).length) decisions.push({ about, decision: "unplaced", prose });
    log(`  ${about}: ${placed} mending(s) placed${(parsed.refused || []).length ? `, ${(parsed.refused || []).length} refused` : ""}`);
  };
  // The patron's own notes, in his own words, before the instruments' — the
  // purse speaks first. His asks are quoted verbatim; the dramaturg may mend
  // or refuse each like any finding.
  if (patronNotes) {
    await askMends(
      `And the patron himself has read the play, master, and sends his own word with the fee. He writes: "${patronNotes.slice(0, 1800)}" For each thing he asks, name the scene and the very trick of the mending — or tell me plainly what answer I should carry back to him.`,
      "patron",
    );
  }
  // The asks play a role that WANTS something (the human-session lesson):
  // the sharers' bookkeeper fretting over the house, not an auditor with a
  // ledger of counts — and they ask for the TRICK, the device-level answer
  // his craft register gives best.
  if (arcObservations.length) {
    await askMends(
      `Master, the sharers have been at me since the reading, fearful for the house. ${arcObservations.slice(0, 3).join(" ")} They say a thin play empties the galleries by the fourth act. For each scene you would mend, name it by act and scene, and name the very trick that grows there — a part for whom, a song of what burden, what business, a quibble upon which word.`,
      "arc",
    );
  }

  // 2c. the house asks (instrument v2), or the act critique grouped in twos.
  if (houseV2) {
    for (const a of houseAsks) await askMends(a.message, a.about);
  } else {
    const strongest = critique.slice(0, 4);
    for (let i = 0; i < strongest.length; i += 2) {
      const pair = strongest.slice(i, i + 2);
      const particulars = pair.map((c) => `In act ${c.scene.split(".")[0]}, scene ${c.scene.split(".")[1]}: ${c.note}`).join(" And: ");
      await askMends(
        houseReport
          ? `We played it to a small house got in for the purpose, master, and I watched them through the acts. ${particulars} What is your direction on each — name the scene and the very trick of the mending (a part for whom, a song of what burden, a quibble upon which word, what business), or say the house was wrong and it stands.`
          : `Two of the players came to me after the reading with their own troubles. ${particulars} What is your direction on each — name the scene and the very trick of the mending, or say it stands well as it is.`,
        `${houseReport ? "house" : "critique"}:${pair.map((c) => c.scene).join("+")}`,
      );
    }
  }

  // 2c2. the ending ask (the dying-fall finding): the house prices what
  // plays last, and three settings measured his final beat going dark
  // against his own conception. The last page is read back to him, on the
  // record — he says it stands, or directs the mending of the final scene.
  {
    const lastScene = run.scenes.filter((s) => s.text && !s.jig).sort((a, b) => a.n - b.n).pop();
    if (lastScene) {
      const tail = lastScene.text.trim().slice(-420).replace(/\s+/g, " ");
      await askMends(
        `And one thing above all, master — the very last of the play, for what plays last is what the house carries home. As the book stands, the play ends thus: "…${tail}" Is that the send-off you would give it${run.scenario?.finalBeat ? ` — for when you first laid the play out, you ended it so: ${String(run.scenario.finalBeat).slice(0, 300)}` : ""}? If it stands as you would have it, say so plainly; if not, direct the mending of the final scene (${lastScene.act}.${lastScene.scene}): how the last business shall play, and on what note the house goes out.`,
        "ending",
      );
    }
  }

  // 2d. the jig (--jig): not a mending of any scene but an afterpiece the
  // play has never had. The old playgoer has withheld his applause at every
  // showing of every play, and named this lack every time.
  jigDirection = null;
  if (args.jig === true) {
    log("phase 2d: the jig");
    const jigProse = await say(state,
      `One thing more, master. The old playgoer of our little house — he that saw Tarlton in his glory — has sat on his hands at every showing of every play of ours, and gone home each time with the same lament: no jig, no song to send them out merry. Give us a jig to follow the play — say who shall dance and sing it, what burden the song shall carry, and what business shall be in it — and the book shall carry it after the fifth act, as the Globe would play it.`);
    const parsed = (await extract({
      prose: jigProse,
      instruction: `A playwright has directed a jig — a sung and danced afterpiece — to follow his play. Record who takes the stage for it (by their speech prefixes in the play), the burden or matter of the song, the business of the dance, and his whole direction quoted faithfully.`,
      shape: { who: ["speech prefixes, e.g. CLOWN"], burden: "the song's burden or matter, briefly", business: "the business of the dance, briefly", instruction: "his whole direction, one to four sentences, in his own words" },
      ...twinDeps,
    })) || {};
    jigDirection = {
      who: (Array.isArray(parsed.who) ? parsed.who : []).map((w) => String(w).toUpperCase()).filter((w) => /^[A-Z][A-Z .']{1,30}$/.test(w)),
      burden: String(parsed.burden || ""),
      business: String(parsed.business || ""),
      instruction: String(parsed.instruction || jigProse.slice(0, 800)),
    };
    decisions.push({ about: "jig", decision: "mend", scene: null, instruction: jigDirection.instruction });
    log(`  the jig: ${jigDirection.instruction.slice(0, 140)}`);
  }

  briefEntries = [...briefsByScene.entries()];
  done = [];
  log(`\n${briefEntries.length} scene(s) have revision briefs; ${decisions.filter((d) => d.decision === "strike").length} promise(s) struck`);

  // COMPACTION (same pattern as the review read-alouds): the reading asks put
  // ~12 messages into his conversation per pass, and the route caps a session
  // at 200. His decisions are extracted and persisted; the conversation keeps
  // one short pair. Full exchanges survive in state.turns.
  if (!dry) {
    const mendedRefs = briefEntries.map(([n]) => { const s = run.scenes.find((x) => x.n === n); return `${s.act}.${s.scene}`; }).join(", ");
    state.messages.splice(phase2Start, state.messages.length - phase2Start,
      { role: "user", text: `(The company read you the whole-play findings — the promises not yet staged, the shape of the whole, the players' particulars — and you gave your directions on each; they were taken down in the book. Scenes to be mended: ${mendedRefs || "none"}.)` },
      { role: "assistant", text: "(He gave his directions on the reading, and they were taken down.)", speaker: state.twinId },
    );
  }

  if (dry) {
    await writeFile(path.join(dir, `reading-dry-${passN}.json`), JSON.stringify({ at: new Date().toISOString(), arcBefore, arcObservations, unlanded: unlandedIds, critique, decisions }, null, 2) + "\n", "utf8");
    console.log(`dry run: findings and briefs saved to reading-dry-${passN}.json; nothing rewritten`);
    process.exit(0);
  }

  // Checkpoint: his decisions and struck promises persist NOW, so a killed
  // rewrite phase resumes without asking him anything twice.
  await writeFile(statePath, JSON.stringify({ arcBefore, arcObservations, unlandedIds, critique, decisions, briefEntries, done, jigDirection }, null, 2) + "\n", "utf8");
  await writeFile(path.join(dir, "ledger.json"), JSON.stringify(ledger, null, 2) + "\n", "utf8");
  await saveRun(ROOT, run);
}

// ---------- phase 3: rewrites ----------
log(`phase 3: rewrites (scrivener: ${run.scrivener}, cap ${maxRewrites})`);
const { loadProfile, gateOptsFrom } = await import(new URL("../server/lib/workshop/profile.js", import.meta.url));
const gateOpts = gateOptsFrom(await loadProfile(ROOT, twinId));
const pitchVocabulary = [...new Set(run.pitch.toLowerCase().match(/[a-z']{3,}/g) || [])];

// Snapshot v1 before the first mutation ever.
const v1Path = path.join(dir, "play-v1.md");
await access(v1Path).catch(() => copyFile(path.join(dir, "play.md"), v1Path).catch(() => {}));

const saveCheckpoint = async () => {
  await writeFile(statePath, JSON.stringify({ arcBefore, arcObservations, unlandedIds, critique, decisions, briefEntries, done, jigDirection }, null, 2) + "\n", "utf8");
  await saveRun(ROOT, run);
};

const rewrites = [];
const targets = briefEntries.filter(([n]) => !done.includes(n)).sort((a, b) => a[0] - b[0]).slice(0, maxRewrites);
for (const [n, instructions] of targets) {
  const scene = run.scenes.find((s) => s.n === n);
  const hisBrief = instructions.join("\n");
  const record = { scene: n, ref: `${scene.act}.${scene.scene}`, attempts: 0, verdict: null };
  rewrites.push(record);
  log(`rewriting ${record.ref}: ${hisBrief.slice(0, 140)}…`);

  let previousDraft = scene.text;
  // The original brief's "On stage:" names only the principals, and the pen
  // obeys it over the revision note — which is how the first pass's crowds
  // arrived silent or not at all. The rewrite's brief licenses the new people
  // explicitly.
  const rewriteBrief = { ...scene.brief, onStage: [...(scene.brief.onStage || []), "and whatever further persons the dramatist's direction below brings in"] };
  let notes = `The play has been read through entire, and the dramatist directs this scene be set down again, enlarged or mended so: ${hisBrief}\nWhere his direction brings in new persons to speak, give each his own speech prefix. Keep all that he did not ask changed.`;
  let banked = null;
  let metreTries = 0;
  for (let attempt = 1; attempt <= 3 && !banked; attempt++) {
    record.attempts = attempt;
    let text = "";
    try {
      text = (await draftScene({ brief: rewriteBrief, scenario: run.scenario || {}, previousScenes: [], notes, previousDraft, establishedCast: run.establishedCast, providers, provider: scrivenerProvider })).trim();
    } catch (error) { log(`  draft error: ${String(error?.message || error).slice(0, 160)}`); }
    const valid = validateDraft(text);
    if (!valid.ok) { notes = `Your last reply was not a scene: ${valid.why}. Set the whole scene down again in full.\n${notes}`; continue; }

    // His words are period by definition: the revision brief's vocabulary
    // rides with the original brief's into the anachronism and continuity
    // allowances, so a small part he just invented is not flagged as alien.
    const briefWords = [scene.brief.prose, scene.brief.where, scene.brief.change, scene.brief.partAsks, scene.brief.audienceKnows, hisBrief]
      .flatMap((t) => String(t || "").toLowerCase().match(/[a-z']{3,}/g) || []);
    const properNouns = [...run.establishedCast, ...(scene.brief.onStage || []), ...pitchVocabulary, ...briefWords];
    const gates = {
      plagiarism: await checkPlagiarism(text, gateOpts),
      anachronism: await checkAnachronism(text, { ...gateOpts, properNouns }),
      metre: await checkMetre(text, { ...gateOpts, verseOrProse: scene.brief.verseOrProse }),
      continuity: checkContinuity(text, { cast: run.establishedCast, onStage: [...(scene.brief.onStage || []), hisBrief] }),
    };
    const failures = [];
    if (!gates.plagiarism.pass) failures.push(`These runs of words are lifted from existing plays and must be rewritten entirely: ${gates.plagiarism.hits.slice(0, 8).map((h) => `"${h.ngram}"`).join("; ")}`);
    if (!gates.anachronism.pass) failures.push(`These words did not exist in 1613 and must be replaced: ${gates.anachronism.flagged.slice(0, 20).join(", ")}`);
    if (!gates.continuity.pass) failures.push(`Characters not in the direction: ${gates.continuity.unknownSpeakers.join(", ")}.`);
    if (!gates.metre.pass) {
      metreTries += 1;
      const mn = metreNotes(gates.metre.distance);
      if (mn.length && (failures.length || metreTries <= 1)) {
        failures.push(["The verse does not yet move like a play of 1613. Mend these, and change nothing else about the sense:"].concat(mn.map((x) => "- " + x)).join("\n"));
      }
    }
    log(`  draft ${attempt}: plagiarism ${gates.plagiarism.pass ? "pass" : "FAIL"} (longest ${gates.plagiarism.longest}), anachronism ${gates.anachronism.pass ? "pass" : "FAIL"}, metre ${gates.metre.skipped || `${gates.metre.inBand}/${gates.metre.of}`}, continuity ${gates.continuity.pass ? "pass" : "FAIL"}`);
    if (failures.length && attempt < 3) { notes = failures.join("\n"); previousDraft = text; continue; }

    // His review, in the same conversation — he knows what he asked for.
    const review = await reviewDraft(state, { draft: text, brief: scene.brief }, twinDeps);
    log(`  he says ${review.verdict}${review.notes.length ? ` with ${review.notes.length} note(s)` : ""}`);
    if (review.verdict === "accept" || attempt === 3) {
      banked = { text, gates, review };
    } else {
      notes = review.notes.join("\n") || "He asks it be mended and set down again.";
      previousDraft = text;
    }
  }

  if (banked) {
    scene.text = banked.text;
    scene.drafts.push({ at: new Date().toISOString(), model: run.scrivener, text: banked.text, gates: banked.gates, pass: passN });
    scene.review = banked.review;
    if (banked.gates.continuity.pass || banked.gates.continuity.establishing) {
      run.establishedCast = [...new Set([...run.establishedCast, ...banked.gates.continuity.speakers])];
    }
    record.verdict = banked.review.verdict;
    const nn = String(scene.n).padStart(2, "0");
    const provenance = `<!-- GENERATED TEXT — NOT SHAKESPEARE'S WORDS.\nWritten by ${run.scrivener} to the direction of a machine performance of the\n"${run.twinId}" twin. No line of it is by William Shakespeare, and none of it\nmay enter the twin's corpus, register, witness pile, or dossier. See\ndocs/experiments/shakespeare-workshop-mode.md. -->\n\n`;
    await writeFile(path.join(dir, "scenes", `${nn}.md`), provenance + banked.text + "\n", "utf8");
    await writeFile(path.join(dir, "gates", `${nn}.json`), JSON.stringify(banked.gates, null, 2) + "\n", "utf8");
    await mkdir(path.join(dir, "notes"), { recursive: true });
    await writeFile(path.join(dir, "notes", `${nn}-pass${passN}.json`), JSON.stringify({ hisBrief, review: banked.review, attempts: record.attempts }, null, 2) + "\n", "utf8");
  } else {
    record.verdict = "kept-v1";
    log(`  no rewrite survived the gates; scene ${record.ref} keeps its earlier text`);
  }
  done.push(n);
  await saveCheckpoint();
}

// ---------- phase 3.5: the jig — an appended afterpiece, not a rewrite ----------
if (jigDirection && !run.scenes.some((s) => s.jig)) {
  const lastAct5 = Math.max(0, ...run.scenes.filter((s) => s.act === 5).map((s) => s.scene));
  const n = Math.max(...run.scenes.map((s) => s.n)) + 1;
  const jigBrief = {
    act: 5, scene: lastAct5 + 1,
    where: "the stage, the play being done — the jig that follows it",
    onStage: [...new Set([...(jigDirection.who.length ? jigDirection.who : ["CLOWN"]), "and whatever further persons the dramatist's direction brings in"])],
    wants: [{ who: "the whole company", wants: "to send the house out merry" }],
    change: "the jig: a song with a burden, a dance, and the business the dramatist directs",
    verseOrProse: "song and rhyme, with prose patter between",
    why: "the play ends and the people file out heavy; the jig lifts them before the doors",
    lengthLines: 40,
    audienceKnows: "the play is done; this is the jig after it",
    partAsks: jigDirection.business || "",
    prose: jigDirection.instruction,
  };
  const record = { scene: n, ref: "jig", attempts: 0, verdict: null };
  rewrites.push(record);
  log(`appending the jig: ${jigDirection.instruction.slice(0, 120)}…`);
  let notes = `The play is ended. Set down the JIG that follows it, to the dramatist's direction: ${jigDirection.instruction}\nThe burden of the song: ${jigDirection.burden || "as he directs"}. It is an afterpiece — rhymed song with a repeated burden, a dance, and patter between — not the play's blank verse. Head it THE JIG and give every singer his own speech prefix.`;
  let previousDraft = null;
  let banked = null;
  for (let attempt = 1; attempt <= 3 && !banked; attempt++) {
    record.attempts = attempt;
    let text = "";
    try {
      text = (await draftScene({ brief: jigBrief, scenario: run.scenario || {}, previousScenes: [], notes, previousDraft, establishedCast: run.establishedCast, providers, provider: scrivenerProvider })).trim();
    } catch (error) { log(`  draft error: ${String(error?.message || error).slice(0, 160)}`); }
    const valid = validateDraft(text);
    if (!valid.ok) { notes = `Your last reply was not a scene: ${valid.why}. Set the whole jig down again in full.\n${notes}`; continue; }
    const jigWords = [jigDirection.instruction, jigDirection.burden, jigDirection.business]
      .flatMap((t) => String(t || "").toLowerCase().match(/[a-z']{3,}/g) || []);
    const properNouns = [...run.establishedCast, ...jigDirection.who, ...pitchVocabulary, ...jigWords];
    const gates = {
      plagiarism: await checkPlagiarism(text, gateOpts),
      anachronism: await checkAnachronism(text, { ...gateOpts, properNouns }),
      metre: await checkMetre(text, { ...gateOpts, verseOrProse: jigBrief.verseOrProse }),
      continuity: checkContinuity(text, { cast: run.establishedCast, onStage: [...jigBrief.onStage, jigDirection.instruction] }),
    };
    const failures = [];
    if (!gates.plagiarism.pass) failures.push(`These runs of words are lifted from existing plays and must be rewritten entirely: ${gates.plagiarism.hits.slice(0, 8).map((h) => `"${h.ngram}"`).join("; ")}`);
    if (!gates.anachronism.pass) failures.push(`These words did not exist in 1613 and must be replaced: ${gates.anachronism.flagged.slice(0, 20).join(", ")}`);
    if (!gates.continuity.pass) failures.push(`Characters not in the direction: ${gates.continuity.unknownSpeakers.join(", ")}.`);
    log(`  jig draft ${attempt}: plagiarism ${gates.plagiarism.pass ? "pass" : "FAIL"} (longest ${gates.plagiarism.longest}), anachronism ${gates.anachronism.pass ? "pass" : "FAIL"}, metre ${gates.metre.skipped || `${gates.metre.inBand}/${gates.metre.of}`}, continuity ${gates.continuity.pass ? "pass" : "FAIL"}`);
    if (failures.length && attempt < 3) { notes = failures.join("\n"); previousDraft = text; continue; }
    const review = await reviewDraft(state, { draft: text, brief: jigBrief }, twinDeps);
    log(`  he says ${review.verdict}${review.notes.length ? ` with ${review.notes.length} note(s)` : ""}`);
    if (review.verdict === "accept" || attempt === 3) {
      banked = { text, gates, review };
    } else {
      notes = review.notes.join("\n") || "He asks it be mended and set down again.";
      previousDraft = text;
    }
  }
  if (banked) {
    run.scenes.push({
      n, act: 5, scene: lastAct5 + 1, jig: true, status: "banked",
      attempts: record.attempts, gateAttempts: 0, noteRounds: 0,
      drafts: [{ at: new Date().toISOString(), model: run.scrivener, text: banked.text, gates: banked.gates, pass: passN }],
      review: banked.review, brief: jigBrief, text: banked.text,
    });
    if (banked.gates.continuity.pass || banked.gates.continuity.establishing) {
      run.establishedCast = [...new Set([...run.establishedCast, ...banked.gates.continuity.speakers])];
    }
    record.verdict = banked.review.verdict;
    const nn = String(n).padStart(2, "0");
    const provenance = `<!-- GENERATED TEXT — NOT SHAKESPEARE'S WORDS.\nWritten by ${run.scrivener} to the direction of a machine performance of the\n"${run.twinId}" twin. No line of it is by William Shakespeare, and none of it\nmay enter the twin's corpus, register, witness pile, or dossier. See\ndocs/experiments/shakespeare-workshop-mode.md. -->\n\n`;
    await writeFile(path.join(dir, "scenes", `${nn}.md`), provenance + banked.text + "\n", "utf8");
    await writeFile(path.join(dir, "gates", `${nn}.json`), JSON.stringify(banked.gates, null, 2) + "\n", "utf8");
    await mkdir(path.join(dir, "notes"), { recursive: true });
    await writeFile(path.join(dir, "notes", `${nn}-pass${passN}.json`), JSON.stringify({ hisBrief: jigDirection, review: banked.review, attempts: record.attempts }, null, 2) + "\n", "utf8");
  } else {
    record.verdict = "no-jig-banked";
    log("  no jig survived the gates; the play keeps no jig");
  }
  await saveCheckpoint();
}

// ---------- phase 4: persist the pass, assemble the new version ----------
const arcAfter = measureRun(run);
run.passes = [...(run.passes || []), {
  n: passN,
  at: new Date().toISOString(),
  seats: { judge: judge.model || judge.kind, scrivener: run.scrivener, extraction: "local utility" },
  findings: { arcObservations, unlanded: unlandedIds, critique, jig: jigDirection || null },
  decisions,
  rewrites,
  arc: { before: arcBefore, after: arcAfter },
}];
await saveRun(ROOT, run);
await unlink(statePath).catch(() => {});
execFileSync(process.execPath, [path.join(ROOT, "scripts", "workshop-assemble.mjs"), "--twin", twinId, "--play", playId], { stdio: "inherit" });
await copyFile(path.join(dir, "play.md"), path.join(dir, `play-v${passN}.md`));

console.log("\n===== THE READING, PASS " + passN + " =====");
for (const r of rewrites) console.log(`  ${r.ref}: ${r.attempts} draft(s) — ${r.verdict}`);
console.log(`arc before → after: median scene ${arcBefore.medianSceneLines} → ${arcAfter.medianSceneLines} lines, cast ${arcBefore.totalCast} → ${arcAfter.totalCast}, act prose spread ${arcBefore.actProseSpread} → ${arcAfter.actProseSpread}, songs ${arcBefore.songScenes} → ${arcAfter.songScenes}`);
console.log(`versions: play-v1.md … play-v${passN}.md — now run workshop-guard.mjs, then workshop-evaluate for W5d`);
