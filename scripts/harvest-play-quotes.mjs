// Fill dossier voice samples for play-based characters. The scan's quote
// verifier requires quotation marks around dialogue, which plays don't have —
// but a play's speech prefixes make attribution perfectly mechanical, so we
// harvest verbatim lines directly from the text.
//   node scripts/harvest-play-quotes.mjs --character lady-macbeth
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const RESOURCES = path.join(process.cwd(), "resources");
const MAX_QUOTE_CHARS = 200;
const TARGET = 18;

const CONFIGS = {
  "nora-helmer": { file: "A dolls house.txt", prefixes: ["NORA"] },
  antigone: { file: "Plays of Sophocles_Antigone.txt", prefixes: ["ANTIGONE"], lastTitleMarker: "ANTIGONE" },
  "lady-macbeth": { file: "Complete works of Shakespeare.txt", prefixes: ["LADY MACBETH"], slice: ["THE TRAGEDY OF MACBETH", "MEASURE FOR MEASURE"] },
  beatrice: { file: "Complete works of Shakespeare.txt", prefixes: ["BEATRICE"], slice: ["MUCH ADO ABOUT NOTHING", "THE TRAGEDY OF OTHELLO, THE MOOR OF VENICE"] },
  rosalind: { file: "Complete works of Shakespeare.txt", prefixes: ["ROSALIND"], slice: ["AS YOU LIKE IT", "THE COMEDY OF ERRORS"] },
  cleopatra: { file: "Complete works of Shakespeare.txt", prefixes: ["CLEOPATRA"], slice: ["THE TRAGEDY OF ANTONY AND CLEOPATRA", "AS YOU LIKE IT"] },
  emilia: { file: "Complete works of Shakespeare.txt", prefixes: ["EMILIA"], slice: ["THE TRAGEDY OF OTHELLO, THE MOOR OF VENICE", "PERICLES, PRINCE OF TYRE"] },
};

function sliceLines(lines, [from, to]) {
  const find = (title, after) => {
    for (let i = after; i < lines.length; i++) if (lines[i].trim() === title && !lines[i].startsWith(" ")) return i;
    return -1;
  };
  const start = find(from, 100);
  const end = find(to, start + 1);
  if (start < 0 || end < 0) throw new Error(`slice not found: ${from} → ${to}`);
  return lines.slice(start, end);
}

// The Sophocles volume holds three plays; the character's own play is the one
// under the LAST standalone occurrence of its title line.
function sliceFromLastTitle(lines, title) {
  let start = -1;
  for (let i = 100; i < lines.length; i++) if (lines[i].trim() === title) start = i;
  if (start < 0) throw new Error(`title not found: ${title}`);
  return lines.slice(start);
}

const cleanLine = (line) =>
  line
    .replace(/_?\[[^\]]*\]_?\.?/g, " ") // stage directions
    .replace(/_/g, "")
    .replace(/\s+/g, " ")
    .trim();

function harvest(lines, prefixes) {
  const isPrefix = (line) => /^[A-Z][A-Z .'’&-]{1,40}\.$/.test(line.trim());
  const wanted = new Set(prefixes.map((p) => `${p.toUpperCase()}.`));
  const speeches = [];
  let current = null;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (isPrefix(trimmed)) {
      if (current?.text.trim()) speeches.push(current.text.trim());
      current = wanted.has(trimmed.toUpperCase()) ? { text: "" } : null;
      continue;
    }
    if (!current) continue;
    if (!trimmed) {
      if (current.text.trim()) speeches.push(current.text.trim());
      current = null;
      continue;
    }
    const cleaned = cleanLine(trimmed);
    if (cleaned) current.text += (current.text ? " " : "") + cleaned;
  }
  if (current?.text.trim()) speeches.push(current.text.trim());
  return speeches;
}

function pick(speeches) {
  const usable = speeches.filter((s) => s.length >= 40 && s.length <= MAX_QUOTE_CHARS && !/[\[\]]/.test(s));
  if (usable.length <= TARGET) return usable;
  const picked = [];
  for (let i = 0; i < TARGET; i++) picked.push(usable[Math.floor((i * (usable.length - 1)) / (TARGET - 1))]);
  return [...new Set(picked)];
}

async function run(id) {
  const config = CONFIGS[id];
  if (!config) throw new Error(`no play config for: ${id}`);
  const raw = await readFile(path.join(RESOURCES, config.file), "utf8");
  let lines = raw.split(/\r?\n/);
  if (config.slice) lines = sliceLines(lines, config.slice);
  if (config.lastTitleMarker) lines = sliceFromLastTitle(lines, config.lastTitleMarker);
  const speeches = harvest(lines, config.prefixes);
  const quotes = pick(speeches);
  if (!quotes.length) throw new Error(`no usable speeches found for ${id}`);

  const dossierPath = path.join(process.cwd(), "characters", id, "dossier.json");
  const dossier = JSON.parse(await readFile(dossierPath, "utf8"));
  const existing = Array.isArray(dossier.quotes) ? dossier.quotes : [];
  dossier.quotes = [...new Set([...existing, ...quotes])];
  await writeFile(dossierPath, JSON.stringify(dossier, null, 2) + "\n", "utf8");
  console.log(`[${id}] ${speeches.length} speeches found, ${quotes.length} harvested (dossier now ${dossier.quotes.length} quotes)`);
}

const args = process.argv.slice(2);
const idFlag = args.indexOf("--character");
const one = idFlag >= 0 ? args[idFlag + 1] : "";
for (const id of one ? [one] : Object.keys(CONFIGS)) {
  try {
    await run(id);
  } catch (error) {
    console.log(`[${id}] skipped: ${error.message}`);
  }
}
