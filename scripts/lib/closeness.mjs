// Closeness and prompt-trace split for scripts/attribution-report.mjs.
//
// The report's "traced" share sees near-quotation only (an 8-word run, or a
// sentence cosine >= the near threshold). Closeness asks a softer question of
// every spoken sentence: how close is it, by cosine, to the nearest GENUINE
// passage unit in the index (the model-written profile is excluded)? A reply
// that paraphrases a passage moves this number without crossing the near line.
// Numbers only; no text is kept.

const round = (x) => Math.round(x * 1000) / 1000;

/** Unit-length copy of a vector. */
export function unit(v) {
  const out = new Float32Array(v.length);
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  s = Math.sqrt(s) || 1;
  for (let i = 0; i < v.length; i++) out[i] = v[i] / s;
  return out;
}

/**
 * Best cosine of each query vector against the genuine units of a ready
 * passage-index state (server/lib/attribution.js semanticIndex: matrix,
 * dims, n, unitGroup, groupSpec). Vectors are normalised here; a vector of
 * the wrong length, or an index with no genuine unit, gives null.
 */
export function bestGenuineCosines(state, vectors) {
  const { matrix, dims, n, unitGroup, groupSpec } = state || {};
  if (!matrix || !dims) return (vectors || []).map(() => null);
  const genuine = [];
  for (let u = 0; u < n; u++) if (!groupSpec[unitGroup[u]]) genuine.push(u);
  return (vectors || []).map((v) => {
    if (!v || v.length !== dims || !genuine.length) return null;
    const q = unit(v);
    let best = -Infinity;
    for (const u of genuine) {
      const off = u * dims;
      let s = 0;
      for (let i = 0; i < dims; i++) s += q[i] * matrix[off + i];
      if (s > best) best = s;
    }
    return best;
  });
}

/** Aggregate per-sentence best cosines (nulls are counted as unscored, not as zero). */
export function closenessAggregate(scores) {
  const xs = (scores || []).filter((x) => typeof x === "number" && Number.isFinite(x));
  const unscored = (scores || []).length - xs.length;
  if (!xs.length) return { sentences: 0, unscored, mean: null, median: null, shareAtOrAbove070: null, shareAtOrAbove075: null };
  const v = [...xs].sort((a, b) => a - b);
  const m = v.length >> 1;
  return {
    sentences: xs.length,
    unscored,
    mean: round(xs.reduce((a, b) => a + b, 0) / xs.length),
    median: round(v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2),
    shareAtOrAbove070: round(xs.filter((x) => x >= 0.7).length / xs.length),
    shareAtOrAbove075: round(xs.filter((x) => x >= 0.75).length / xs.length),
  };
}

/**
 * Split of traced sentences by the kind of in-prompt text they came from,
 * summed over replies. Only replay runs that recorded `promptTraceSources`
 * (scripts/witness-replay.mjs traceSources) can tell a recalled journal
 * passage from an always-compiled quote; for any other run this returns null.
 */
export function promptTraceSplit(sourcesList) {
  const rows = (sourcesList || []).filter((s) => s && typeof s === "object");
  if (!rows.length) return null;
  const sum = (k) => rows.reduce((a, s) => a + (Number(s[k]) || 0), 0);
  const marked = sum("marked");
  const out = { replies: rows.length, marked, passage: sum("passage"), quote: sum("quote"), evidence: sum("evidence"), quoteOrEvidenceText: sum("quoteOrEvidenceText") };
  out.inPrompt = out.passage + out.quote + out.evidence + out.quoteOrEvidenceText;
  out.passageShareOfMarked = marked ? round(out.passage / marked) : 0;
  out.quoteShareOfMarked = marked ? round(out.quote / marked) : 0;
  return out;
}
