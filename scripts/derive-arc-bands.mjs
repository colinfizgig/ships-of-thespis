// Derive the empirical ARC band for a late Shakespeare play from the plays
// themselves (rule: measure the late plays, never quote a scholar's summary).
// Where the metre bands describe the line, these describe the whole play:
// how many scenes an act carries, how registers mix inside acts and inside
// single scenes, how fast the cast is introduced, whether there are songs.
// The measurement itself lives in server/lib/workshop/arc.js, shared with the
// reading pass so the canon and a workshop play are scored by one instrument.
//
// Also scores a workshop play against the band when --play is given.
//
//   node scripts/derive-arc-bands.mjs [--out resources/arc-bands.json]
//     [--twin shakespeare --play the-glass-full]
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { segment, measurePlay, measureRun, scoreAgainstBand } = await import(new URL("../server/lib/workshop/arc.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const t = process.argv[i];
  if (!t.startsWith("--")) continue;
  const next = process.argv[i + 1];
  if (next && !next.startsWith("--")) { args[t.slice(2)] = next; i++; } else args[t.slice(2)] = true;
}
const outPath = path.join(ROOT, args.out || "resources/arc-bands.json");

const LATE = ["THE TEMPEST", "THE WINTER’S TALE", "CYMBELINE", "THE TRAGEDY OF CORIOLANUS"];
const EARLY = ["THE TRAGEDY OF ROMEO AND JULIET", "LOVE’S LABOUR’S LOST"];

const works = (await readFile(path.join(ROOT, "resources", "Complete works of Shakespeare.txt"), "utf8")).replace(/\r\n/g, "\n");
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

const report = { at: new Date().toISOString(), late: {}, early: {} };
for (const title of LATE) report.late[title] = measurePlay(segment(playText(title)));
for (const title of EARLY) report.early[title] = measurePlay(segment(playText(title)));

// The band: min–max across the four late plays, per feature. Scene counts
// band on the extremes of any act; cast introduction bands on acts I and II
// (by act III a late play has shown nearly everyone).
const scalarKeys = ["scenes", "medianSceneLines", "proseShare", "actProseSpread", "mixedSceneShare", "songScenes", "totalCast", "speakersPerSceneMedian", "alternationRate"];
const band = {};
for (const key of scalarKeys) {
  const values = LATE.map((t) => report.late[t][key]);
  band[key] = { min: Math.min(...values), max: Math.max(...values) };
}
band.scenesPerAct = {
  min: Math.min(...LATE.flatMap((t) => report.late[t].scenesPerAct)),
  max: Math.max(...LATE.flatMap((t) => report.late[t].scenesPerAct)),
};
band.castByEndOfActI = { min: Math.min(...LATE.map((t) => report.late[t].castByActShare[0])), max: Math.max(...LATE.map((t) => report.late[t].castByActShare[0])) };
band.castByEndOfActII = { min: Math.min(...LATE.map((t) => report.late[t].castByActShare[1])), max: Math.max(...LATE.map((t) => report.late[t].castByActShare[1])) };
report.band = band;
report.note = "Empirical arc band from the four late plays; advisory. The early plays are the contrast control. mixedSceneShare and songScenes are the measurable form of the pairwise judge's 'monogeneric' tell.";

await writeFile(outPath, JSON.stringify(report, null, 2) + "\n", "utf8");

const pct = (n) => `${(n * 100).toFixed(0)}%`;
console.log("play                          scenes  sc/act      med.ln  prose  spread  mixed  songs  cast  byActI/II  alt");
function row(prefix, title, m) {
  console.log(`${prefix}${title.slice(0, 27).padEnd(28)}${String(m.scenes).padStart(4)}  ${m.scenesPerAct.join(",").padEnd(11)}${String(m.medianSceneLines).padStart(5)}  ${pct(m.proseShare).padStart(5)} ${pct(m.actProseSpread).padStart(6)} ${pct(m.mixedSceneShare).padStart(6)} ${String(m.songScenes).padStart(5)} ${String(m.totalCast).padStart(5)}  ${pct(m.castByActShare[0])}/${pct(m.castByActShare[1] ?? 1)}  ${pct(m.alternationRate).padStart(5)}`);
}
for (const title of LATE) row("  ", title, report.late[title]);
for (const title of EARLY) row("~ ", title, report.early[title]);

if (args.play) {
  const twinId = args.twin || "shakespeare";
  const run = JSON.parse(await readFile(path.join(ROOT, "data", "workshop", twinId, args.play, "run.json"), "utf8"));
  const m = measureRun(run);
  console.log("");
  row("* ", args.play, m);
  console.log("\nagainst the late band:");
  for (const r of scoreAgainstBand(m, band)) console.log(`  ${r.inBand ? "in " : "OUT"}  ${r.key.padEnd(24)} ${String(r.value).padStart(10)}   band ${r.band}`);
}
console.log(`\nsaved ${outPath}`);
