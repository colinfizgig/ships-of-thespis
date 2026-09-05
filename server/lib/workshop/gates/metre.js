// Metre gate (REPORTED, not a hard fail). Scores a draft's verse against the
// empirical band derived from the four late plays by
// scripts/derive-metre-bands.mjs. A late play that scans like 1594 is the
// tell that the scrivener is writing generic pastiche rather than the style
// of the man's last period: run-on rate is the sharpest discriminator
// (late 33-38% against about 15% in the early plays).
import { readFile } from "node:fs/promises";
import { speechesFrom, scanLines } from "../scansion.js";

const PLAY_KEYS = ["feminineRate", "runOnRate", "lightOrWeakRate", "midLineSpeechEndRate", "proseShare", "meanSyllables"];
// A single scene is too short for the play-level ratios: its prose share is
// whatever this one scene happens to be, and its mean line length swings on a
// handful of shared half-lines. Judge a scene on the verse-line rates alone.
const SCENE_KEYS = ["feminineRate", "runOnRate", "lightOrWeakRate", "midLineSpeechEndRate"];

export async function loadBands(bandsPath) {
  return JSON.parse(await readFile(bandsPath, "utf8")).band;
}

/** What a scrivener must actually DO about each rate, in both directions.
 * The first run's note was one blunt sentence ("run more lines over the line
 * end") and the next draft overshot to a 63% run-on rate against a 33-38%
 * band. A note must say which way, by how much, and by what technique. */
const ADVICE = {
  runOnRate: {
    high: "Too many lines spill over. Let more lines close on their own sense, with a stop or a comma at the line end",
    low: "Too many lines stop dead at their end. Let more sentences run past the line end without any pause",
    how: "aim for about a third of lines running on, not two-thirds and not one-in-seven",
  },
  feminineRate: {
    high: "Too many lines end on a weak extra syllable",
    low: "Too few lines carry an extra unstressed syllable at the end",
    how: "a little under a quarter of lines — closer to one in four than one in three — should end on an eleventh syllable (…the QUESTion, …reMEMBer it)",
  },
  lightOrWeakRate: {
    high: "Too many lines end on a little word — and, or, to, with, is, he",
    low: "Almost no lines end on a little word",
    how: "about one line in ten should end that way, no more",
  },
  midLineSpeechEndRate: {
    high: "Too many speeches break off mid-line",
    low: "Nearly every speech ends on a full line, which is the manner of twenty years earlier",
    how: "about one speech in five must end MID-LINE — stop a speech after three or four syllables and let the next speaker complete that same ten-syllable line, counting across the two speeches",
  },
};

/** Turn the measured distances into instructions the scrivener can act on. */
export function metreNotes(distance) {
  const notes = [];
  for (const [key, d] of Object.entries(distance || {})) {
    if (!d.off) continue;
    const advice = ADVICE[key];
    if (!advice) continue;
    const measured = Math.round(d.measured * 100);
    const [lo, hi] = d.band.map((v) => Math.round(v * 100));
    const direction = d.measured > d.band[1] ? advice.high : advice.low;
    notes.push(`${direction} — you are at ${measured}% where the late plays run ${lo}–${hi}%; ${advice.how}.`);
  }
  return notes;
}

/** Measure a scene draft written in the same layout the plays use. */
export function measureDraft(draft) {
  const speeches = speechesFrom(draft);
  const verse = speeches.filter((s) => s.isVerse);
  const prose = speeches.filter((s) => !s.isVerse);
  const lines = [];
  for (const speech of verse) {
    speech.lines.forEach((text, i) => lines.push({ text, isLastOfSpeech: i === speech.lines.length - 1 }));
  }
  const stats = scanLines(lines);
  const proseLines = prose.reduce((n, s) => n + s.lines.length, 0);
  return { ...stats, speeches: speeches.length, proseShare: Number((proseLines / (proseLines + lines.length || 1)).toFixed(4)) };
}

/**
 * @returns {{pass: boolean, inBand: number, of: number, measured: object, distance: object}}
 * `pass` is advisory: true when at least half the rates sit inside the band.
 */
export async function checkMetre(draft, { bandsPath, verseOrProse = "verse", scope = "scene" } = {}) {
  const KEYS = scope === "play" ? PLAY_KEYS : SCENE_KEYS;
  const band = await loadBands(bandsPath);
  const measured = measureDraft(draft);
  // A scene the dramaturg asked for in PROSE has no metre to be in band; the
  // late plays run 12-19% prose and a clown's scene is exactly where it goes.
  if (/prose/i.test(String(verseOrProse)) && !/mixed/i.test(String(verseOrProse))) {
    return { pass: true, skipped: "prose scene — metre not applicable", inBand: 0, of: 0, measured, distance: {} };
  }
  // Too few verse lines to measure anything stable.
  if (measured.lines < 20) {
    return { pass: true, skipped: `only ${measured.lines} verse lines — too few to score`, inBand: 0, of: 0, measured, distance: {} };
  }
  const distance = {};
  let inBand = 0;
  for (const key of KEYS) {
    const b = band[key];
    if (!b) continue;
    const v = measured[key];
    const off = v < b.min ? Number((b.min - v).toFixed(4)) : v > b.max ? Number((v - b.max).toFixed(4)) : 0;
    distance[key] = { measured: v, band: [b.min, b.max], off };
    if (off === 0) inBand += 1;
  }
  const of = Object.keys(distance).length;
  return { pass: inBand >= Math.ceil(of / 2), inBand, of, measured, distance };
}
