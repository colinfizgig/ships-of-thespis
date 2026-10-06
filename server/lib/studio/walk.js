// The exhaustive explorer (spec E1): play every reachable choice of a
// compiled game, bounded, and report what a player could reach. This is the
// studio's first instrument that no designer's spec and no judge's taste
// wrote — the game is executed, not read.
//
// What it finds that the compiler cannot:
//   - unreachable knots (an orphaned knot compiles without complaint)
//   - dead ends (a loose end is only a compile WARNING; at runtime the flow
//     "runs out of content" with no choice and no END)
//   - the endings, and how many distinct paths reach each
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

/**
 * @param {object|string} compiledJson  story JSON from compileInk().json
 * @param {{ maxDepth?: number, maxStates?: number }} [opts]
 */
export function exploreExhaustive(compiledJson, { maxDepth = 60, maxStates = 20000 } = {}) {
  const { story, runtime } = storyFromJson(compiledJson);
  const units = namedUnits(story);
  const variables = globalVariables(story);

  const seen = new Set();
  const reached = new Set();
  const endings = new Map(); // id -> { id, endStates (distinct deduped end states), minDepth, maxDepth, tagged }
  const deadEnds = [];
  const runtimeErrors = [];
  const choicePoints = { total: 0, withOneOption: 0, optionsSum: 0 };
  let states = 0;
  let truncated = 0;

  const visitsOf = () => JSON.parse(story.state.ToJson()).visitCounts || {};

  // Run the flow forward from the current state; return the step record.
  const step = () => {
    const before = visitsOf();
    const errorsBefore = runtime.length;
    let text = "";
    const tags = [];
    try {
      while (story.canContinue) {
        text += story.Continue();
        tags.push(...(story.currentTags || []));
      }
    } catch (error) {
      runtime.push({ severity: "error", message: String(error.message) });
    }
    const errors = runtime.slice(errorsBefore);
    const entered = enteredUnits(before, visitsOf(), units);
    for (const u of entered) reached.add(u);
    return { text, tags, errors, entered };
  };

  // Depth-first; each frame is a saved state awaiting its next step.
  const root = step();
  const stack = [{ state: story.state.ToJson(), depth: 0, arrived: root, lastUnit: root.entered.at(-1) || null }];

  while (stack.length) {
    const frame = stack.pop();
    story.state.LoadJson(frame.state);
    const key = stateKey(frame.state);
    if (seen.has(key)) continue;
    seen.add(key);
    states += 1;
    if (states > maxStates) { truncated += 1; break; }

    const choices = story.currentChoices;
    if (choices.length === 0) {
      const { arrived } = frame;
      if (arrived.errors.length) {
        deadEnds.push({ at: frame.lastUnit, depth: frame.depth, error: arrived.errors[0].message, text: arrived.text.trim().slice(-160) });
        runtimeErrors.push(...arrived.errors);
      } else {
        const tagged = arrived.tags.map((t) => String(t).match(ENDING_TAG)).find(Boolean);
        const id = tagged ? tagged[1].trim() : frame.lastUnit || "(start)";
        const e = endings.get(id) || { id, endStates: 0, minDepth: Infinity, maxDepth: 0, tagged: Boolean(tagged) };
        e.endStates += 1;
        e.minDepth = Math.min(e.minDepth, frame.depth);
        e.maxDepth = Math.max(e.maxDepth, frame.depth);
        endings.set(id, e);
      }
      continue;
    }

    choicePoints.total += 1;
    choicePoints.optionsSum += choices.length;
    if (choices.length === 1) choicePoints.withOneOption += 1;

    if (frame.depth >= maxDepth) { truncated += 1; continue; }

    for (let i = choices.length - 1; i >= 0; i--) {
      story.state.LoadJson(frame.state);
      story.ChooseChoiceIndex(i);
      const arrived = step();
      stack.push({ state: story.state.ToJson(), depth: frame.depth + 1, arrived, lastUnit: arrived.entered.at(-1) || frame.lastUnit });
    }
  }

  const unreachable = units.filter((u) => !reached.has(u));
  return {
    units,
    variables,
    states,
    reachedUnits: [...reached],
    unreachable,
    endings: [...endings.values()].map((e) => ({ ...e, minDepth: Number.isFinite(e.minDepth) ? e.minDepth : 0 })),
    deadEnds,
    runtimeErrors,
    choicePoints: {
      total: choicePoints.total,
      meanOptions: choicePoints.total ? +(choicePoints.optionsSum / choicePoints.total).toFixed(2) : 0,
      // GAVEL's "agency": share of choice points offering more than one option.
      agency: choicePoints.total ? +(1 - choicePoints.withOneOption / choicePoints.total).toFixed(3) : 0,
    },
    truncated,
    complete: truncated === 0,
  };
}
