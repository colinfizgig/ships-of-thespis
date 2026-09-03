// Import locally-transcribed video transcripts as teaching-register journal
// entries, and compute the teaching-register speechstyle report.
//
// The videos are the subject's own PUBLIC training videos: no consent gate
// beyond the twin's own, no scrub pass (already published), committable like
// any journal entry. They carry a THIRD register — the public explaining-to-
// strangers voice, distinct from the journal's reflective register and the
// text threads' intimate one — and the register discipline applies: entries
// are tagged "teaching-register", the conversational speechstyle report
// excludes them (see refreshSpeechstyle), and their mannerism metrics go to
// journal/speechstyle-teaching.json instead. VERBATIM CAVEAT recorded here:
// Whisper transcription keeps far more disfluency than YouTube captions but
// still smooths some "um"s and restarts — filler rates in the teaching
// report are a floor, not an exact count.
//
//   node scripts/import-videos.mjs --twin colin [--dir data/twins/colin/videos] [--chunk 2800]
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { addEntry, listEntries, journalDir } = await import(new URL("../server/lib/twin/journal.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { heldOutIds } = await import(new URL("../server/lib/twin/split.js", import.meta.url));
const { computeSpeechstyle } = await import(new URL("../server/lib/twin/speechstyle.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin || "colin";
const dir = path.join(ROOT, args.dir || `data/twins/${twinId}/videos`);
const chunkTarget = Number(args.chunk) || 2800;

const consent = await requireConsent(twinId);
console.log(`twin ${twinId} (${consent.subject}) — importing video transcripts from ${path.relative(ROOT, dir)}`);

const existing = await listEntries(twinId);
const alreadyImported = new Set(existing.flatMap((e) => ((e.tags || []).includes("youtube") ? e.tags : [])));

const metas = [];
for (const name of (await readdir(dir)).filter((n) => n.endsWith(".json")).sort()) {
  const meta = JSON.parse(await readFile(path.join(dir, name), "utf8"));
  try {
    meta.transcript = await readFile(path.join(dir, `${meta.id}.txt`), "utf8");
    metas.push(meta);
  } catch {
    console.warn(`[${meta.id}] no transcript yet — skipped`);
  }
}
console.log(`${metas.length} transcribed videos found`);

function chunkText(text) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const chunks = [];
  let current = [];
  let size = 0;
  for (const line of lines) {
    current.push(line);
    size += line.length;
    if (size >= chunkTarget) {
      chunks.push(current.join(" "));
      current = [];
      size = 0;
    }
  }
  if (current.length) chunks.push(current.join(" "));
  return chunks;
}

const held = await heldOutIds(twinId);
let imported = 0;
const videoTexts = [];
for (const meta of metas) {
  videoTexts.push(meta.transcript.split("\n").join(" "));
  if (alreadyImported.has(meta.id)) {
    console.log(`[${meta.id}] already in the journal — skip`);
    continue;
  }
  const chunks = chunkText(meta.transcript);
  const minutes = meta.duration ? `${Math.round(meta.duration / 60)} min, ` : "";
  for (let i = 0; i < chunks.length; i++) {
    await addEntry(
      twinId,
      {
        promptId: "free:video",
        question: `Training video: "${meta.title}" (${minutes}YouTube ${meta.id}, public — his spoken words, transcribed verbatim locally; TEACHING REGISTER, part ${i + 1}/${chunks.length})`,
        transcript: chunks[i].slice(0, 20000),
        modality: "voice",
        tags: ["imported", "teaching-register", "youtube", meta.id],
      },
      held,
    );
    imported++;
  }
  console.log(`[${meta.id}] "${meta.title}": ${chunks.length} entries`);
}
console.log(`imported ${imported} teaching-register entries`);

// Teaching-register speechstyle: the same mechanical extractor, fed ONLY the
// video transcripts (one pseudo-entry per video so pet-phrase spread means
// "appears across videos"), written to its own file.
const style = computeSpeechstyle(videoTexts.map((t) => ({ modality: "voice", transcript: t })));
if (style) {
  style.register = "teaching (public training videos; conversational speechstyle.json excludes these entries)";
  style.videos = metas.map((m) => m.id);
  await writeFile(path.join(journalDir(twinId), "speechstyle-teaching.json"), JSON.stringify(style, null, 2) + "\n", "utf8");
  console.log(`speechstyle-teaching.json: ${style.words} words, fillers/100w ${style.fillers.per100Words}, ${style.petPhrases.length} pet phrases`);
}
