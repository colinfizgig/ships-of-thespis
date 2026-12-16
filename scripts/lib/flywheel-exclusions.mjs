// Which twins the flywheel must never train on, and why. Pure functions so
// the rule is testable without a data/flywheel/ directory.
//
// Two distinct exclusions:
//   living        — consent.relation is not "historical" (a real, living
//                   person; their rounds are normally private and never
//                   logged, but any that were are dropped here too).
//   in-copyright  — consent.corpus.license is present and not
//                   "public-domain", or consent.corpus.localOnly is true
//                   (e.g. mcluhan-1969). Its rounds ARE logged (it is a
//                   historical twin), and its lines and prompts carry text
//                   from an in-copyright corpus, so none of it is training data.

/** True when the consent record's corpus may not enter a dataset. */
export function corpusExcluded(consent) {
  const corpus = consent && typeof consent === "object" ? consent.corpus : null;
  if (!corpus || typeof corpus !== "object") return false;
  const license = typeof corpus.license === "string" ? corpus.license.trim() : "";
  if (license && license !== "public-domain") return true;
  return corpus.localOnly === true;
}

/** "living" | "in-copyright" | null for one consent record. */
export function exclusionReason(consent) {
  if (!consent || typeof consent !== "object") return null;
  if (consent.relation !== "historical") return "living";
  if (corpusExcluded(consent)) return "in-copyright";
  return null;
}

/** consents: Array<[id, consent]> → { living: Set, inCopyright: Set } */
export function classifyTwins(consents) {
  const living = new Set();
  const inCopyright = new Set();
  for (const [id, consent] of consents) {
    const reason = exclusionReason(consent);
    if (reason === "living") living.add(id);
    else if (reason === "in-copyright") inCopyright.add(id);
  }
  return { living, inCopyright };
}

/**
 * Split flywheel records by the in-copyright rule. A round is excluded when
 * any speaker is an in-copyright twin; a call is excluded when it belongs to
 * such a round (roundId) or to a session that contained one (sessionId) —
 * director/reviewer calls carry the compiled prompt, so they go with the round.
 * Returns the kept records and the excluded counts per twin id.
 */
export function dropInCopyright(rounds, calls, inCopyright) {
  const roundIds = new Set();
  const sessionIds = new Set();
  const byTwin = {};
  const keptRounds = [];
  for (const round of rounds) {
    const hit = (Array.isArray(round.speakers) ? round.speakers : []).map((s) => s && s.speaker).find((id) => inCopyright.has(id));
    if (!hit) {
      keptRounds.push(round);
      continue;
    }
    byTwin[hit] = (byTwin[hit] || 0) + 1;
    if (round.roundId) roundIds.add(round.roundId);
    if (round.sessionId) sessionIds.add(round.sessionId);
  }
  const keptCalls = calls.filter((call) => !(call.roundId && roundIds.has(call.roundId)) && !(call.sessionId && sessionIds.has(call.sessionId)));
  return { rounds: keptRounds, calls: keptCalls, excludedRounds: rounds.length - keptRounds.length, excludedCalls: calls.length - keptCalls.length, byTwin };
}
