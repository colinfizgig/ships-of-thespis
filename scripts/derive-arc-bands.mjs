// Derive the empirical ARC band for a late Shakespeare play from the plays
// themselves (rule: measure the late plays, never quote a scholar's summary).
// Where the metre bands describe the line, these describe the whole play:
// how many scenes an act carries, how registers mix inside acts and inside
// single scenes, how fast the cast is introduced, whether there are songs.
// The W4 judge's "monogeneric" tell becomes measurable here.
//
// Also scores a workshop play against the band when --play is given.
//
//   node scripts/derive-arc-bands.mjs [--out resources/arc-bands.json]
//     [--twin shakespeare --play the-glass-full]
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { speechesFrom } = await import(new URL("../server/lib/workshop/scansion.js", import.meta.url));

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

/** Split a play's raw text into acts of scenes on the Gutenberg headings.
 * Prologues/epilogues attach to the neighbouring act rather than earning
 * scene numbers of their own; the front matter before ACT I is dropped. */
function segment(text) {
  const acts = [];
  let scene = null;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (/^ACT [IVX]+\.?$/.test(line)) { acts.push([]); scene = null; continue; }
    if (/^SCENE [IVX]+\.?/.test(line) && acts.length) { scene = []; acts[acts.length - 1].push(scene); continue; }
    if (scene) scene.push(rawLine);
  }
  return acts.filter((a) => a.length).map((a) => a.map((s) => s.join("\n")));
}

/** A song shows in the text as a direction or heading, not as a speech:
 * "Enter Ariel, singing", "[_Sings._]", "SONG." Measured identically on the
 * canon and on workshop output. */
const hasSong = (sceneText) => sceneText.split("\n").some((l) => {
  const t = l.trim();
  if (/^SONG\.?$/i.test(t)) return true;
  return /\bsing(s|ing)\b/i.test(t) && (/^\[|^_|^\(|\[_|^Enter|^Re-enter/i.test(t) || /\[.*\bsing/i.test(t));
});

/** Per-scene metrics from the shared speech reader. A scene "mixes" when
 * verse and prose both carry real weight in it (each at least 4 lines and a
 * tenth of the whole) — the measurable form of the judge's register-mixing. */
function measureScene(sceneText) {
  const speeches = speechesFrom(sceneText);
  let verseLines = 0, proseLines = 0;
  const speakers = new Set();
  for (const s of speeches) {
    speakers.add(s.speaker.toUpperCase());
    if (s.isVerse) verseLines += s.lines.length; else proseLines += s.lines.length;
  }
  const lines = verseLines + proseLines;
  const minor = Math.min(verseLines, proseLines);
  return {
    lines,
    speakers,
    proseLines,
    verseLines,
    mode: proseLines > verseLines ? "prose" : "verse",
    mixed: lines > 0 && minor >= 4 && minor / lines >= 0.1,
    song: hasSong(sceneText),
  };
}

function measurePlay(actsOfSceneTexts) {
  const acts = actsOfSceneTexts.map((sceneTexts) => sceneTexts.map(measureScene));
  const allScenes = acts.flat();
  const cast = new Set();
  const castByAct = acts.map((scenes) => {
    for (const s of scenes) for (const sp of s.speakers) cast.add(sp);
    return cast.size;
  });
  const totalCast = cast.size || 1;
  const totalLines = allScenes.reduce((n, s) => n + s.lines, 0) || 1;
  const sceneLineCounts = allScenes.map((s) => s.lines).sort((a, b) => a - b);
  let transitions = 0, switches = 0;
  for (const scenes of acts) {
    for (let i = 1; i < scenes.length; i++) { transitions++; if (scenes[i].mode !== scenes[i - 1].mode) switches++; }
  }
  const actProseShares = acts.map((scenes) => {
    const l = scenes.reduce((n, s) => n + s.lines, 0) || 1;
    return scenes.reduce((n, s) => n + s.proseLines, 0) / l;
  });
  return {
    acts: acts.length,
    scenes: allScenes.length,
    scenesPerAct: acts.map((a) => a.length),
    medianSceneLines: sceneLineCounts[Math.floor(sceneLineCounts.length / 2)] || 0,
    proseShare: r4(allScenes.reduce((n, s) => n + s.proseLines, 0) / totalLines),
    actProseSpread: r4(Math.max(...actProseShares) - Math.min(...actProseShares)),
    mixedSceneShare: r4(allScenes.filter((s) => s.mixed).length / (allScenes.length || 1)),
    songScenes: allScenes.filter((s) => s.song).length,
    totalCast,
    castByActShare: castByAct.map((n) => r4(n / totalCast)),
    speakersPerSceneMedian: median(allScenes.map((s) => s.speakers.size)),
    alternationRate: r4(transitions ? switches / transitions : 0),
  };
}

const r4 = (n) => Number(n.toFixed(4));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] || 0; };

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

// ---- score a workshop play against the band, if asked ----
if (args.play) {
  const twinId = args.twin || "shakespeare";
  const run = JSON.parse(await readFile(path.join(ROOT, "data", "workshop", twinId, args.play, "run.json"), "utf8"));
  const byAct = new Map();
  for (const s of run.scenes.filter((x) => x.text)) {
    if (!byAct.has(s.act)) byAct.set(s.act, []);
    byAct.get(s.act).push(s.text);
  }
  const m = measurePlay([...byAct.keys()].sort((a, b) => a - b).map((a) => byAct.get(a)));
  console.log("");
  row("* ", args.play, m);
  console.log("\nagainst the late band:");
  const checks = [
    ["scenesPerAct", `${Math.min(...m.scenesPerAct)}–${Math.max(...m.scenesPerAct)}`, Math.min(...m.scenesPerAct) >= band.scenesPerAct.min && Math.max(...m.scenesPerAct) <= band.scenesPerAct.max, `${band.scenesPerAct.min}–${band.scenesPerAct.max}`],
    ...scalarKeys.map((k) => [k, String(m[k]), m[k] >= band[k].min && m[k] <= band[k].max, `${band[k].min}–${band[k].max}`]),
    ["castByEndOfActI", String(m.castByActShare[0]), m.castByActShare[0] >= band.castByEndOfActI.min && m.castByActShare[0] <= band.castByEndOfActI.max, `${band.castByEndOfActI.min}–${band.castByEndOfActI.max}`],
    ["castByEndOfActII", String(m.castByActShare[1] ?? 1), (m.castByActShare[1] ?? 1) >= band.castByEndOfActII.min && (m.castByActShare[1] ?? 1) <= band.castByEndOfActII.max, `${band.castByEndOfActII.min}–${band.castByEndOfActII.max}`],
  ];
  for (const [key, value, ok, target] of checks) console.log(`  ${ok ? "in " : "OUT"}  ${key.padEnd(24)} ${value.padStart(10)}   band ${target}`);
}
console.log(`\nsaved ${outPath}`);
