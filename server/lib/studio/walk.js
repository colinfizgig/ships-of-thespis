// The walkers (spec E1): play a compiled game and report what a player could
// reach. This is the studio's first instrument that no designer's spec and
// no judge's taste wrote — the game is executed, not read.
//
// exploreExhaustive finds what the compiler cannot:
//   - unreachable knots (an orphaned knot compiles without complaint)
//   - dead ends (a loose end is only a compile WARNING; at runtime the flow
//     "runs out of content" with no choice and no END)
//   - the endings, and which units lead to them
//   - false and flavour-only choices (the meaningful-choice check)
//   - the unit-to-unit transition graph (for the graph gate)
// exploreRandom reports what a naive player meets.
//
// States are deduplicated on everything that can change what happens next —
// call stack, variables, visit counts — and NOT on turn indices, turn
// number, or the random seed's history, which change every turn and would
// make every state unique. A game whose conditionals read TURNS_SINCE can in
// principle diverge on that ignored axis; the depth bound is the backstop,
// and `truncated` reports it honestly.
//
// Visit counts are capped at VISIT_CAP in the key. A hub with sticky (+)
// choices can be re-entered forever, and raw counts would make every lap a
// new state; above the cap, two states that differ only in how often a knot
// was seen are treated as one. Ink that tests a visit count above the cap
// ({knot > 5}) is blurred by this, and the depth bound is again the backstop.
import { storyFromJson, namedUnits, globalVariables } from "./ink.js";

const VISIT_CAP = 3;
const ENDING_TAG = /^ending\s*:\s*(.+)$/i;

// Ink numbers its threads with a counter that rises on every choice
// (threadIndex, threadCounter, originalThreadIndex, and the keys of
// choiceThreads), and the output stream holds text already shown. Neither
// changes what can happen next; left in the key, every lap of a hub is a
// "new" state and a five-knot game explodes past 20,000.
const DROP = new Set(["threadIndex", "threadCounter", "originalThreadIndex", "outputStream"]);
function normalise(value) {
  if (Array.isArray(value)) return value.map(normalise);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (DROP.has(k)) continue;
      out[k] = k === "choiceThreads" ? Object.values(v).map(normalise) : normalise(v);
    }
    return out;
  }
  return value;
}

/** The part of a saved state that decides the future. */
function stateKey(stateJson) {
  const s = JSON.parse(stateJson);
  const visits = {};
  for (const [k, v] of Object.entries(s.visitCounts || {})) visits[k] = Math.min(v, VISIT_CAP);
  return JSON.stringify({ flows: normalise(s.flows), vars: s.variablesState, visits, eval: s.evalStack });
}

/** Units whose visit count rose during a step — where the player just went. */
function enteredUnits(before, after, units) {
  const entered = [];
  for (const u of units) if ((after[u] || 0) > (before[u] || 0)) entered.push(u);
  return entered;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Units the SOURCE reads as a visit count ({boathouse: ...}, {door > 1}),
 * not merely diverts to or declares. Only these make "you went there" a
 * consequence; a knot that is passed through and never consulted is not
 * remembered by the game. Without source, every unit counts as read, which
 * errs toward calling choices consequential (fewer false choices reported). */
export function unitsReadInSource(source, units) {
  if (!source) return new Set(units);
  const body = String(source)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/^\s*={1,3}\s*[\w.]+(\s*\(.*?\))?\s*=*\s*$/gm, "") // knot and stitch headers
    .replace(/<?->\s*->/g, " ")
    .replace(/<?->\s*[\w.]+/g, " "); // diverts and tunnels
  const read = new Set();
  for (const u of units) {
    const leaf = u.split(".").at(-1);
    const pattern = new RegExp(`(^|[^\\w.])(${escapeRe(u)}|${escapeRe(leaf)})(?![\\w])`, "m");
    if (pattern.test(body)) read.add(u);
  }
  return read;
}

const squash = (t) => String(t || "").replace(/\s+/g, " ").trim();

/**
 * @param {object|string} compiledJson  story JSON from compileInk().json
 * @param {{ maxDepth?: number, maxStates?: number, source?: string }} [opts]
 *   source: the ink text, used to tell which knots the game actually reads
 *   as visit counts (for the false-choice detector).
 */
export function exploreExhaustive(compiledJson, { maxDepth = 60, maxStates = 20000, source = null } = {}) {
  const { story, runtime } = storyFromJson(compiledJson);
  const units = namedUnits(story);
  const variables = globalVariables(story);
  const readUnits = unitsReadInSource(source, units);
  const byLength = [...units].sort((a, b) => b.length - a.length);
  const unitOfPath = (p) => {
    if (!p) return null;
    for (const u of byLength) if (p === u || p.startsWith(u + ".")) return u;
    return null;
  };

  const seen = new Set();
  const reached = new Set();
  const endings = new Map(); // id -> { id, endStates (distinct deduped end states), minDepth, maxDepth, tagged, units }
  const deadEnds = [];
  const runtimeErrors = [];
  const choicePoints = { total: 0, withOneOption: 0, optionsSum: 0 };
  const quality = { points: 0, false: 0, flavour: 0, consequential: 0, falseExamples: [], flavourExamples: [] };
  const qualitySeen = new Set(); // situations already judged (see below)
  const transitions = new Map(); // "a→b" -> count
  const varValues = new Map(variables.map((v) => [v, new Set()]));
  let states = 0;
  let truncated = 0;

  const visitsOf = () => JSON.parse(story.state.ToJson()).visitCounts || {};
  const valueOf = (v) => {
    const x = story.variablesState[v];
    return x && typeof x === "object" ? String(x) : x;
  };
  const noteEdges = (from, sequence) => {
    let prev = from;
    for (const u of sequence) {
      if (u === prev) continue;
      const k = `${prev}→${u}`;
      transitions.set(k, (transitions.get(k) || 0) + 1);
      prev = u;
    }
  };

  // Run the flow forward from the current state; return the step record.
  // `sequence` is the chronological order of units the flow passed through
  // (from the story pointer after each line), with units entered silently
  // (visit count rose, no line emitted there) appended.
  const step = () => {
    const before = visitsOf();
    const errorsBefore = runtime.length;
    let text = "";
    const tags = [];
    const sequence = [];
    try {
      while (story.canContinue) {
        text += story.Continue();
        tags.push(...(story.currentTags || []));
        const u = unitOfPath(story.state.currentPathString);
        if (u && sequence.at(-1) !== u) sequence.push(u);
      }
    } catch (error) {
      runtime.push({ severity: "error", message: String(error.message) });
    }
    const errors = runtime.slice(errorsBefore);
    const entered = enteredUnits(before, visitsOf(), units);
    for (const u of entered) {
      reached.add(u);
      if (!sequence.includes(u)) sequence.push(u);
    }
    return { text, tags, errors, entered, sequence };
  };

  // What a choice changed that the game can act on later: variables, the
  // knots it reads as visit counts, and where the player now stands (the
  // choices on offer, or the end). Choice containers' own visit counts are
  // ink bookkeeping and are left out.
  const consequenceKey = () => {
    const visits = visitsOf();
    return JSON.stringify({
      vars: variables.map((v) => valueOf(v)),
      seen: [...readUnits].filter((u) => (visits[u] || 0) > 0).sort(),
      at: story.currentChoices.map((c) => `${c.targetPath?.toString()}|${c.text}`),
      ended: !story.canContinue && story.currentChoices.length === 0,
    });
  };

  // Depth-first; each frame is a saved state awaiting its next step.
  const root = step();
  noteEdges("(start)", root.sequence);
  const stack = [{ state: story.state.ToJson(), depth: 0, arrived: root, lastUnit: root.sequence.at(-1) || null }];

  while (stack.length) {
    const frame = stack.pop();
    story.state.LoadJson(frame.state);
    const key = stateKey(frame.state);
    if (seen.has(key)) continue;
    seen.add(key);
    states += 1;
    if (states > maxStates) { truncated += 1; break; }
    for (const v of variables) varValues.get(v).add(valueOf(v));

    const choices = story.currentChoices;
    if (choices.length === 0) {
      const { arrived } = frame;
      if (arrived.errors.length) {
        deadEnds.push({ at: frame.lastUnit, depth: frame.depth, error: arrived.errors[0].message, text: arrived.text.trim().slice(-160) });
        runtimeErrors.push(...arrived.errors);
      } else {
        const tagged = arrived.tags.map((t) => String(t).match(ENDING_TAG)).find(Boolean);
        const id = tagged ? tagged[1].trim() : frame.lastUnit || "(start)";
        const e = endings.get(id) || { id, endStates: 0, minDepth: Infinity, maxDepth: 0, tagged: Boolean(tagged), units: new Set() };
        e.endStates += 1;
        e.minDepth = Math.min(e.minDepth, frame.depth);
        e.maxDepth = Math.max(e.maxDepth, frame.depth);
        if (frame.lastUnit) e.units.add(frame.lastUnit);
        endings.set(id, e);
      }
      continue;
    }

    choicePoints.total += 1;
    choicePoints.optionsSum += choices.length;
    if (choices.length === 1) choicePoints.withOneOption += 1;
    const labels = choices.map((c) => c.text);

    if (frame.depth >= maxDepth) { truncated += 1; continue; }

    const outcomes = [];
    for (let i = choices.length - 1; i >= 0; i--) {
      story.state.LoadJson(frame.state);
      story.ChooseChoiceIndex(i);
      const arrived = step();
      noteEdges(frame.lastUnit || "(start)", arrived.sequence);
      outcomes.push({ ck: consequenceKey(), text: squash(arrived.text) });
      stack.push({ state: story.state.ToJson(), depth: frame.depth + 1, arrived, lastUnit: arrived.sequence.at(-1) || frame.lastUnit });
    }

    // Meaningful-choice check (spec E1), one step deep: a FALSE choice
    // changes nothing and says nothing different; a FLAVOUR choice says
    // something different and changes nothing the game can act on.
    // Judged once per SITUATION the game can tell apart (what it remembers +
    // where the player stands), not once per history: the same hall reached
    // through either of two doors is one choice point, even though ink's own
    // choice bookkeeping makes the two states differ.
    story.state.LoadJson(frame.state);
    const situation = consequenceKey();
    if (choices.length >= 2 && !qualitySeen.has(situation)) {
      qualitySeen.add(situation);
      quality.points += 1;
      const sameState = outcomes.every((o) => o.ck === outcomes[0].ck);
      const sameText = outcomes.every((o) => o.text === outcomes[0].text);
      if (sameState && sameText) {
        quality.false += 1;
        if (quality.falseExamples.length < 6) quality.falseExamples.push({ at: frame.lastUnit, options: labels });
      } else if (sameState) {
        quality.flavour += 1;
        if (quality.flavourExamples.length < 6) quality.flavourExamples.push({ at: frame.lastUnit, options: labels });
      } else {
        quality.consequential += 1;
      }
    }
  }

  const unreachable = units.filter((u) => !reached.has(u));
  const rate = (n) => (quality.points ? +(n / quality.points).toFixed(3) : 0);
  return {
    units,
    variables,
    states,
    reachedUnits: [...reached],
    unreachable,
    endings: [...endings.values()].map((e) => ({ ...e, units: [...e.units], minDepth: Number.isFinite(e.minDepth) ? e.minDepth : 0 })),
    deadEnds,
    runtimeErrors,
    choicePoints: {
      total: choicePoints.total,
      meanOptions: choicePoints.total ? +(choicePoints.optionsSum / choicePoints.total).toFixed(2) : 0,
      // GAVEL's "agency": share of choice points offering more than one option.
      agency: choicePoints.total ? +(1 - choicePoints.withOneOption / choicePoints.total).toFixed(3) : 0,
    },
    choiceQuality: {
      points: quality.points,
      falseRate: rate(quality.false),
      flavourRate: rate(quality.flavour),
      consequentialRate: rate(quality.consequential),
      falseExamples: quality.falseExamples,
      flavourExamples: quality.flavourExamples,
    },
    transitions: [...transitions].map(([k, count]) => {
      const [from, to] = k.split("→");
      return { from, to, count };
    }),
    varValues: Object.fromEntries([...varValues].map(([v, s]) => [v, [...s]])),
    readUnits: [...readUnits],
    truncated,
    complete: truncated === 0,
  };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The random walker (spec E1): N naive playthroughs, uniform over the
 * options on offer, seeded so a replay is identical. Reports what a player
 * who does not think meets: playthrough length, the ending distribution,
 * and how often naive play strands them or never ends. */
export function exploreRandom(compiledJson, { runs = 500, maxChoices = 200, seed = 1 } = {}) {
  const { story, runtime } = storyFromJson(compiledJson);
  const rand = mulberry32(seed);
  const endings = {};
  let deadEnds = 0;
  let unfinished = 0;
  const lengths = [];
  for (let r = 0; r < runs; r++) {
    story.ResetState();
    story.state.storySeed = seed + r;
    let made = 0;
    let tags = [];
    let failed = false;
    const errorsBefore = runtime.length;
    for (;;) {
      try {
        while (story.canContinue) {
          story.Continue();
          tags.push(...(story.currentTags || []));
        }
      } catch {
        failed = true;
      }
      if (runtime.length > errorsBefore) failed = true;
      const choices = story.currentChoices;
      if (failed || choices.length === 0 || made >= maxChoices) break;
      story.ChooseChoiceIndex(Math.floor(rand() * choices.length));
      made += 1;
      tags = [];
    }
    if (failed) deadEnds += 1;
    else if (story.currentChoices.length > 0) unfinished += 1;
    else {
      const tagged = tags.map((t) => String(t).match(ENDING_TAG)).find(Boolean);
      const id = tagged ? tagged[1].trim() : "(untagged)";
      endings[id] = (endings[id] || 0) + 1;
      lengths.push(made);
    }
  }
  lengths.sort((a, b) => a - b);
  const mean = lengths.length ? +(lengths.reduce((a, b) => a + b, 0) / lengths.length).toFixed(1) : 0;
  return {
    runs,
    seed,
    finished: lengths.length,
    deadEndRate: +(deadEnds / runs).toFixed(3),
    unfinishedRate: +(unfinished / runs).toFixed(3),
    meanChoicesToEnd: mean,
    medianChoicesToEnd: lengths.length ? lengths[Math.floor(lengths.length / 2)] : 0,
    endingShare: Object.fromEntries(
      Object.entries(endings)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => [k, +(v / runs).toFixed(3)]),
    ),
  };
}
