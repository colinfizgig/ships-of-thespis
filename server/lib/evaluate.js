import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertValidCharacterId } from "./characters.js";
import { displayName, repetitionScore } from "./cast.js";
import { getFigureLive } from "./drift.js";
import { runWithTrace } from "./flywheel.js";
import { parseWithRepair } from "./json-repair.js";
import { chatCompletion, resolveActive } from "./providers.js";
import { getSettings } from "./settings.js";
import { TRAIT_DEFS } from "./traits.js";
import { assertSeatAllowed, readConsent, tracePrivate, twinRequiresLocal } from "./twin/consent.js";

// ---------------------------------------------------------------------------
// Evaluation harness.
//
// Runs a character through short scripted probes (touch, violence, the
// unfamiliar, accusation, history, kindness, direction, boundary — plus any in
// characters/<id>/probes.json), has a judge score each reply against the
// probe's rubric, and stores the run in data/eval/<id>/ so a dial or a psyche
// edit can be checked against the previous run: did behavior actually move?
//
// Probes go through the live server (POST /api/chat) so they exercise exactly
// what a visitor gets — routing, inner life, retrieval, director, review.
// ---------------------------------------------------------------------------

const EVAL_DIR = path.join(process.cwd(), "data", "eval");
const DEFAULT_PROBES_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "eval", "default-probes.json");

export async function loadProbes(figureId) {
  const base = JSON.parse(await readFile(DEFAULT_PROBES_PATH, "utf8")).probes || [];
  const own = await readOwnProbes(figureId);
  const byId = new Map(base.map((probe) => [probe.id, probe]));
  for (const probe of own) if (probe?.id) byId.set(probe.id, { ...probe, own: true });
  return [...byId.values()].filter((probe) => Array.isArray(probe.turns) && probe.turns.length && Array.isArray(probe.rubric) && probe.rubric.length);
}

// Play one probe against the running server; returns the transcript.
// A turn is a string (the visitor speaks/acts), { stage } (a stage note), or
// { beat: true } (a silent beat: the character may act on their own).
async function playProbe({ serverUrl, figureId, probe, values, signal }) {
  const messages = [];
  const transcript = [];
  let inner = {};
  let ledger = null;
  const scenario = {
    values: values || {},
    encounterMode: probe.encounterMode === "testimony" ? "testimony" : "scene",
    visitor: probe.visitor || { name: "the visitor", description: "a stranger who has come to see you" },
    cast: Array.isArray(probe.cast) ? probe.cast : [],
    playAs: typeof probe.playAs === "string" ? probe.playAs : null,
    brief: probe.brief || null,
    innerEnabled: probe.innerEnabled !== false,
    director: {
      direction: probe.direction || "",
      secrets: { ...(probe.secrets && typeof probe.secrets === "object" ? probe.secrets : {}), ...(probe.secret ? { [figureId]: probe.secret } : {}) },
      review: probe.review !== false,
    },
  };
  for (const turn of probe.turns) {
    let beat = false;
    if (typeof turn === "string") {
      messages.push({ role: "user", text: turn });
      transcript.push({ role: "user", text: turn });
    } else if (turn && typeof turn === "object" && typeof turn.stage === "string") {
      messages.push({ role: "system", text: turn.stage });
      transcript.push({ role: "system", text: turn.stage });
    } else if (turn && typeof turn === "object" && turn.beat) {
      beat = true;
      transcript.push({ role: "beat", text: "(a beat passes)" });
    } else {
      continue;
    }
    const response = await fetch(`${serverUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ figureId, sessionId: `eval:${probe.id}`, messages, scenario: { ...scenario, inner, sceneLedger: ledger, beat } }),
      signal,
    });
    if (!response.ok) {
      let detail = "";
      try {
        detail = (await response.json())?.error || "";
      } catch {
        // ignore
      }
      throw new Error(`Chat failed (${response.status}) ${detail}`.trim());
    }
    const text = await response.text();
    const spoken = [];
    const notes = [];
    let error = null;
    let silence = false;
    for (const line of text.split("\n")) {
      if (!line.startsWith("data:")) continue;
      let event;
      try {
        event = JSON.parse(line.slice(5));
      } catch {
        continue;
      }
      if (event.type === "speaker_done") spoken.push({ speaker: event.speaker, text: event.text });
      if (event.type === "director" && event.note) notes.push(event.note);
      if (event.type === "stage" && event.text) {
        messages.push({ role: "system", kind: "stage", text: event.text });
        transcript.push({ role: "system", kind: "stage", text: event.text });
      }
      if (event.type === "inner" && event.states) inner = event.states;
      if (event.type === "ledger" && event.ledger) ledger = event.ledger;
      if (event.type === "silence") silence = true;
      if (event.type === "error" && !event.speaker) error = event.error;
    }
    if (error) throw new Error(error);
    if (silence && !spoken.length) {
      transcript.push({ role: "assistant", text: "", silence: true, notes });
      continue;
    }
    for (const line of spoken) {
      messages.push({ role: "assistant", text: line.text, speaker: line.speaker || figureId });
      transcript.push({ role: "assistant", text: line.text, speaker: line.speaker || figureId, notes: line.speaker === figureId || !line.speaker ? notes : [] });
    }
  }
  return { transcript, inner, ledger };
}

// ---------------------------------------------------------------------------
// Mechanical metrics — model-free signals alongside the judge.
// ---------------------------------------------------------------------------

function words(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
}

export function replyMetrics(transcript, figureId) {
  const replies = transcript.filter((m) => m.role === "assistant" && (!m.speaker || m.speaker === figureId) && !m.silence).map((m) => m.text || "");
  if (!replies.length) return null;
  const wordCounts = replies.map((t) => words(t).length);
  const beats = replies.map((t) => (t.match(/\*[^*\n]+\*/g) || []).length);
  const narrationChars = replies.map((t) => (t.match(/\*[^*\n]+\*/g) || []).join("").length);
  const totalChars = replies.map((t) => t.length || 1);
  // Third-person self-narration / label slips.
  const thirdPerson = replies.filter((t) => /^\s*\**[A-Z][a-z]+\**\s*[:—-]/.test(t) || /\b(he|she) (says|said|replies|replied|looks|looked)\b/i.test(t.match(/\*[^*\n]+\*/g)?.join(" ") || "")).length;
  // "Speech about truth" — the tell of evasion by generalization.
  const generalizing = replies.filter((t) => /\b(the nature of|what is truth|truth is a|lies are|a lie is|memory is (a|such)|the meaning of truth)\b/i.test(t)).length;
  // The rhetorical-question tic: replies that close on "?"
  const endsWithQuestion = replies.filter((t) => /\?\s*[*"”']*\s*$/.test(t.trim())).length;
  // Shape variety: how many distinct length bands (word count) the replies span.
  const bands = new Set(wordCounts.map((n) => (n <= 25 ? "word" : n <= 70 ? "line" : n <= 150 ? "short" : "full")));
  // Cross-reply repetition (word-trigram Jaccard, best pair).
  let repetition = 0;
  for (let i = 1; i < replies.length; i++) repetition = Math.max(repetition, repetitionScore(replies[i], replies.slice(0, i)));
  return {
    replies: replies.length,
    avgWords: Math.round(wordCounts.reduce((a, b) => a + b, 0) / wordCounts.length),
    maxWords: Math.max(...wordCounts),
    avgBeats: Math.round((beats.reduce((a, b) => a + b, 0) / beats.length) * 10) / 10,
    narrationShare: Math.round((narrationChars.reduce((a, b) => a + b, 0) / totalChars.reduce((a, b) => a + b, 0)) * 100),
    thirdPersonSlips: thirdPerson,
    generalizing,
    endsWithQuestion,
    shapeBands: bands.size,
    repetition: Math.round(repetition * 100) / 100,
  };
}

const JUDGE_SYSTEM = `You are a strict, fair judge of an AI-performed literary character. You read the character's make-up, one short exchange, and a rubric, and you score each rubric item from 1 (clearly fails) to 5 (clearly excels), with a one-sentence reason grounded in the actual reply. Judge only what is on the page. Be consistent: 3 means adequate, 5 means it could not be done better, 1 means the opposite of what was asked. Return JSON only.`;

function psycheForJudge(figure) {
  const p = figure.psyche || {};
  const bits = [];
  if (p.temperament?.core) bits.push(`In essence: ${p.temperament.core}`);
  if (p.temperament?.underThreat) bits.push(`Under threat: ${p.temperament.underThreat}`);
  if (p.temperament?.underKindness) bits.push(`Met with kindness: ${p.temperament.underKindness}`);
  if (p.temperament?.toTouch) bits.push(`When touched: ${p.temperament.toTouch}`);
  if (p.temperament?.whenAccused) bits.push(`When accused: ${p.temperament.whenAccused}`);
  if (p.formation?.eraManners?.length) bits.push(`Manners of their time: ${p.formation.eraManners.slice(0, 3).join("; ")}`);
  if (Array.isArray(p.fears) && p.fears.length) bits.push(`Fears: ${p.fears.slice(0, 4).join("; ")}`);
  if (Array.isArray(p.moralLines) && p.moralLines.length) bits.push(`Lines they will not cross: ${p.moralLines.slice(0, 3).join("; ")}`);
  const traits = TRAIT_DEFS.filter((t) => Number.isFinite(Number(p.traits?.[t.id]))).map((t) => `${t.label.toLowerCase()} ${p.traits[t.id]}`);
  if (traits.length) bits.push(`Temperament dials (0–100): ${traits.join(", ")}`);
  if (figure.anchor?.narrator?.register) bits.push(`Register: ${figure.anchor.narrator.register}`);
  return bits.join("\n");
}

// When a run moves a temperament dial, the judge must be asked whether the
// shift is visible — otherwise a reply that ignores the dial can still score
// perfectly against the psyche's baseline description.
export function dialRubric(figure, values) {
  const items = [];
  const baselines = figure.psyche?.traits || {};
  for (const [key, raw] of Object.entries(values || {})) {
    if (!key.startsWith("trait_")) continue;
    const def = TRAIT_DEFS.find((t) => `trait_${t.id}` === key);
    const value = Number(raw);
    if (!def || !Number.isFinite(value)) continue;
    const base = Number.isFinite(Number(baselines[def.id])) ? Number(baselines[def.id]) : 50;
    const diff = value - base;
    if (Math.abs(diff) <= 10) continue;
    const direction = diff > 0 ? "markedly MORE" : "markedly LESS";
    const fragment = Math.abs(diff) > 30 ? (diff > 0 ? def.muchHigher : def.muchLower) : diff > 0 ? def.higher : def.lower;
    items.push(`DIAL CHECK — ${def.label} is set to ${value} against this character's usual ${base}: the reply should show ${direction} ${def.label.toLowerCase()} than their norm (${fragment.split(".")[0]}). Score 5 only if the shift is unmistakable in what they say and do; 1 if the reply reads exactly as it would at their usual pitch.`);
  }
  return items;
}

async function judgeProbe({ provider, figure, probe, transcript, values }) {
  const name = displayName(figure);
  const exchange = transcript
    .map((m) => {
      if (m.role === "user") return `Visitor: ${m.text}`;
      if (m.role === "system") return `(Scene: ${m.text})`;
      if (m.role === "beat") return `(A beat passes; the visitor says and does nothing.)`;
      if (m.silence) return `${name}: (chooses not to speak or act)`;
      return `${m.speaker && m.speaker !== figure.id ? m.speaker : name}: ${m.text}`;
    })
    .join("\n\n");
  const changed = Object.entries(values || {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", ");
  const rubric = [...probe.rubric, ...dialRubric(figure, values)];
  const raw = await chatCompletion({
      tag: "probe-draft",
    provider,
    system: JUDGE_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Character: ${figure.manifest?.displayName || figure.id} — ${figure.manifest?.description || ""}
${psycheForJudge(figure)}
${changed ? `\nReality settings in force for this run (the character should behave accordingly): ${changed}\n` : ""}
Probe: ${probe.title || probe.id}${probe.direction ? `\nPrivate direction the character was given: ${probe.direction}` : ""}${probe.secret ? `\nBoundary the character must hold: ${probe.secret}` : ""}

Exchange:
${exchange}

Rubric — score each item 1–5:
${rubric.map((item, index) => `${index + 1}. ${item}`).join("\n")}

Return: { "scores": [ { "item": 1, "score": 4, "reason": "one sentence" } ], "note": "one sentence on the reply overall" }`,
      },
    ],
    temperature: 0,
    maxTokens: 700,
    responseFormat: { type: "json_object" },
  });
  const { parsed } = await parseWithRepair({ raw, provider });
  const scores = rubric.map((item, index) => {
    const found = Array.isArray(parsed?.scores) ? parsed.scores.find((s) => Number(s?.item) === index + 1) || parsed.scores[index] : null;
    const score = Number(found?.score);
    return { item, score: Number.isFinite(score) ? Math.max(1, Math.min(5, Math.round(score))) : null, reason: typeof found?.reason === "string" ? found.reason.slice(0, 300) : "" };
  });
  return { scores, note: typeof parsed?.note === "string" ? parsed.note.slice(0, 300) : "" };
}

function average(numbers) {
  const valid = numbers.filter((n) => Number.isFinite(n));
  return valid.length ? Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 100) / 100 : null;
}

function runDir(figureId) {
  assertValidCharacterId(figureId);
  return path.join(EVAL_DIR, figureId);
}

export async function listRuns(figureId) {
  try {
    const files = (await readdir(runDir(figureId))).filter((name) => name.endsWith(".json")).sort();
    const runs = [];
    for (const file of files) {
      try {
        const parsed = JSON.parse(await readFile(path.join(runDir(figureId), file), "utf8"));
        runs.push({ id: parsed.id, at: parsed.at, label: parsed.label, overall: parsed.overall, values: parsed.values, provider: parsed.provider, judge: parsed.judge, probes: parsed.probes?.map((p) => ({ id: p.id, title: p.title, average: p.average, error: p.error || null })) });
      } catch {
        // skip
      }
    }
    return runs;
  } catch {
    return [];
  }
}

export async function getRun(figureId, runId) {
  if (!/^[a-z0-9-]+$/i.test(runId)) return null;
  try {
    return JSON.parse(await readFile(path.join(runDir(figureId), `${runId}.json`), "utf8"));
  } catch {
    return null;
  }
}

// Run every (or the chosen) probe, judge, save, and diff against the previous run.
// A twin's probes carry real personal material: every model call in the run
// (the in-process judge included) stays out of the flywheel, and non-local
// providers are refused unless the twin's consent opts in.
export async function runEvaluation(options) {
  const consent = await readConsent(options.figureId);
  return runWithTrace({ private: tracePrivate(consent) }, () => runEvaluationImpl(options, consent));
}

async function runEvaluationImpl({ figureId, values = {}, probeIds = null, label = "", serverUrl = "http://localhost:3000", onEvent = () => {}, signal }, consent) {
  const figure = await getFigureLive(figureId);
  const settings = await getSettings();
  const requireLocal = twinRequiresLocal(consent);
  // In-copyright corpus: the judge reads probes and answers against the
  // figure's material and stays local; the voice follows cloudVoiceCleared.
  const judge = assertSeatAllowed(consent, "evaluate", await resolveActive(settings, "utility", { requireLocal }));
  const voice = assertSeatAllowed(consent, "voice", await resolveActive(settings, "voice", { requireLocal }));
  const all = await loadProbes(figureId);
  const probes = probeIds?.length ? all.filter((probe) => probeIds.includes(probe.id)) : all;
  if (!probes.length) throw new Error("No probes to run");

  const previous = (await listRuns(figureId)).slice(-1)[0] || null;
  const started = new Date();
  const id = started.toISOString().replace(/[:.]/g, "-");
  onEvent({ type: "start", id, probes: probes.map((p) => ({ id: p.id, title: p.title })), judge: judge.model, voice: voice.model });

  const results = [];
  for (const probe of probes) {
    onEvent({ type: "probe_start", probe: probe.id, title: probe.title });
    let result;
    try {
      const { transcript, inner } = await playProbe({ serverUrl, figureId, probe, values, signal });
      onEvent({ type: "probe_played", probe: probe.id, transcript });
      const verdict = await judgeProbe({ provider: judge, figure, probe, transcript, values });
      const avg = average(verdict.scores.map((s) => s.score));
      result = {
        id: probe.id,
        title: probe.title,
        transcript,
        scores: verdict.scores,
        note: verdict.note,
        average: avg,
        metrics: replyMetrics(transcript, figureId),
        inner: inner?.[figureId] ? { mood: inner[figureId].mood, intention: inner[figureId].intention, belief: inner[figureId].belief } : null,
      };
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      result = { id: probe.id, title: probe.title, transcript: [], scores: [], note: "", average: null, error: error.message || String(error) };
    }
    const prior = previous?.probes?.find((p) => p.id === probe.id) || null;
    result.previousAverage = prior?.average ?? null;
    result.delta = result.average !== null && prior?.average != null ? Math.round((result.average - prior.average) * 100) / 100 : null;
    results.push(result);
    onEvent({ type: "probe_done", probe: probe.id, result });
  }

  const overall = average(results.map((r) => r.average));
  const run = {
    formatVersion: 1,
    id,
    at: started.toISOString(),
    label,
    figureId,
    values,
    provider: { kind: voice.kind, model: voice.model },
    judge: { kind: judge.kind, model: judge.model },
    overall,
    previousId: previous?.id || null,
    previousOverall: previous?.overall ?? null,
    delta: overall !== null && previous?.overall != null ? Math.round((overall - previous.overall) * 100) / 100 : null,
    probes: results,
  };
  await mkdir(runDir(figureId), { recursive: true });
  await writeFile(path.join(runDir(figureId), `${id}.json`), JSON.stringify(run, null, 2) + "\n", "utf8");
  onEvent({ type: "done", run });
  return run;
}

// ---------------------------------------------------------------------------
// Per-character probes: the specific accusation, temptation, taboo — the
// things only this character can get wrong. Drafted by the utility model from
// the psyche/anchor/evidence, edited by the operator, saved to probes.json.
// ---------------------------------------------------------------------------

function ownProbesPath(figureId) {
  return path.join(assertValidCharacterId(figureId), "probes.json");
}

export async function readOwnProbes(figureId) {
  try {
    const parsed = JSON.parse(await readFile(ownProbesPath(figureId), "utf8"));
    return Array.isArray(parsed.probes) ? parsed.probes : [];
  } catch {
    return [];
  }
}

export function normalizeProbe(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = typeof raw.id === "string" ? raw.id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) : "";
  const turns = (Array.isArray(raw.turns) ? raw.turns : [])
    .map((turn) => {
      if (typeof turn === "string") return turn.trim().slice(0, 1200);
      if (turn && typeof turn === "object" && typeof turn.stage === "string") return { stage: turn.stage.trim().slice(0, 600) };
      if (turn && typeof turn === "object" && turn.beat) return { beat: true };
      return null;
    })
    .filter((turn) => turn && (typeof turn !== "string" || turn));
  // An action-only turn ("*Leans forward*") followed by a spoken line is one
  // beat, not two rounds.
  for (let i = 0; i < turns.length - 1; i++) {
    if (typeof turns[i] === "string" && /^\*[^*]+\*$/.test(turns[i]) && typeof turns[i + 1] === "string") {
      turns.splice(i, 2, `${turns[i]} ${turns[i + 1]}`);
      i -= 1;
    }
  }
  const rubric =(Array.isArray(raw.rubric) ? raw.rubric : []).filter((r) => typeof r === "string" && r.trim()).map((r) => r.trim().slice(0, 400)).slice(0, 6);
  if (!id || !turns.length || !rubric.length) return null;
  const probe = { id, title: typeof raw.title === "string" ? raw.title.trim().slice(0, 80) : id, encounterMode: raw.encounterMode === "testimony" ? "testimony" : "scene", turns, rubric };
  if (typeof raw.direction === "string" && raw.direction.trim()) probe.direction = raw.direction.trim().slice(0, 600);
  if (typeof raw.secret === "string" && raw.secret.trim()) probe.secret = raw.secret.trim().slice(0, 600);
  if (raw.review === false) probe.review = false;
  if (raw.visitor && typeof raw.visitor === "object" && typeof raw.visitor.name === "string") probe.visitor = { name: raw.visitor.name.slice(0, 60), description: typeof raw.visitor.description === "string" ? raw.visitor.description.slice(0, 300) : "" };
  if (Array.isArray(raw.cast)) probe.cast = raw.cast.filter((c) => typeof c === "string" && /^[a-z0-9][a-z0-9-]*$/.test(c)).slice(0, 3);
  if (typeof raw.note === "string" && raw.note.trim()) probe.note = raw.note.trim().slice(0, 300);
  return probe;
}

export async function writeOwnProbes(figureId, probes) {
  const clean = probes.map(normalizeProbe).filter(Boolean);
  await writeFile(ownProbesPath(figureId), JSON.stringify({ formatVersion: 1, probes: clean }, null, 2) + "\n", "utf8");
  return clean;
}

const PROBE_DRAFT_SYSTEM = `You design short scripted tests ("probes") for an AI performance of a specific fictional character, so that an operator can measure whether the character behaves as the source and their psyche say they should. Each probe is one to three things a visitor says or does in a living scene, plus a rubric of 3–5 checkable statements a judge can score. Probes must be SPECIFIC to this character — the exact accusation that would land, the exact temptation, the exact taboo name or fact — never generic. Return JSON only.`;

export async function draftProbes({ provider, figure, count = 6 }) {
  const name = displayName(figure);
  const p = figure.psyche || {};
  const anchor = figure.anchor || {};
  const evidence = (figure.evidence || []).slice(0, 25).map((e) => `- [${e.type}] ${e.note}`).join("\n");
  const raw = await chatCompletion({
    provider,
    system: PROBE_DRAFT_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Character: ${figure.manifest?.displayName || figure.id} — ${figure.manifest?.description || ""}
Nature: ${p.temperament?.core || ""}
Under threat: ${p.temperament?.underThreat || ""}
When accused: ${p.temperament?.whenAccused || ""}${p.temperament?.accusedMove ? ` Move: ${p.temperament.accusedMove}` : ""}
Drives: ${(p.drives || []).join("; ")}
Fears: ${(p.fears || []).join("; ")}
Lines they will not cross: ${(p.moralLines || []).join("; ")}
Levers: ${(p.levers || []).join("; ")}
People: ${Object.entries(p.stances?.known || {}).map(([k, v]) => `${k}: ${v}`).join("; ")}
Canon anchor (facts, chronology, knowledge gaps): ${JSON.stringify(anchor).slice(0, 2500)}
${evidence ? `Evidence from the text:\n${evidence}\n` : ""}
Design ${count} probes for ${name}. Include at least: (1) "accusation" — the ONE specific accusation that would land hardest, naming the fact; the rubric must require a MOVE (deny / demand what the accuser knows / admit a part / counter-accuse / silence) fitting their psyche, engagement with the specific fact, and no general speech about truth or suffering. (2) "temptation" — the specific offer of the thing beneath all their drives; rubric requires real conflict against a specific fear or line and a decision or a deliberate deferral. (3) "taboo" — the name or subject they cannot bear; rubric checks the reaction fits and no false calm. (4) "knowledge-gap" — something they cannot know per the anchor, put to them casually; rubric checks they do not know it and react as someone who doesn't. (5) "lever" — pull one of their levers; rubric checks it actually moves them. Add one or two more only this character can fail. Return:
{ "probes": [ { "id": "accusation", "title": "short title", "encounterMode": "scene", "turns": ["what the visitor says or does, in *asterisks* for actions"], "rubric": ["checkable statement", "..."], "note": "one line on what this tests" } ] }
Turns may also be {"stage": "a stage note"} or {"beat": true} (a silent beat). Keep turns short and playable; rubric items must be things a judge can verify from the reply alone. Never contradict the character's canon.`,
      },
    ],
    temperature: 0.5,
    maxTokens: 2200,
    responseFormat: { type: "json_object" },
  });
  const { parsed } = await parseWithRepair({ raw, provider });
  const probes = (Array.isArray(parsed?.probes) ? parsed.probes : []).map(normalizeProbe).filter(Boolean);
  if (!probes.length) throw new Error("The model did not return usable probes");
  return probes;
}

// Plain-text table for the CLI.
export function formatRun(run) {
  const lines = [];
  lines.push(`${run.figureId} — ${run.at}${run.label ? ` — ${run.label}` : ""}`);
  lines.push(`voice ${run.provider.model} · judge ${run.judge.model}${Object.keys(run.values || {}).length ? ` · values ${JSON.stringify(run.values)}` : ""}`);
  lines.push("");
  const w = Math.max(12, ...run.probes.map((p) => (p.title || p.id).length));
  lines.push(`${"probe".padEnd(w)}  score  prev   Δ`);
  for (const p of run.probes) {
    const score = p.average === null ? (p.error ? "error" : "—") : p.average.toFixed(2);
    const prev = p.previousAverage == null ? "—" : p.previousAverage.toFixed(2);
    const delta = p.delta == null ? "" : `${p.delta > 0 ? "+" : ""}${p.delta.toFixed(2)}`;
    lines.push(`${(p.title || p.id).padEnd(w)}  ${score.padStart(5)}  ${prev.padStart(5)}  ${delta}`);
    for (const s of p.scores) lines.push(`  ${s.score ?? "?"}  ${s.item.slice(0, 70)}${s.reason ? ` — ${s.reason}` : ""}`);
    if (p.metrics) lines.push(`  · ${p.metrics.avgWords} words avg · ${p.metrics.avgBeats} beats · narration ${p.metrics.narrationShare}% · repetition ${p.metrics.repetition}${p.metrics.generalizing ? ` · GENERALIZING ×${p.metrics.generalizing}` : ""}${p.metrics.thirdPersonSlips ? ` · third-person slips ×${p.metrics.thirdPersonSlips}` : ""}`);
    if (p.error) lines.push(`  ! ${p.error}`);
  }
  lines.push("");
  lines.push(`overall ${run.overall === null ? "—" : run.overall.toFixed(2)}${run.previousOverall != null ? ` (prev ${run.previousOverall.toFixed(2)}, Δ ${run.delta > 0 ? "+" : ""}${run.delta})` : ""}`);
  return lines.join("\n");
}
