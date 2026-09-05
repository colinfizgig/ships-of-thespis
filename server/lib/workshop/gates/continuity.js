// Continuity gate (HARD FAIL, once the cast is established). Speakers in a
// draft must be characters the play has declared.
//
// The dramaturg talks in descriptions, not speech prefixes — he says "the
// glass-grinder, a journeyman, the glassmaker's daughter" — so the first
// scene ESTABLISHES the names the scrivener chooses, and later scenes are
// held to them. A gate that hard-failed on descriptive phrases would fail
// every first scene forever, which is what the first shakedown run did.

const speakersIn = (draft) => {
  const found = new Set();
  for (const paragraph of String(draft).replace(/\r\n/g, "\n").split(/\n\s*\n/)) {
    const trimmed = paragraph.trim();
    if (!trimmed || /^\[/.test(trimmed)) continue;
    const label = trimmed.match(/^([A-Z][A-Z .'’]+)\.(?:\s|$)/);
    if (label) found.add(label[1].trim().toUpperCase());
  }
  return found;
};

/** A usable speech prefix: one or two words, no article, not a description. */
const isName = (s) => {
  const t = String(s).trim();
  if (!t) return false;
  if (/^(the|a|an)\b/i.test(t)) return false;
  if (t.split(/\s+/).length > 2) return false;
  return /^[A-Za-z][A-Za-z .'’-]*$/.test(t);
};

/**
 * @param {string} draft
 * @param {{cast?: string[], onStage?: string[]}} scene
 * @returns {{pass: boolean, establishing: boolean, unknownSpeakers: string[], silent: string[], speakers: string[]}}
 * When no real names have been declared yet the gate passes in "establishing"
 * mode and reports the speakers found, which the caller banks as the cast.
 */
export function checkContinuity(draft, { cast = [] } = {}) {
  // ONLY a banked cast of real speech prefixes counts. The dramaturg's
  // descriptions ("his daughter", "a young apprentice") must never be used to
  // reject a speaker: in the shakedown run one such phrase happened to look
  // like a name, which switched the gate out of establishing mode and made it
  // reject every other legitimate speaker in the scene.
  const declared = [...new Set(cast.filter(isName).map((c) => c.toUpperCase()))];
  const speakers = [...speakersIn(draft)];
  if (!declared.length) {
    return { pass: true, establishing: true, unknownSpeakers: [], silent: [], speakers };
  }
  // A prefix matches a declared name if either contains the other (GIULIA vs
  // GIULIA THE DAUGHTER), so a scrivener may qualify a prefix without failing.
  const matches = (a, b) => a === b || a.includes(b) || b.includes(a);
  const unknownSpeakers = speakers.filter((s) => !declared.some((d) => matches(s, d)));
  const text = String(draft).toUpperCase();
  const silent = declared.filter((d) => !speakers.some((s) => matches(s, d)) && !text.includes(d));
  return { pass: unknownSpeakers.length === 0 && silent.length === 0, establishing: false, unknownSpeakers, silent, speakers };
}
