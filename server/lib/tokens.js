// Rough token estimate (≈4 chars/token for English prose). Used for transcript
// windowing and prompt budgeting; deliberately conservative rather than exact.
export function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}
