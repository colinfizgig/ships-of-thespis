// Claude prices, US dollars per million tokens — the ONE place they are kept.
//
// Source: the pricing table of Anthropic's prompt-caching documentation,
// https://platform.claude.com/docs/en/build-with-claude/prompt-caching (read
// 2026-12-16). Cache writes: 1.25x the input price for the 5-minute lifetime,
// 2x for 1 hour. Cache reads: 0.05x on Claude Opus 5.5 and Sonnet 5.5, 0.1x
// on the others listed. Edit a row when the price list changes; add a row for
// a model a seat starts to use (a model with no row is reported as unpriced,
// never guessed).
export const PRICES_SOURCE = "platform.claude.com/docs/en/build-with-claude/prompt-caching, pricing table, read 2026-12-16";

export const PRICES = Object.freeze({
  "claude-opus-5-5": { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 },
  "claude-sonnet-5-5": { input: 2, write5m: 2.5, write1h: 4, read: 0.1, output: 10 },
  "claude-opus-5": { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  "claude-sonnet-5": { input: 2, write5m: 2.5, write1h: 4, read: 0.2, output: 10 },
  "claude-opus-4-8": { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  "claude-sonnet-4-6": { input: 3, write5m: 3.75, write1h: 6, read: 0.3, output: 15 },
});

/** The price row for a model id ("anthropic/claude-opus-5" and "claude-opus-5" both work), or null. */
export function priceOf(model, table = PRICES) {
  const id = String(model || "").replace(/^anthropic\//, "").trim();
  return table[id] || null;
}

/**
 * Estimated cost of one seat's counts: `actual` as billed with caching, and
 * `uncached` — the same prompt and output tokens with every prompt token at
 * the plain input price (what the call would have cost without caching).
 * Null when the model has no price row.
 */
export function costOf(entry, table = PRICES) {
  const p = priceOf(entry?.model, table);
  if (!p) return null;
  const n = (k) => Number(entry?.[k]) || 0;
  const M = 1e6;
  const actual = (n("input") * p.input + n("cacheWrite5m") * p.write5m + n("cacheWrite1h") * p.write1h + n("cacheRead") * p.read + n("output") * p.output) / M;
  const uncached = ((n("input") + n("cacheWrite5m") + n("cacheWrite1h") + n("cacheRead")) * p.input + n("output") * p.output) / M;
  return { actual, uncached };
}
