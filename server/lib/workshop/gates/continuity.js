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

// True function words only. "OLD", "YOUNG", "MEN" look generic but they do
// identify a part ("the old glassmaker" -> OLD MAN), and stopwording them
// failed a legitimate prefix.
const STOPWORDS = ["THE", "AND", "HIS", "HER", "THEIR", "WHO", "WITH", "FOR", "TWO", "ONE", "SOME", "OTHER", "PERHAPS"];

/** Every word a speech prefix may legitimately match: the banked cast, plus
 * the words of the descriptions the dramaturg put on stage FOR THIS SCENE.
 * A later scene properly introduces people the first scene never had — scene 2
 * of the first two-scene run brought in the Secretary and a messenger — so the
 * cast grows with each brief instead of being frozen at scene one. */
function allowedWords(cast, onStage) {
  const words = new Set();
  const add = (phrase, skipStopwords) => {
    for (const w of String(phrase).toUpperCase().split(/[^A-Z]+/)) {
      if (w.length > 2 && !(skipStopwords && STOPWORDS.includes(w))) {
        words.add(w);
        // Singular/plural must match both ways: a brief that brings in "the
        // servants" licenses a SERVANT prefix (and FIRST CITIZEN under
        // "citizens"). The reading pass's first rewrites lost every small
        // part to this — the gate rejected the very people the dramaturg
        // asked for, and the scrivener obediently cut them.
        if (w.endsWith("S")) words.add(w.slice(0, -1)); else words.add(w + "S");
      }
    }
  };
  for (const name of cast) add(name, false);
  for (const phrase of onStage) add(phrase, true);
  return words;
}

/**
 * @param {string} draft
 * @param {{cast?: string[], onStage?: string[]}} scene
 * @returns {{pass: boolean, establishing: boolean, unknownSpeakers: string[], silent: string[], speakers: string[]}}
 * When no real names have been declared yet the gate passes in "establishing"
 * mode and reports the speakers found, which the caller banks as the cast.
 */
export function checkContinuity(draft, { cast = [], onStage = [] } = {}) {
  // The dramaturg's descriptions ("his daughter", "the Secretary") are matched
  // WORD BY WORD, never as whole names: in the first shakedown one such phrase
  // happened to look like a name, which switched the gate out of establishing
  // mode and made it reject every legitimate speaker in the scene.
  const declared = [...new Set(cast.filter(isName).map((c) => c.toUpperCase()))];
  const speakers = [...speakersIn(draft)];
  if (!declared.length) {
    // Nothing banked yet: the FIRST scene establishes the names. Holding it to
    // the brief's descriptions cost two redrafts when the scrivener quite
    // reasonably christened "his daughter" LUCIA; there is nothing for a new
    // name to contradict until a cast exists.
    return { pass: true, establishing: true, unknownSpeakers: [], silent: [], speakers };
  }
  const allowed = allowedWords(declared, onStage);
  const known = (prefix) => String(prefix).split(/[^A-Z]+/).some((w) => w.length > 2 && allowed.has(w));
  const unknownSpeakers = speakers.filter((s) => !known(s));
  // No "silent" check: the dramaturg routinely names people in a brief who are
  // present but wordless, and failing a draft for that is a false alarm.
  return { pass: unknownSpeakers.length === 0, establishing: false, unknownSpeakers, silent: [], speakers };
}
