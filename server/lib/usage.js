// Token usage per seat, from the `usage` object every Claude reply carries.
// Counts only — never prompt or reply text. One shape everywhere (chat route,
// replay, battery, smoke, critic):
//   { <seat>: { model, calls, input, cacheWrite5m, cacheWrite1h, cacheRead, output } }
// input is the UNCACHED input only (the API's input_tokens); the whole prompt
// a call read is input + cacheWrite5m + cacheWrite1h + cacheRead. output
// includes thinking tokens (billed as output).

export const USAGE_FIELDS = Object.freeze(["input", "cacheWrite5m", "cacheWrite1h", "cacheRead", "output"]);

const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);

/** The API's usage object as counts. Cache writes are split by lifetime when the API says so, else counted as 5-minute writes. */
export function normalizeUsage(usage) {
  const u = usage && typeof usage === "object" ? usage : {};
  const write = num(u.cache_creation_input_tokens);
  const byTtl = u.cache_creation && typeof u.cache_creation === "object" ? u.cache_creation : null;
  const w1h = byTtl ? Math.min(num(byTtl.ephemeral_1h_input_tokens), write) : 0;
  return {
    input: num(u.input_tokens),
    cacheWrite5m: write - w1h,
    cacheWrite1h: w1h,
    cacheRead: num(u.cache_read_input_tokens),
    output: num(u.output_tokens),
  };
}

export function emptySeat(model = null) {
  return { model: model || null, calls: 0, input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 };
}

/** The seat name a call is recorded under: the chat route's tags, else the tag itself. */
export function seatOfTag(tag) {
  const t = typeof tag === "string" ? tag.trim() : "";
  if (t === "speak") return "voice";
  if (t === "review") return "director-review";
  if (t === "director") return "director";
  return t || "other";
}

/** Add one call's usage (raw API object or normalized counts) to a by-seat record, in place. */
export function recordUsage(bySeat, seat, model, usage) {
  const counts = usage && "input" in usage && !("input_tokens" in usage) ? usage : normalizeUsage(usage);
  let key = seat || "other";
  // One seat, one model: a seat that changes model mid-run is kept apart.
  if (bySeat[key] && model && bySeat[key].model && bySeat[key].model !== model) key = `${key} (${model})`;
  const entry = (bySeat[key] ||= emptySeat(model));
  if (!entry.model && model) entry.model = model;
  entry.calls += 1;
  for (const f of USAGE_FIELDS) entry[f] += num(counts[f]);
  return bySeat;
}

/** Sum several by-seat records (null/undefined skipped). */
export function mergeUsage(...records) {
  const out = {};
  for (const rec of records) {
    if (!rec || typeof rec !== "object") continue;
    for (const [seat, entry] of Object.entries(rec)) {
      if (!entry || typeof entry !== "object") continue;
      let key = seat;
      if (out[key] && entry.model && out[key].model && out[key].model !== entry.model) key = `${seat} (${entry.model})`;
      const target = (out[key] ||= emptySeat(entry.model));
      target.calls += num(entry.calls);
      for (const f of USAGE_FIELDS) target[f] += num(entry[f]);
    }
  }
  return out;
}

/** Total prompt tokens a seat read (cached or not). */
export function promptTokens(entry) {
  return num(entry?.input) + num(entry?.cacheWrite5m) + num(entry?.cacheWrite1h) + num(entry?.cacheRead);
}
