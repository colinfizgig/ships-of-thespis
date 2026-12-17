// Speakable chunks of a reply, for the synthetic voice. Pure text: no DOM, no
// React, no fetch, so `node --test` can import it directly (plain .js with a
// sibling .d.ts for the TypeScript side).
//
// A reply becomes a list of chunks that are spoken in order. The FIRST chunk is
// short (one or two sentences) so sound starts quickly; later chunks are longer
// so the voice keeps ahead of the listener. No chunk exceeds the server's
// maxChars, and no chunk ends inside a word.

export const FIRST_CHUNK_CHARS = 160;
export const LATER_CHUNK_CHARS = 320;
export const DEFAULT_MAX_CHARS = 600;

// Words that end in a full stop without ending a sentence (lower case, no dot).
const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "messrs", "mme", "mlle", "dr", "st", "jr", "sr", "prof", "rev", "revd", "hon",
  "gen", "col", "capt", "cpt", "lt", "sgt", "maj", "adm", "gov", "pres", "sen", "fr",
  "mt", "ft", "chap", "eds", "trans",
  "vs", "v", "cf", "viz", "ca", "approx", "al", "esp", "op", "cit", "ibid", "corp", "dept", "univ", "ave", "rd", "blvd", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep",
  "sept", "oct", "nov", "dec",
]);
// Abbreviations that often end a sentence too: a boundary only before a capital.
const MAYBE_FINAL = new Set(["etc", "esq", "ad", "bc", "am", "pm", "co", "inc", "ltd", "bros"]);
// Abbreviations only before a number ("No. 7", "p. 12", "vol. 2"); ordinary words otherwise.
const BEFORE_NUMBER = new Set(["no", "nos", "p", "pp", "vol", "vols", "ch", "fig", "figs", "art", "sec", "ed"]);

const CLOSERS = "\"'”’»)]";
const OPENERS = "\"'“‘«([";
const LETTER = /\p{L}/u;
const UPPER = /\p{Lu}/u;
const DIGIT = /\d/;

/**
 * The words that would be spoken: action beats (*like this*) removed, markdown
 * markers stripped, whitespace collapsed. Paragraph breaks are kept as "\n".
 * @param {string} text
 * @returns {string}
 */
export function speakableText(text) {
  if (typeof text !== "string" || !text) return "";
  let out = text.replace(/\r\n?/g, "\n");
  // Code fences and inline code: nothing a voice should read.
  out = out.replace(/```[\s\S]*?```/g, " ");
  out = out.replace(/`([^`\n]*)`/g, "$1");
  // Links and images: keep the visible words.
  out = out.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  out = out.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // Bold before beats, so **strong** keeps its words.
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "$1");
  out = out.replace(/__([^_\n]+)__/g, "$1");
  // Action beats: stage business, not speech (the same rule the transcript renders).
  out = out.replace(/\*[^*\n]+\*/g, " ");
  // Underscore emphasis only at word edges (leave snake_case alone).
  out = out.replace(/(^|[^\p{L}\p{N}_])_([^_\n]+)_(?=$|[^\p{L}\p{N}_])/gu, "$1$2");
  // Line-start markers: headings, quotes, bullets, numbered items, rules.
  out = out
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?)+/, "")
        .replace(/^\s*(?:[-*+•]\s+|\d{1,3}[.)]\s+)/, "")
        .replace(/^\s*(?:[-*_]\s*){3,}$/, ""),
    )
    .join("\n");
  // Stray markers left by unbalanced beats or emphasis.
  out = out.replace(/[*~]+/g, " ");
  // Whitespace: collapse within lines, keep single paragraph breaks.
  out = out
    .split(/\n\s*\n|\n/)
    .map((line) => line.replace(/[ \t\f\v ]+/g, " ").replace(/ ([,.;:!?…])/g, "$1").trim())
    .filter((line) => line && hasWords(line))
    .join("\n");
  return out;
}

/** @param {string} s */
function hasWords(s) {
  return /[\p{L}\p{N}]/u.test(s);
}

/**
 * Split speakable text into sentences. Line breaks always end a sentence.
 * @param {string} text already passed through speakableText (or plain prose)
 * @returns {string[]}
 */
export function splitSentences(text) {
  const sentences = [];
  for (const line of String(text || "").split("\n")) {
    let start = 0;
    let i = 0;
    while (i < line.length) {
      const ch = line[i];
      if (ch !== "." && ch !== "!" && ch !== "?" && ch !== "…") {
        i += 1;
        continue;
      }
      // The whole terminator run: "?!", "...", ".”", "!’)" and so on.
      let end = i;
      while (end < line.length && ".!?…".includes(line[end])) end += 1;
      const termRun = line.slice(i, end);
      while (end < line.length && CLOSERS.includes(line[end])) end += 1;
      if (end < line.length && !/\s/.test(line[end])) {
        // "3.5", "U.S.A", "word.Next" — not a boundary here.
        i = end;
        continue;
      }
      if (end >= line.length) break; // the line's end closes the sentence anyway
      if (isBoundary(line, i, termRun, end)) {
        const sentence = line.slice(start, end).trim();
        if (sentence) sentences.push(sentence);
        start = end;
      }
      i = end;
    }
    const rest = line.slice(start).trim();
    if (rest) sentences.push(rest);
  }
  return sentences.filter(hasWords);
}

/**
 * @param {string} line
 * @param {number} at index of the terminator run
 * @param {string} termRun
 * @param {number} after index just past the terminator and closing quotes
 */
function isBoundary(line, at, termRun, after) {
  const next = nextWordStart(line, after);
  if (next === "") return true;
  const nextIsLower = LETTER.test(next) && !UPPER.test(next);
  // Ellipses and plain stops never break before a lower-case word.
  if (nextIsLower) return false;
  if (termRun.includes("!") || termRun.includes("?")) return true;
  if (termRun.length > 1 || termRun === "…") {
    // An ellipsis breaks only before a capital (or a digit).
    return UPPER.test(next) || DIGIT.test(next);
  }
  // A single full stop: look at the word it ends.
  const word = wordBefore(line, at);
  if (!word) return true;
  const bare = word.replace(/^[^\p{L}\p{N}]+/u, "");
  const lower = bare.toLowerCase();
  // Initials and dotted abbreviations: "H.", "U.S.", "e.g.", "i.e.".
  if (/^\p{L}$/u.test(bare)) return false;
  // Dotted forms are kept whole even at a sentence's end: a missed break only
  // makes a chunk longer, a false one clips "U.S." from its noun.
  if (/^(?:\p{L}\.)+\p{L}$/u.test(bare)) return false;
  if (BEFORE_NUMBER.has(lower) && DIGIT.test(next)) return false;
  if (MAYBE_FINAL.has(lower)) return UPPER.test(next);
  if (ABBREVIATIONS.has(lower)) return false;
  return true;
}

/** @param {string} line @param {number} from */
function nextWordStart(line, from) {
  let j = from;
  while (j < line.length && (/\s/.test(line[j]) || OPENERS.includes(line[j]))) j += 1;
  return j < line.length ? line[j] : "";
}

/** @param {string} line @param {number} at */
function wordBefore(line, at) {
  let j = at;
  while (j > 0 && !/\s/.test(line[j - 1])) j -= 1;
  return line.slice(j, at);
}

// Soft breaks inside a long sentence, best first.
const SOFT_BREAKS = [/[;:](?=\s)/g, /\s[—–-]{1,2}\s|[—–](?=\s|\p{L})/gu, /,(?=\s)/g, /[)\]](?=\s)/g];

/**
 * Cut `text` into a head of at most `limit` characters and the rest, at a soft
 * break if one sits in the back part of the window, else at the last space.
 * @param {string} text
 * @param {number} limit
 * @returns {[string, string]}
 */
function cutAt(text, limit) {
  if (text.length <= limit) return [text, ""];
  const window = text.slice(0, limit + 1);
  const floor = Math.floor(limit * 0.4);
  for (const pattern of SOFT_BREAKS) {
    let best = -1;
    pattern.lastIndex = 0;
    for (const match of window.matchAll(pattern)) {
      // Cut after the punctuation mark (dashes: after the dash run).
      const end = match.index + match[0].trimEnd().length;
      if (end <= limit && end >= floor) best = end;
    }
    if (best > 0) return [text.slice(0, best).trim(), text.slice(best).trim()];
  }
  const space = window.lastIndexOf(" ");
  if (space > 0) return [text.slice(0, space).trim(), text.slice(space + 1).trim()];
  // One unbroken run longer than the limit: nothing better than a hard cut.
  return [text.slice(0, limit), text.slice(limit).trim()];
}

/**
 * Turn a reply into speakable chunks, in order.
 * @param {string} text the reply as shown (beats, markdown and all)
 * @param {{ maxChars?: number, firstChars?: number, laterChars?: number }} [options]
 * @returns {string[]}
 */
export function chunkReply(text, options = {}) {
  const maxChars = positive(options.maxChars, DEFAULT_MAX_CHARS);
  const firstLimit = Math.min(positive(options.firstChars, FIRST_CHUNK_CHARS), maxChars);
  const laterLimit = Math.min(positive(options.laterChars, LATER_CHUNK_CHARS), maxChars);
  const queue = splitSentences(speakableText(text));
  const chunks = [];
  let current = "";
  let sentencesInCurrent = 0;
  const limit = () => (chunks.length === 0 ? firstLimit : laterLimit);
  const flush = () => {
    if (current && hasWords(current)) chunks.push(current);
    current = "";
    sentencesInCurrent = 0;
  };
  while (queue.length) {
    const sentence = /** @type {string} */ (queue.shift());
    const joined = current ? `${current} ${sentence}` : sentence;
    const firstFull = chunks.length === 0 && sentencesInCurrent >= 2;
    if (joined.length <= limit() && !firstFull) {
      current = joined;
      sentencesInCurrent += 1;
      continue;
    }
    if (current) {
      // Close this chunk; the sentence starts the next one.
      flush();
      queue.unshift(sentence);
      continue;
    }
    // A single sentence longer than this chunk may hold: split it.
    const [head, rest] = cutAt(sentence, limit());
    current = head;
    sentencesInCurrent = 1;
    flush();
    if (rest) queue.unshift(rest);
  }
  flush();
  return chunks;
}

/** @param {unknown} value @param {number} fallback */
function positive(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value >= 20 ? Math.floor(value) : fallback;
}
