// Scansion for Early Modern English dramatic verse: syllable counting and
// the line-ending features Brooke's "Shakespeare's Metrical Development"
// identifies as the markers of his late style — feminine (eleven-syllable)
// endings, run-on lines, light and weak endings, and speeches that end in
// mid-line rather than in blocks of complete verses.
//
// The syllable heuristic is calibrated against the late plays themselves
// (scripts/derive-metre-bands.mjs): the modal line of a 1611-13 play must
// come out at ten syllables, or the counter is wrong.

/** Words that make a "light" ending (Brooke: the line ends where no pause is
 * possible — auxiliaries, pronouns before their verb, conjunctions). */
const LIGHT_ENDINGS = new Set([
  "am", "are", "art", "be", "been", "can", "could", "did", "do", "does", "doth", "dost",
  "had", "hadst", "has", "hast", "hath", "have", "is", "may", "might", "must", "shall",
  "should", "was", "were", "will", "wilt", "would", "wouldst",
  "i", "he", "she", "it", "we", "they", "you", "thou", "who", "that", "which", "what",
]);
/** Words that make a "weak" ending (prepositions and conjunctions the voice
 * cannot rest on). */
const WEAK_ENDINGS = new Set([
  "and", "or", "nor", "but", "than", "as", "if", "for", "with", "of", "to", "in", "on",
  "at", "by", "from", "into", "unto", "upon", "through", "till", "until", "while",
  "when", "where", "whilst", "since", "though", "because", "the", "a", "an", "my",
  "thy", "his", "her", "their", "our", "your", "its",
]);

const VOWELS = "aeiouy";

/** Strip the period's elisions and apostrophes into their spoken shape:
 * o'er is one syllable, 'tis is one, mov'd is one (not "moved"). */
function spokenForm(word) {
  return word
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/^'(tis|twas|twere|gainst|mongst|bove|neath|fore)$/i, "$1")
    .replace(/[^a-z']/g, "");
}

/** Syllables in one word, by vowel groups with the usual English corrections
 * plus the Early Modern ones (elided -'d never adds a syllable; -ed after a
 * consonant does, which is how the verse scans when it is printed in full). */
export function syllablesInWord(raw) {
  let w = spokenForm(raw);
  if (!w) return 0;
  // Dropping the apostrophe outright serves every case we meet: an elision
  // marker joins its vowels (o'er -> oer, one group) and a clitic loses its
  // letter (he's -> hes). A ternary here once pretended to distinguish the
  // two while both arms produced the same string.
  w = w.replace(/'/g, "");
  if (!w) return 0;
  let groups = w.match(new RegExp(`[${VOWELS}]+`, "g")) || [];
  let n = groups.length;
  // silent final e (but not in "the", not when the word is all one group, and
  // NOT in consonant + -le, where the -le is a sounded syllable: little, noble)
  if (/[^aeiou]e$/.test(w) && n > 1 && !/[^aeiou]le$/.test(w) && !/^(the|he|she|we|me|be|ye)$/.test(w)) n -= 1;
  // -ed is silent after most consonants when the text has not elided it, EXCEPT
  // after d/t where it always sounds; Early Modern verse often wants it sounded,
  // so we count it and let the band calibration absorb the bias.
  if (/[dt]ed$/.test(w)) n = Math.max(n, groups.length);
  // -es sounds only after a sibilant
  if (/[^sxzcgh]es$/.test(w) && n > 1) n -= 1;
  // -tion/-sion/-cious are ONE spoken syllable and the vowel group already
  // counts them; after any other consonant the ending splits (li-on, glo-ri-ous)
  if (/[^aeioustcx]ion$/.test(w)) n += 1;
  if (/[^aeioustcx]ious$/.test(w)) n += 1;
  return Math.max(1, n);
}

/** Syllables in a verse line. */
export function syllablesInLine(line) {
  const words = String(line).split(/[\s—–-]+/).filter(Boolean);
  let n = 0;
  for (const word of words) n += syllablesInWord(word);
  return n;
}

const lastWordOf = (line) => {
  const words = String(line).replace(/[^A-Za-z'’\s]/g, " ").trim().split(/\s+/);
  return spokenForm(words[words.length - 1] || "");
};

/** Feature vector for a single verse line. */
export function scanLine(line, { isLastOfSpeech = false } = {}) {
  const text = String(line).trim();
  const syllables = syllablesInLine(text);
  const last = lastWordOf(text);
  const endsWithPunctuation = /[.,;:!?—)\]"'’]$/.test(text);
  return {
    syllables,
    feminine: syllables === 11,
    short: syllables > 0 && syllables <= 8,
    long: syllables >= 12,
    runOn: !endsWithPunctuation,
    light: LIGHT_ENDINGS.has(last),
    weak: WEAK_ENDINGS.has(last),
    midLineSpeechEnd: isLastOfSpeech && syllables > 0 && syllables < 9,
  };
}

/** Aggregate a set of verse lines into the rates Brooke's tests describe. */
export function scanLines(lines) {
  const scanned = lines.map((l, i) => scanLine(l.text ?? l, { isLastOfSpeech: l.isLastOfSpeech ?? false }));
  const verse = scanned.filter((s) => s.syllables > 0);
  const n = verse.length || 1;
  const rate = (predicate) => Number((verse.filter(predicate).length / n).toFixed(4));
  const counts = {};
  for (const s of verse) counts[s.syllables] = (counts[s.syllables] || 0) + 1;
  const modal = Number(Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || 0);
  return {
    lines: verse.length,
    modalSyllables: modal,
    meanSyllables: Number((verse.reduce((t, s) => t + s.syllables, 0) / n).toFixed(2)),
    feminineRate: rate((s) => s.feminine),
    runOnRate: rate((s) => s.runOn),
    lightOrWeakRate: rate((s) => s.light || s.weak),
    midLineSpeechEndRate: rate((s) => s.midLineSpeechEnd),
    tenSyllableRate: rate((s) => s.syllables === 10),
    distribution: counts,
  };
}

/** Split a play text (Gutenberg layout) into speeches, tagging each as verse
 * or prose. Verse lines are metrical units and start with a capital; prose
 * wraps, so its continuation lines start lowercase (measured: 18/18 vs 1/11). */
export function speechesFrom(text) {
  const speeches = [];
  const paragraphs = String(text).replace(/\r\n/g, "\n").split(/\n\s*\n/);
  let speaker = null;
  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed || /^\[/.test(trimmed)) continue;
    const label = trimmed.match(/^([A-Z][A-Z .'’]+)\.\s*$/);
    if (label) {
      speaker = label[1].trim();
      continue;
    }
    // Headings, cast lists, and unbracketed stage directions are not speech.
    // They were being counted as short verse speeches, which inflated the
    // canon's mid-line rate: "ACT I", "ARIEL, an airy Spirit" and "Enter
    // Mariners." all scored as speeches ending mid-line.
    if (/^(ACT|SCENE|DRAMATIS|PROLOGUE|EPILOGUE|CHORUS|THE END|Contents)/i.test(trimmed)) { speaker = null; continue; }
    if (/^(Enter|Exit|Exeunt|Re-enter|Manet|Alarum|Flourish|Sennet|Aside|Within)/.test(trimmed)) continue;
    // The prefix may open the speech ("MASTER. Boatswain!") rather than stand
    // on its own line, so pull it out BEFORE deciding there is no speaker —
    // guarding first silently emptied three whole plays.
    let inlineSpeaker = null;
    const body = trimmed.replace(/^([A-Z][A-Z .'’]+)\.\s+/, (m, s) => { inlineSpeaker = s.trim(); return ""; });
    if (inlineSpeaker) speaker = inlineSpeaker;
    if (!speaker) continue; // matter before anyone has spoken: cast list, argument
    const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    // Verse vs prose by LINE LENGTH IN SYLLABLES, not by capitalisation.
    // The Gutenberg text capitalises every verse line, but a model writing to
    // direction does not, and an earlier capitalisation heuristic read whole
    // verse scenes as 98% prose. A verse line is a metrical unit of about ten
    // syllables; prose wraps to a right margin at fifteen to twenty.
    const counts = lines.map((l) => syllablesInLine(l)).filter((n) => n > 0).sort((a, b) => a - b);
    const median = counts.length ? counts[Math.floor(counts.length / 2)] : 0;
    const uppercaseStarts = lines.filter((l) => /^[A-Z]/.test(l)).length;
    const isVerse = lines.length > 1
      ? (median >= 7 && median <= 13) || (median === 0 && uppercaseStarts / lines.length >= 0.8)
      : syllablesInLine(lines[0]) <= 13;
    speeches.push({ speaker, isVerse, lines });
  }
  return speeches;
}
