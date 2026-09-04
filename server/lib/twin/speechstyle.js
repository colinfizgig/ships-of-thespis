// Mechanical spoken-mannerism signals from voice-modality journal entries —
// no model involved, just counting: fillers, recurring pet phrases, cadence,
// how answers open and close. Written to characters/<id>/journal/speechstyle.json
// (committed with the journal) and read verbatim at spec passes; raw transcripts
// keep their fillers — they ARE the data.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { journalDir, listEntries } from "./journal.js";

const FILLERS = [
  "um", "uh", "er", "hmm", "like", "you know", "i mean", "kind of", "kinda",
  "sort of", "sorta", "basically", "actually", "honestly", "literally",
  "i guess", "well", "anyway", "so anyway", "you know what i mean",
];

const STOP = new Set(
  "the a an and or but so of to in on at for with as is are was were be been being i you he she it we they my your his her its our their me him them this that these those it's i'm i've i'd don't didn't".split(" "),
);

function tokenize(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function round(value, places = 2) {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

function topEntries(map, { min = 2, limit = 10 } = {}) {
  return [...map.entries()]
    .filter(([, count]) => count >= min)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, count]) => ({ phrase: key, count }));
}

/** Compute the style report from journal entries; null when no voice entries exist. */
export function computeSpeechstyle(entries) {
  const voice = entries.filter((e) => e.modality === "voice" && e.transcript);
  if (!voice.length) return null;
  // Prefer the original (pre-correction) transcript — closest to what was said.
  const texts = voice.map((e) => e.originalTranscript || e.transcript);
  const joined = texts.join("\n");
  const words = tokenize(joined);

  // Fillers: counted on word boundaries in the flattened token stream.
  const stream = ` ${words.join(" ")} `;
  const fillerCounts = {};
  let fillerTotal = 0;
  for (const filler of FILLERS) {
    const count = stream.split(` ${filler} `).length - 1;
    if (count > 0) {
      fillerCounts[filler] = count;
      fillerTotal += count;
    }
  }

  // Cadence: sentence-length distribution.
  const sentences = joined
    .split(/[.!?\n]+/)
    .map((s) => tokenize(s).length)
    .filter((n) => n > 0);
  const mean = sentences.reduce((a, b) => a + b, 0) / Math.max(1, sentences.length);
  const sd = Math.sqrt(sentences.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, sentences.length));

  // Pet phrases: 2–4-grams that recur, and across more than one answer.
  const gramCounts = new Map();
  const gramSpread = new Map();
  texts.forEach((text, entryIndex) => {
    const t = tokenize(text);
    for (let n = 2; n <= 4; n++) {
      for (let i = 0; i + n <= t.length; i++) {
        const gram = t.slice(i, i + n);
        if (gram.every((w) => STOP.has(w))) continue;
        const key = gram.join(" ");
        gramCounts.set(key, (gramCounts.get(key) || 0) + 1);
        if (!gramSpread.has(key)) gramSpread.set(key, new Set());
        gramSpread.get(key).add(entryIndex);
      }
    }
  });
  const petPhrases = [...gramCounts.entries()]
    .filter(([key, count]) => count >= 3 && gramSpread.get(key).size >= 2)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 25)
    .map(([key, count]) => ({ phrase: key, count, answers: gramSpread.get(key).size }));

  // Openers and closers: the first / last few words of each answer.
  const openers = new Map();
  const closers = new Map();
  for (const text of texts) {
    const t = tokenize(text);
    if (!t.length) continue;
    const head = t.slice(0, Math.min(3, t.length)).join(" ");
    const tail = t.slice(-Math.min(3, t.length)).join(" ");
    openers.set(head, (openers.get(head) || 0) + 1);
    closers.set(tail, (closers.get(tail) || 0) + 1);
  }

  return {
    formatVersion: 1,
    updatedAt: new Date().toISOString(),
    entries: voice.length,
    words: words.length,
    fillers: {
      per100Words: round((100 * fillerTotal) / Math.max(1, words.length)),
      counts: Object.fromEntries(Object.entries(fillerCounts).sort((a, b) => b[1] - a[1])),
    },
    sentences: { count: sentences.length, meanWords: round(mean, 1), sdWords: round(sd, 1) },
    petPhrases,
    openers: topEntries(openers),
    closers: topEntries(closers),
  };
}

/** Recompute and persist the report; returns it (null if no voice entries).
 * Entries tagged with any "<name>-register" (teaching-register: imported video
 * transcripts, which keep their own report in speechstyle-teaching.json;
 * verse-register: a historical twin's poems) are a different dialect of the
 * subject — they are excluded here so the conversational report stays
 * conversational. */
export async function refreshSpeechstyle(id) {
  const style = computeSpeechstyle((await listEntries(id)).filter((e) => !(e.tags || []).some((t) => /-register$/.test(t))));
  if (!style) return null;
  await writeFile(path.join(journalDir(id), "speechstyle.json"), JSON.stringify(style, null, 2) + "\n", "utf8");
  return style;
}

export async function readSpeechstyle(id) {
  try {
    return JSON.parse(await readFile(path.join(journalDir(id), "speechstyle.json"), "utf8"));
  } catch {
    return null;
  }
}
