// Build the Shakespeare twin corpus: subject four, the first historical twin
// WITHOUT a diary. His own words survive in three kinds only, and the
// importer takes exactly those:
//
//   1. The Sonnets (1609 quarto) and the two short poems printed with or near
//      them (A Lover's Complaint, The Phoenix and the Turtle) — verse, in a
//      lyric first person whose relation to the man is CONTESTED (see the
//      claims register). Tagged "verse-register" so the conversational
//      speechstyle report ignores them (a twin that talks in sonnets is the
//      false note).
//   2. The two dedications to the Earl of Southampton (Venus and Adonis 1593,
//      Lucrece 1594) — the only unambiguous first-person prose in his voice.
//   3. His sworn deposition in Belott v. Mountjoy (Court of Requests, 11 May
//      1612) — his answers as the clerk recorded them, exact about what he
//      remembers and what he does not.
//
// The plays are his WORK, not his speech: they are not imported as own words
// (the base model knows the canon; the spec fixes what existed by the
// boundary). Everything dated after mid-February 1613 — the Blackfriars
// gatehouse, the Globe fire, Welcombe, the will — is never imported; the
// post-boundary documents live in resources/shakespeare-heldout/ as the
// benchmark's ground truth.
//
// Sources: resources/Complete works of Shakespeare.txt (Gutenberg #100, the
// public-domain Moby text) and the deposition as printed in Tucker Brooke's
// Shakespeare of Stratford (Yale, 1926; public domain), already assembled
// into characters/shakespeare/witness/brooke-documentary-record.md.
//
//   node scripts/import-shakespeare.mjs --twin shakespeare
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { addEntry } = await import(new URL("../server/lib/twin/journal.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { heldOutIds } = await import(new URL("../server/lib/twin/split.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin || "shakespeare";

const consent = await requireConsent(twinId);
console.log(`twin ${twinId} (${consent.subject}, relation ${consent.relation})`);

const works = (await readFile(path.join(ROOT, "resources", "Complete works of Shakespeare.txt"), "utf8")).replace(/\r\n/g, "\n");
const witness = (await readFile(path.join(ROOT, "characters", twinId, "witness", "brooke-documentary-record.md"), "utf8")).replace(/\r\n/g, "\n");

// Body headings in the Gutenberg text sit at column 0; the table of contents
// indents them, so "\nHEADING\n" finds the body, never the contents line.
const between = (text, from, to, fromIndex = 0) => {
  const a = text.indexOf(from, fromIndex);
  if (a < 0) throw new Error(`marker not found: ${JSON.stringify(from)}`);
  const b = text.indexOf(to, a + from.length);
  if (b < 0) throw new Error(`end marker not found: ${JSON.stringify(to)}`);
  return { text: text.slice(a + from.length, b), end: b };
};
const tidy = (t) => t.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

// --- 1. The Sonnets: numbered 1..154, each number on its own indented line.
const sonnetsBlock = between(works, "\nTHE SONNETS\n", "\nTHE END\n").text;
const sonnets = [];
const numRe = /^\s{4,}(\d{1,3})\s*$/gm;
const marks = [];
let m;
while ((m = numRe.exec(sonnetsBlock))) marks.push({ n: Number(m[1]), start: m.index, bodyStart: m.index + m[0].length });
for (let i = 0; i < marks.length; i++) {
  const body = sonnetsBlock.slice(marks[i].bodyStart, i + 1 < marks.length ? marks[i + 1].start : sonnetsBlock.length);
  sonnets.push({ n: marks[i].n, text: tidy(body) });
}
if (sonnets.length !== 154 || sonnets.some((s, i) => s.n !== i + 1)) throw new Error(`sonnet parse failed: ${sonnets.length} found`);
for (const s of sonnets) {
  const lines = s.text.split("\n").filter(Boolean).length;
  if (lines < 12 || lines > 15) console.warn(`  sonnet ${s.n}: ${lines} lines`);
}

// --- 2. The two short poems.
const complaint = tidy(between(works, "\nA LOVER’S COMPLAINT\n", "\nTHE PASSIONATE PILGRIM\n").text);
const phoenix = tidy(between(works, "\nTHE PHOENIX AND THE TURTLE\n", "\nTHE RAPE OF LUCRECE\n").text);

// --- 3. The dedications (the Lucrece dedication precedes THE ARGUMENT; the
// Venus and Adonis dedication precedes the poem's second heading).
const lucreceStart = works.indexOf("\nTHE RAPE OF LUCRECE\n");
const lucreceDedication = tidy(between(works, "\nTO THE RIGHT HONOURABLE\n", "\nTHE ARGUMENT.", lucreceStart).text);
const venusStart = works.indexOf("\nVENUS AND ADONIS\n", lucreceStart);
const venusDedication = tidy(between(works, "\nTO THE RIGHT HONOURABLE\n", "\nVENUS AND ADONIS\n", venusStart).text);
for (const [name, d] of [["Lucrece", lucreceDedication], ["Venus and Adonis", venusDedication]]) {
  if (!/WILLIAM SHAKESPEARE\.?$/.test(d)) throw new Error(`${name} dedication did not end at the signature`);
}

// --- 4. The deposition, as Brooke prints it (section F of record LVI).
const depositionRaw = between(witness, "(F) Shakespeare’s deposition:", "Willm Shakper").text;
const deposition = tidy(depositionRaw) + "\n\nWillm Shakper";
if (!/forty-eight years/.test(deposition)) throw new Error("deposition text not recognised");

// --- Chunking for the longer poems (stanza-preserving).
function chunkText(text, size = 2400) {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let current = [];
  let n = 0;
  for (const p of paragraphs) {
    current.push(p);
    n += p.length;
    if (n >= size) {
      chunks.push(current.join("\n\n"));
      current = [];
      n = 0;
    }
  }
  if (current.length) chunks.push(current.join("\n\n"));
  return chunks;
}

const held = await heldOutIds(twinId);
let imported = 0;
let chars = 0;
const add = async (question, transcript, tags) => {
  await addEntry(twinId, { promptId: "free:imported", question, transcript: transcript.slice(0, 20000), modality: "typed", tags: ["imported", "own-words", ...tags] }, held);
  imported++;
  chars += transcript.length;
};

// Order: prose first (the sound of the man in company), then the verse.
await add(
  "His dedication of Venus and Adonis, 'the first heir of my invention', to Henry Wriothesley, Earl of Southampton (1593; imported, own words, prose)",
  venusDedication,
  ["prose", "dedication", "1593"],
);
await add(
  "His dedication of The Rape of Lucrece to the Earl of Southampton (1594; imported, own words, prose — 'what I have done is yours; what I have to do is yours')",
  lucreceDedication,
  ["prose", "dedication", "1594"],
);
await add(
  "His sworn deposition in the Court of Requests, Belott v. Mountjoy, 11 May 1612 — his answers as the clerk recorded them, about the marriage he was asked to persuade in the Mountjoy house in Silver Street where he lodged (imported, own words under oath, prose)",
  deposition,
  ["prose", "deposition", "sworn", "1612"],
);
for (const s of sonnets) {
  await add(
    `Sonnet ${s.n}, as printed in the 1609 quarto (imported, own words, verse — the speaker is the poet's lyric 'I', whose relation to the man is contested; see the claims register)`,
    s.text,
    ["verse-register", "sonnets", "1609"],
  );
}
const complaintChunks = chunkText(complaint);
for (let i = 0; i < complaintChunks.length; i++) {
  await add(`A Lover's Complaint, part ${i + 1} of ${complaintChunks.length} (printed with the Sonnets, 1609; imported, own words, verse — a narrated complaint, not the poet speaking of himself)`, complaintChunks[i], ["verse-register", "lovers-complaint", "1609"]);
}
await add("The Phoenix and the Turtle (printed in Chester's Love's Martyr, 1601; imported, own words, verse)", phoenix, ["verse-register", "phoenix-and-turtle", "1601"]);

console.log(`imported ${imported} entries, ${chars} chars into characters/${twinId}/journal/ (154 sonnets, ${complaintChunks.length} Complaint parts, 1 Phoenix, 2 dedications, 1 deposition)`);
