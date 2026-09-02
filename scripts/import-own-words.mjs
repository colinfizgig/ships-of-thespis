// Import a historical subject's own writings into a twin journal as entries.
// The corpus becomes ordinary journal entries (modality "typed", tagged
// "imported") so the whole twin pipeline — scan, mint, absorb — reads it as
// first-person own-words, exactly like a living subject's answers.
//
//   node scripts/import-own-words.mjs --twin marcus --file resources/Meditations.txt \
//     --title "Meditations" --from 32622 --to 353129 --chunk 3000
//
// --from/--to slice the file (byte offsets) to skip editor introductions and
// appendices — only the subject's own words belong in an own-words corpus.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { addEntry } = await import(new URL("../server/lib/twin/journal.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { heldOutIds } = await import(new URL("../server/lib/twin/split.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin;
const file = args.file;
const title = args.title || path.basename(file || "");
const chunkTarget = Number(args.chunk) || 3000;
if (!twinId || !file) {
  console.error("usage: import-own-words.mjs --twin <id> --file <text> [--title t] [--from off] [--to off] [--chunk chars]");
  process.exit(2);
}

const consent = await requireConsent(twinId);
console.log(`twin ${twinId} (${consent.subject}, relation ${consent.relation}) — importing "${title}"`);

let text = await readFile(path.join(ROOT, file), "utf8");
const from = args.from ? Number(args.from) : 0;
const to = args.to ? Number(args.to) : text.length;
text = text.slice(from, to).replace(/\r\n/g, "\n");

// Chunk on paragraph boundaries, grouped toward the target size; a heading
// line (ALL CAPS, short) starts a new chunk so books/sections stay separable.
const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
const chunks = [];
let current = [];
let size = 0;
const flush = () => {
  if (current.length) chunks.push(current.join("\n\n"));
  current = [];
  size = 0;
};
for (const paragraph of paragraphs) {
  const heading = /^[A-Z][A-Z .'\-]{2,60}$/.test(paragraph.split("\n")[0]) && paragraph.length < 80;
  if (heading || size + paragraph.length > chunkTarget * 1.4) flush();
  current.push(paragraph);
  size += paragraph.length;
  if (size >= chunkTarget) flush();
}
flush();

const held = await heldOutIds(twinId);
let section = title;
let imported = 0;
for (const chunk of chunks) {
  const firstLine = chunk.split("\n")[0].trim();
  if (/^[A-Z][A-Z .'\-]{2,60}$/.test(firstLine) && firstLine.length < 70) section = `${title} — ${firstLine.replace(/\s+/g, " ")}`;
  await addEntry(
    twinId,
    {
      promptId: "free:imported",
      question: `${section} (imported, own words)`,
      transcript: chunk.slice(0, 20000),
      modality: "typed",
      tags: ["imported", "own-words"],
    },
    held,
  );
  imported++;
  if (imported % 25 === 0) console.log(`  ${imported}/${chunks.length} entries…`);
}
console.log(`imported ${imported} entries into characters/${twinId}/journal/`);
