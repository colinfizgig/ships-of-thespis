// One call that runs every G1 instrument over a game's ink source, in the
// order the spec requires: validateDraft BEFORE the compiler (which passes
// an empty file), then the compile gate, the exhaustive and random walkers,
// state utilisation, the graph shape, and the gate verdict. A failure at any
// stage is a finding and is reported; nothing downstream runs on nothing.
import { compileInk } from "./ink.js";
import { validateDraft } from "./validate.js";
import { exploreExhaustive, exploreRandom } from "./walk.js";
import { stateUtilisation } from "./state.js";
import { graphShape, graphGate } from "./graph.js";

export function analyseGame(ink, { maxDepth = 200, maxStates = 150000, runs = 2000, seed = 1, minChars = 200, knownComplete = false } = {}) {
  const validation = validateDraft(ink, { minChars, knownComplete });
  if (!validation.ok) {
    return { stage: "validate", validation, gate: { pass: false, hard: [`validateDraft: ${validation.why}`], advisory: [] } };
  }
  const compiled = compileInk(ink);
  const compile = { ok: compiled.ok, errors: compiled.errors, warnings: compiled.warnings };
  if (!compiled.ok) {
    return { stage: "compile", validation, compile, gate: graphGate({ compiled, walk: null, shape: null }) };
  }
  const walk = exploreExhaustive(compiled.json, { maxDepth, maxStates, source: ink });
  const random = exploreRandom(compiled.json, { runs, seed });
  const state = stateUtilisation(ink, walk);
  const shape = graphShape(walk);
  const gate = graphGate({ compiled, walk, shape, random });
  const words = ink.replace(/\/\*[\s\S]*?\*\//g, "").split(/\s+/).filter(Boolean).length;
  return { stage: "walked", validation, compile, size: { words, units: walk.units.length, variables: walk.variables.length }, walk, random, state, shape, gate };
}
