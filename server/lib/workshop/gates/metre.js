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
