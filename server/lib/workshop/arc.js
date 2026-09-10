// Whole-play structure, measured. One instrument for both sides: the canon
// (scripts/derive-arc-bands.mjs derives the late band with it) and a workshop
// play (the reading pass scores against the band with it). The W4 judge's
// "monogeneric" tell becomes numbers here: prose share per act, in-scene
// register mixing, songs, cast size and introduction rate.
import { speechesFrom } from "./scansion.js";

export const r4 = (n) => Number(n.toFixed(4));
export const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] || 0; };

/** Split a play's raw text into acts of scenes on the Gutenberg headings.
 * Prologues/epilogues attach to the neighbouring act rather than earning
 * scene numbers of their own; the front matter before ACT I is dropped. */
export function segment(text) {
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
export const hasSong = (sceneText) => sceneText.split("\n").some((l) => {
  const t = l.trim();
  if (/^SONG\.?$/i.test(t)) return true;
  return /\bsing(s|ing)\b/i.test(t) && (/^\[|^_|^\(|\[_|^Enter|^Re-enter/i.test(t) || /\[.*\bsing/i.test(t));
});

/** Per-scene metrics from the shared speech reader. A scene "mixes" when
 * verse and prose both carry real weight in it (each at least 4 lines and a
 * tenth of the whole) — the measurable form of the judge's register-mixing. */
export function measureScene(sceneText) {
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

/** Arc metrics for a whole play, given its scene texts grouped by act. */
export function measurePlay(actsOfSceneTexts) {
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
    totalLines,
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

/** Measure a workshop run document's banked scenes as a play. */
export function measureRun(run) {
  const byAct = new Map();
  // A jig is an afterpiece, not a scene of the play: the bands were derived
  // from printed plays, and no printed play carries its jig.
  for (const s of run.scenes.filter((x) => x.text && !x.jig)) {
    if (!byAct.has(s.act)) byAct.set(s.act, []);
    byAct.get(s.act).push(s.text);
  }
  return measurePlay([...byAct.keys()].sort((a, b) => a - b).map((a) => byAct.get(a)));
}

/** Score a measurement against the saved band; returns one row per feature. */
export function scoreAgainstBand(m, band) {
  const scalarKeys = ["scenes", "medianSceneLines", "proseShare", "actProseSpread", "mixedSceneShare", "songScenes", "totalCast", "speakersPerSceneMedian", "alternationRate"];
  const rows = [
    { key: "scenesPerAct", value: `${Math.min(...m.scenesPerAct)}–${Math.max(...m.scenesPerAct)}`, inBand: Math.min(...m.scenesPerAct) >= band.scenesPerAct.min && Math.max(...m.scenesPerAct) <= band.scenesPerAct.max, band: `${band.scenesPerAct.min}–${band.scenesPerAct.max}` },
    ...scalarKeys.map((k) => ({ key: k, value: m[k], inBand: m[k] >= band[k].min && m[k] <= band[k].max, band: `${band[k].min}–${band[k].max}` })),
    { key: "castByEndOfActI", value: m.castByActShare[0], inBand: m.castByActShare[0] >= band.castByEndOfActI.min && m.castByActShare[0] <= band.castByEndOfActI.max, band: `${band.castByEndOfActI.min}–${band.castByEndOfActI.max}` },
    { key: "castByEndOfActII", value: m.castByActShare[1] ?? 1, inBand: (m.castByActShare[1] ?? 1) >= band.castByEndOfActII.min && (m.castByActShare[1] ?? 1) <= band.castByEndOfActII.max, band: `${band.castByEndOfActII.min}–${band.castByEndOfActII.max}` },
  ];
  return rows;
}
