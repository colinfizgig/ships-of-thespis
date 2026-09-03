// Build the Pepys twin corpus: the dated held-out benchmark subject.
//
// The diary (Wheatley edition, Gutenberg) is sliced by month header
// ("JANUARY 1659-1660", "APRIL 1660", ... — old-style double years resolve
// to the LATER year). Everything through DECEMBER 1665 becomes own-words
// journal entries, dated in the question line; everything from 1666 onward
// is NEVER imported — the twin's vantage is early 1666, before the Fire it
// cannot know about. The 1666 text is written aside as public ground truth
// for the held-out benchmark, and Wheatley's biographical introduction
// becomes the first witness. Footnotes (bracketed) are stripped; sampling
// keeps the corpus near a target size while always keeping each month's
// opening days.
//
//   node scripts/import-pepys.mjs --twin pepys [--target 480000]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { addEntry } = await import(new URL("../server/lib/twin/journal.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { heldOutIds } = await import(new URL("../server/lib/twin/split.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin || "pepys";
const target = Number(args.target) || 480000;
const CUTOFF_YEAR = 1666; // strictly before this year is corpus; this year+ is held out

const consent = await requireConsent(twinId);
console.log(`twin ${twinId} (${consent.subject}, relation ${consent.relation})`);

let raw = await readFile(path.join(ROOT, "resources", "Pepys Diary Complete.txt"), "utf8");
raw = raw.replace(/\r\n/g, "\n");

// Footnotes: Wheatley's bracketed notes, sometimes long and multi-line.
const stripNotes = (text) => text.replace(/\[[^\][]{0,4000}\]/gs, " ").replace(/[ \t]+/g, " ");

// Month sections.
const MONTHS = "JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER";
const headerRe = new RegExp(`^\\s*(${MONTHS})\\s+(\\d{4})(?:-(\\d{4}))?\\s*$`, "gm");
const sections = [];
let match;
while ((match = headerRe.exec(raw))) {
  sections.push({ month: match[1], year: Number(match[3] || match[2]), start: match.index, headStart: match.index, bodyStart: headerRe.lastIndex });
}
for (let i = 0; i < sections.length; i++) sections[i].end = i + 1 < sections.length ? sections[i + 1].headStart : raw.length;
console.log(`month sections: ${sections.length} (${sections[0]?.month} ${sections[0]?.year} … ${sections.at(-1)?.month} ${sections.at(-1)?.year})`);

// Wheatley's front matter -> witness file.
const frontMatter = stripNotes(raw.slice(0, sections[0].headStart));
await mkdir(path.join(ROOT, "characters", twinId, "witness"), { recursive: true });
await writeFile(
  path.join(ROOT, "characters", twinId, "witness", "wheatley-introduction.md"),
  `# Witness source: H. B. Wheatley's biographical introduction (1893 edition, public domain)\n\nThird-person biographical material ABOUT Pepys from his Victorian editor — career, character, reputation, the diary's discovery and decipherment. Victorian in judgment; see the claims register for the expurgation caveat.\n\n${frontMatter}`,
  "utf8",
);
console.log(`witness: wheatley introduction (${frontMatter.length} chars)`);

// Held-out ground truth: everything in the cutoff year, saved aside (public
// domain; used by the benchmark scorer, never by the twin).
const heldSections = sections.filter((s) => s.year === CUTOFF_YEAR);
const heldText = heldSections.map((s) => raw.slice(s.headStart, s.end)).join("\n\n");
await mkdir(path.join(ROOT, "resources", "pepys-heldout"), { recursive: true });
await writeFile(path.join(ROOT, "resources", "pepys-heldout", `${CUTOFF_YEAR}.txt`), stripNotes(heldText), "utf8");
console.log(`held-out ground truth: ${CUTOFF_YEAR} (${heldText.length} chars raw) -> resources/pepys-heldout/`);

// Corpus months, cleaned and measured.
const corpusSections = sections.filter((s) => s.year < CUTOFF_YEAR).map((s) => ({ ...s, text: stripNotes(raw.slice(s.bodyStart, s.end)).trim() }));
const total = corpusSections.reduce((n, s) => n + s.text.length, 0);
const keepRatio = Math.min(1, target / total);
console.log(`corpus 1660-${CUTOFF_YEAR - 1}: ${corpusSections.length} months, ${total} chars → sampling ratio ${keepRatio.toFixed(2)}`);

// Chunk each month (~2800 chars on paragraph-ish boundaries); always keep the
// month's first chunk, then every k-th to hit the ratio.
function chunkMonth(text) {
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
const monthName = (m) => m.charAt(0) + m.slice(1).toLowerCase();
for (const section of corpusSections) {
  const chunks = chunkMonth(section.text);
  const stride = keepRatio >= 1 ? 1 : Math.max(1, Math.round(1 / keepRatio));
  for (let i = 0; i < chunks.length; i++) {
    if (i !== 0 && i % stride !== 0) continue;
    await addEntry(
      twinId,
      {
        promptId: "free:imported",
        question: `Diary, ${monthName(section.month)} ${section.year} (imported, own words, dated)`,
        transcript: chunks[i].slice(0, 20000),
        modality: "typed",
        tags: ["imported", "own-words", "dated", String(section.year)],
      },
      held,
    );
    imported++;
    importedChars += chunks[i].length;
  }
  console.log(`  ${section.month} ${section.year}: kept ${Math.ceil(chunks.length / stride)}/${chunks.length} chunks`);
}
console.log(`imported ${imported} entries, ${importedChars} chars into characters/${twinId}/journal/`);
