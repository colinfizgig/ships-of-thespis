// The graph gate (spec D4). HARD on errors the player can hit: a dead end
// that is not an ending, a knot no path reaches, a compile failure.
// ADVISORY on shape: the unit graph's measured features, and a best-guess
// reading against Ashwell's choice-structure patterns (and the Level Design
// Book's typology). The guess is a reading, not a verdict: until a designer
// DECLARES a pattern (G2), there is nothing to hold the game to, and a bare
// prompt declares nothing.

const START = "(start)";

function adjacency(transitions) {
  const out = new Map();
  const inn = new Map();
  for (const { from, to } of transitions) {
    if (!out.has(from)) out.set(from, new Set());
    if (!inn.has(to)) inn.set(to, new Set());
    out.get(from).add(to);
    inn.get(to).add(from);
  }
  return { out, inn };
}

function reachableAvoiding(out, start, avoid) {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const n = queue.shift();
    for (const m of out.get(n) || []) {
      if (m === avoid || seen.has(m)) continue;
      seen.add(m);
      queue.push(m);
    }
  }
  return seen;
}

function hasCycle(out) {
  const state = new Map(); // 1 visiting, 2 done
  const visit = (n) => {
    state.set(n, 1);
    for (const m of out.get(n) || []) {
      const s = state.get(m);
      if (s === 1) return true;
      if (!s && visit(m)) return true;
    }
    state.set(n, 2);
    return false;
  };
  for (const n of out.keys()) if (!state.get(n) && visit(n)) return true;
  return false;
}

/**
 * @param {ReturnType<import("./walk.js").exploreExhaustive>} walk
 */
export function graphShape(walk) {
  const { out, inn } = adjacency(walk.transitions);
  const nodes = walk.reachedUnits;
  const endingUnits = new Set(walk.endings.flatMap((e) => e.units));
  const outDegrees = nodes.map((n) => (out.get(n) || new Set()).size).filter((d) => d > 0);
  const merges = nodes.filter((n) => (inn.get(n) || new Set()).size >= 2);
  const cyclic = hasCycle(out);
  const hubs = nodes.filter((n) => (inn.get(n) || new Set()).size >= 3 && (out.get(n) || new Set()).size >= 3);

  // A bottleneck is a unit every route from the start to every ending passes
  // through (ending units themselves excluded).
  const bottlenecks = endingUnits.size
    ? nodes.filter((n) => {
        if (endingUnits.has(n)) return false;
        const r = reachableAvoiding(out, START, n);
        return ![...endingUnits].some((e) => r.has(e));
      })
    : [];

  const meanOut = outDegrees.length ? +(outDegrees.reduce((a, b) => a + b, 0) / outDegrees.length).toFixed(2) : 0;
  const mergeRate = nodes.length ? +(merges.length / nodes.length).toFixed(3) : 0;
  const endingsCount = walk.endings.length;

  let reading;
  if (cyclic && hubs.length) reading = "hub / Open Map (re-enterable hub; Loop-and-Grow if state gates re-entry)";
  else if (cyclic) reading = "loopback (cycles without a dominant hub)";
  else if (endingsCount >= 4 && mergeRate < 0.15) reading = "Time Cave (branches rarely re-merge; many endings)";
  else if (bottlenecks.length >= 2 && merges.length >= 2) reading = "Branch-and-Bottleneck (branches re-merge at shared beats)";
  else if (endingsCount <= 2 && meanOut <= 1.5) reading = "Gauntlet / corridor (mostly linear)";
  else reading = "mixed (no single pattern dominates)";

  return {
    units: nodes.length,
    edges: walk.transitions.length,
    meanOutDegree: meanOut,
    mergePoints: merges.length,
    mergeRate,
    cyclic,
    hubs,
    bottlenecks,
    endings: endingsCount,
    reading,
  };
}

/** The gate verdict for one game. Hard failures block; advisories inform.
 * A dead end the walker FOUND is real whatever the bounds. Unreachability is
 * only provable by a complete walk: when the exhaustive walk is bounded, a
 * unit counts as missing only if neither it nor the random walker reached
 * it, and that is reported as advisory, never hard. */
export function graphGate({ compiled, walk, shape, random = null }) {
  const hard = [];
  const advisory = [];
  if (!compiled.ok) hard.push(`does not compile: ${compiled.errors[0]?.message || "unknown error"}`);
  if (walk) {
    for (const d of walk.deadEnds.slice(0, 5)) hard.push(`dead end at ${d.at || "?"} (depth ${d.depth}): ${d.error}`);
    if (walk.deadEnds.length > 5) hard.push(`… and ${walk.deadEnds.length - 5} more dead-end states`);
    const randomReached = new Set(random?.reachedUnits || []);
    const missing = walk.unreachable.filter((u) => !randomReached.has(u));
    if (walk.complete) {
      if (walk.unreachable.length) hard.push(`unreachable: ${walk.unreachable.join(", ")}`);
      if (!walk.endings.length) hard.push("no reachable ending");
    } else {
      advisory.push(`walk bounded (${walk.states} states; depth ${walk.bounds.maxDepth}, states ${walk.bounds.maxStates}) — reach and choice counts are lower bounds`);
      if (missing.length) advisory.push(`not reached by the bounded walk or ${random?.runs ?? 0} random runs: ${missing.join(", ")}`);
      if (!walk.endings.length && !(random?.finished > 0)) hard.push("no ending reached by any walker");
    }
    if (random && random.deadEndRate > 0 && !walk.deadEnds.length) hard.push(`random play strands ${(random.deadEndRate * 100).toFixed(1)}% of runs (dead end beyond the bounded walk)`);
    if (walk.endings.some((e) => !e.tagged)) advisory.push("some endings are untagged (identified by their last unit)");
  }
  if (compiled.warnings.length) advisory.push(`${compiled.warnings.length} compiler warning(s): ${compiled.warnings[0].message}`);
  if (shape) advisory.push(`shape reads as: ${shape.reading}`);
  return { pass: hard.length === 0, hard, advisory };
}
