// Build the Evelyn twin corpus: subject three, the second dated held-out
// benchmark twin — and the matched pair to Pepys (each man is the other's
// paired witness).
//
// Source: the William Bray edition of Evelyn's diary (Dunne 1901 printing,
// Gutenberg #41218/#42081), already on disk as the Pepys twin's witness
// files. Volume 1 runs 1620(retrospective)-1664, volume 2 from 1665 to the
// end of Evelyn's life. Entries are dated inline ("21st October, 1632.",
// "2d July, 1676.", occasionally month-only "March, 1695."). Everything
// through DECEMBER 1665 becomes own-words journal entries; 1666 is written
// aside as held-out ground truth; everything 1667+ is NEVER imported — the
// twin's vantage is early 1666, before the Fire it cannot know about.
// Bray's editor introduction and Richard Garnett's special introduction are
// extracted from volume 1 as editor-bias witness files. Bracketed matter
// (footnotes, sidenotes, illustrations) is stripped; sampling keeps the
// corpus near a target size while always keeping each month's opening entry.
//
// PROVENANCE CAVEAT (see the claims register): Evelyn's Kalendarium was
// largely written up retrospectively, decades after many of the events —
// even a "1652" entry was penned by an older man. The corpus is still his
// own words about his pre-1666 life, but it is a retrospective self-portrait
// where Pepys's was a nightly one.
//
//   node scripts/import-evelyn.mjs --twin evelyn [--target 480000]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { addEntry } = await import(new URL("../server/lib/twin/journal.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { heldOutIds } = await import(new URL("../server/lib/twin/split.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin || "evelyn";
const target = Number(args.target) || 480000;
const CUTOFF_YEAR = 1666; // strictly before this year is corpus; this year is held out; later years are dropped

const consent = await requireConsent(twinId);
console.log(`twin ${twinId} (${consent.subject}, relation ${consent.relation})`);

const readVol = async (file) => (await readFile(path.join(ROOT, "characters", "pepys", "witness", file), "utf8")).replace(/\r\n/g, "\n");
const vol1 = await readVol("evelyn-diary-v1.md");
const vol2 = await readVol("evelyn-diary-v2.md");

const stripNotes = (text) => text.replace(/\[[^\][]{0,4000}\]/gs, " ").replace(/[ \t]+/g, " ");

// --- Volume 1 structure: Garnett's special introduction, Bray's editor
// introduction, then the diary proper, ending at the transcriber's note.
const cut = (text, from, to) => {
  const a = text.indexOf(from);
  const b = text.indexOf(to, a + from.length);
  if (a < 0 || b < 0) throw new Error(`markers not found: ${JSON.stringify(from)} … ${JSON.stringify(to)}`);
  return text.slice(a + from.length, b);
};
const garnett = cut(vol1, "\nEVELYN'S DIARY\n", "\nEDITOR'S INTRODUCTION");
const bray = cut(vol1, "\nEDITOR'S INTRODUCTION", "\nDIARY OF JOHN EVELYN.").replace(/\n\d{4}-\d{4}\s*$/m, "");
const diary1 = cut(vol1, "\nDIARY OF JOHN EVELYN.", "\nTranscriber's Note");
const diary2 = cut(vol2, "\n4th January, 1665", "\nEND OF THE DIARY.");
const diary = diary1 + "\n\n4th January, 1665" + diary2;

await mkdir(path.join(ROOT, "characters", twinId, "witness"), { recursive: true });
const writeWitness = async (file, header, body) => {
  await writeFile(path.join(ROOT, "characters", twinId, "witness", file), `${header}\n\n${stripNotes(body).trim()}\n`, "utf8");
  console.log(`witness: ${file} (${body.length} chars raw)`);
};
await writeWitness(
  "garnett-introduction.md",
  "# Witness source: Richard Garnett's special introduction (1901 Dunne printing of the Bray edition, public domain)\n\nA Victorian man of letters introducing Evelyn by sustained comparison with Pepys — the decorous museum against the indecorous zoological garden. Editor-bias witness: Garnett's judgments of Evelyn's character (sedate, dignified, comparatively jejune) are a reader's verdicts, not the subject's self-knowledge.",
  garnett,
);
await writeWitness(
  "bray-introduction.md",
  "# Witness source: William Bray's editor's introduction (Bray edition, public domain)\n\nThird-person biographical material ABOUT Evelyn from his first editor — family, estates, public employments, the diary's discovery. Early-nineteenth-century in judgment and selection; Bray also smoothed and abridged the diary text itself (see the claims register).",
  bray,
);

// --- Slice the diary into dated entries. Bray's dates are entry-initial
// paragraph openers: "21st October, 1632." / "2d July, 1676." / "March, 1695."
const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const dateRe = new RegExp(`(?<=\\n\\n|^)\\s{0,3}(?:(\\d{1,2})(?:st|nd|rd|th|d)?\\s+)?(${MONTHS}),?\\s+(1\\d{3})[.,]`, "g");
const marks = [];
let m;
while ((m = dateRe.exec(diary))) marks.push({ month: m[2], year: Number(m[3]), start: m.index });
console.log(`dated entry marks: ${marks.length} (${marks[0]?.month} ${marks[0]?.year} … ${marks.at(-1)?.month} ${marks.at(-1)?.year})`);

// The opening retrospective — birth 1620, family, childhood — precedes the
// first dated entry and is his own words recalled from later life.
const opening = diary.slice(0, marks[0].start);
const entries = marks.map((mark, i) => ({
  month: mark.month,
  year: mark.year,
  text: diary.slice(mark.start, i + 1 < marks.length ? marks[i + 1].start : diary.length),
}));

// Guard the boundary: entry years must be plausible and non-teleporting.
for (const e of entries) if (e.year < 1620 || e.year > 1706) throw new Error(`implausible year ${e.year}`);

// --- Held-out ground truth: the cutoff year, saved aside (public domain;
// used by the benchmark scorer, never by the twin). Later years: dropped.
const heldEntries = entries.filter((e) => e.year === CUTOFF_YEAR);
const droppedEntries = entries.filter((e) => e.year > CUTOFF_YEAR);
const heldText = heldEntries.map((e) => e.text.trim()).join("\n\n");
await mkdir(path.join(ROOT, "resources", `${twinId}-heldout`), { recursive: true });
await writeFile(path.join(ROOT, "resources", `${twinId}-heldout`, `${CUTOFF_YEAR}.txt`), stripNotes(heldText), "utf8");
console.log(`held-out ground truth: ${CUTOFF_YEAR} (${heldEntries.length} entries, ${heldText.length} chars raw) -> resources/${twinId}-heldout/`);
console.log(`dropped (post-${CUTOFF_YEAR}, never imported): ${droppedEntries.length} entries, ${droppedEntries.reduce((n, e) => n + e.text.length, 0)} chars`);

// --- Corpus: the opening retrospective plus every entry before the cutoff,
// grouped by month, chunked, and sampled toward the target size.
const corpusEntries = entries.filter((e) => e.year < CUTOFF_YEAR);
const sections = [];
for (const entry of corpusEntries) {
  const last = sections.at(-1);
  if (last && last.month === entry.month && last.year === entry.year) last.text += "\n\n" + entry.text.trim();
  else sections.push({ month: entry.month, year: entry.year, text: entry.text.trim() });
}
const cleanSections = sections.map((s) => ({ ...s, text: stripNotes(s.text).trim() }));
const openingText = stripNotes(opening).trim();
const total = openingText.length + cleanSections.reduce((n, s) => n + s.text.length, 0);
const keepRatio = Math.min(1, target / total);
console.log(`corpus 1620-${CUTOFF_YEAR - 1}: ${cleanSections.length} month sections + opening, ${total} chars → sampling ratio ${keepRatio.toFixed(2)}`);

function chunkText(text) {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let current = [];
  let size = 0;
  for (const p of paragraphs) {
    current.push(p);
    size += p.length;
    if (size >= 2800) {
      chunks.push(current.join("\n\n"));
      current = [];
      size = 0;
    }
  }
  if (current.length) chunks.push(current.join("\n\n"));
  return chunks;
}

const held = await heldOutIds(twinId);
let imported = 0;
let importedChars = 0;
const importChunks = async (chunks, question, yearTag) => {
  const stride = keepRatio >= 1 ? 1 : Math.max(1, Math.round(1 / keepRatio));
  let kept = 0;
  for (let i = 0; i < chunks.length; i++) {
    if (i !== 0 && i % stride !== 0) continue;
    await addEntry(
      twinId,
      {
        promptId: "free:imported",
        question,
        transcript: chunks[i].slice(0, 20000),
        modality: "typed",
        tags: ["imported", "own-words", "dated", yearTag],
      },
      held,
    );
    imported++;
    kept++;
    importedChars += chunks[i].length;
  }
  return { kept, of: chunks.length };
};

const openingKept = await importChunks(
  chunkText(openingText),
  "Diary, the opening retrospective — his birth at Wotton in 1620, his family, and his childhood, recalled in his own words (imported, dated by recollection)",
  "1620",
);
console.log(`  opening retrospective: kept ${openingKept.kept}/${openingKept.of} chunks`);
for (const section of cleanSections) {
  const result = await importChunks(chunkText(section.text), `Diary, ${section.month} ${section.year} (imported, own words, dated)`, String(section.year));
  console.log(`  ${section.month} ${section.year}: kept ${result.kept}/${result.of} chunks`);
}
console.log(`imported ${imported} entries, ${importedChars} chars into characters/${twinId}/journal/`);
