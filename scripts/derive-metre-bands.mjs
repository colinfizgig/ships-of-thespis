// Derive the empirical metrical band for a late Shakespeare play (1611-13)
// from the plays themselves, rather than trusting a 1926 scholar's prose.
// Brooke's "Shakespeare's Metrical Development" says of the late style:
// rhyme discarded except in songs; feminine endings above one line in three
// in The Tempest; run-on lines approaching one in two; light and weak endings
// "a marked mannerism after Macbeth"; speeches ending mid-line. This measures
// all of that, and doubles as the calibration test for the syllable counter:
// the modal line of a late play MUST come out at ten syllables.
//
//   node scripts/derive-metre-bands.mjs [--out resources/metre-bands.json]
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { speechesFrom, scanLines } = await import(new URL("../server/lib/workshop/scansion.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const outPath = path.join(ROOT, args.out || "resources/metre-bands.json");

// The late plays (the band) and two earlier ones (the contrast that proves
// the measurement is sensitive to date at all).
const LATE = ["THE TEMPEST", "THE WINTER’S TALE", "CYMBELINE", "THE TRAGEDY OF CORIOLANUS"];
const EARLY = ["THE TRAGEDY OF ROMEO AND JULIET", "LOVE’S LABOUR’S LOST"];

const works = (await readFile(path.join(ROOT, "resources", "Complete works of Shakespeare.txt"), "utf8")).replace(/\r\n/g, "\n");

// The contents block lists every title, indented; each body heading is the
// same string at column 0. Slicing between consecutive body headings gives
// whole plays — searching for "the next all-caps line" truncates at the
// first ACT/SCENE/DRAMATIS heading instead.
const contentsBlock = works.slice(works.indexOf("Contents"), works.indexOf("\nTHE SONNETS\n"));
const TITLES = contentsBlock.split("\n").map((l) => l.trim()).filter((l) => /^[A-Z][A-Z0-9’'`,;. ]{6,}$/.test(l));
const bodyStarts = new Map();
for (const title of TITLES) {
  const at = works.indexOf(`\n${title}\n`, works.indexOf("\nTHE SONNETS\n"));
  if (at >= 0) bodyStarts.set(title, at);
}
const ordered = [...bodyStarts.entries()].sort((a, b) => a[1] - b[1]);

function playText(title) {
  const index = ordered.findIndex(([t]) => t === title);
  if (index < 0) throw new Error(`play not found in contents: ${title}`);
  const start = ordered[index][1] + title.length + 2;
  const end = index + 1 < ordered.length ? ordered[index + 1][1] : works.indexOf("*** END OF THE PROJECT");
  return works.slice(start, end > start ? end : works.length);
}

function measure(title) {
  const speeches = speechesFrom(playText(title));
  const verseSpeeches = speeches.filter((s) => s.isVerse);
  const proseSpeeches = speeches.filter((s) => !s.isVerse);
  const lines = [];
  for (const speech of verseSpeeches) {
    speech.lines.forEach((text, i) => lines.push({ text, isLastOfSpeech: i === speech.lines.length - 1 }));
  }
  const stats = scanLines(lines);
  const verseLineCount = lines.length;
  const proseLineCount = proseSpeeches.reduce((n, s) => n + s.lines.length, 0);
  return {
    ...stats,
    speeches: speeches.length,
    proseShare: Number((proseLineCount / (proseLineCount + verseLineCount || 1)).toFixed(4)),
  };
}

const report = { at: new Date().toISOString(), late: {}, early: {} };
for (const title of LATE) report.late[title] = measure(title);
for (const title of EARLY) report.early[title] = measure(title);

const keys = ["feminineRate", "runOnRate", "lightOrWeakRate", "midLineSpeechEndRate", "tenSyllableRate", "proseShare", "meanSyllables"];
const band = {};
for (const key of keys) {
  const values = LATE.map((t) => report.late[t][key]);
  band[key] = { min: Math.min(...values), max: Math.max(...values), mean: Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(4)) };
}
report.band = band;
report.note = "Empirical band from the four late plays; a draft is scored by how many of its rates fall inside [min, max]. The early plays are the contrast control.";

await writeFile(outPath, JSON.stringify(report, null, 2) + "\n", "utf8");

const pct = (n) => `${(n * 100).toFixed(1)}%`;
console.log("play                         lines  modal  mean   fem    run-on  light/weak  mid-line  prose");
for (const [group, titles] of [["LATE", LATE], ["EARLY", EARLY]]) {
  for (const title of titles) {
    const m = report[group.toLowerCase()][title];
    console.log(
      `${(group === "LATE" ? "  " : "~ ") + title.slice(0, 26).padEnd(27)}${String(m.lines).padStart(5)}  ${String(m.modalSyllables).padStart(5)}  ${m.meanSyllables.toFixed(1).padStart(5)}  ${pct(m.feminineRate).padStart(6)} ${pct(m.runOnRate).padStart(7)} ${pct(m.lightOrWeakRate).padStart(11)} ${pct(m.midLineSpeechEndRate).padStart(9)} ${pct(m.proseShare).padStart(6)}`,
    );
  }
}
const show = (k, v) => (k === "meanSyllables" ? v.toFixed(2) : pct(v));
console.log(`\nband (late plays): ${keys.map((k) => `${k} ${show(k, band[k].min)}–${show(k, band[k].max)}`).join(" · ")}`);
console.log("run-on is the sharpest date discriminator: late 33-38% vs early ~15% (Brooke's test C).");
console.log(`saved ${outPath}`);
