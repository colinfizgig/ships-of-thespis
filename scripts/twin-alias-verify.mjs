// Verify the twin alias layer end to end, without touching git state:
//   1. No decoy alias occurs naturally in the corpus (a natural occurrence
//      would corrupt on smudge — the round trip catches it, this names it).
//   2. clean(text) contains no real term from the dictionary.
//   3. smudge(clean(text)) === text for every filtered file (lossless).
// Exits non-zero on any failure. Run after editing the dictionary.
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";

const TWIN = "colin";
const ROOT = process.cwd();
const DICTIONARY = path.join(ROOT, "data", "twins", TWIN, "aliases.json");
const FILTERED = [`characters/${TWIN}`, `worlds/${TWIN}-life`];

const dict = JSON.parse(await readFile(DICTIONARY, "utf8"));
const pairs = [];
for (const event of dict.events || []) for (const swap of event.swaps || []) pairs.push({ real: swap.real, alias: swap.alias, whole: false });
for (const group of ["people", "employers", "places"]) for (const [real, alias] of Object.entries(dict[group] || {})) pairs.push({ real, alias, whole: true });
const triggers = (dict.triggers || []).map((t) => t.toLowerCase());

function run(mode, input) {
  return execFileSync("node", [path.join(ROOT, "scripts", "twin-alias-filter.mjs"), mode], { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

const files = execFileSync("git", ["ls-files", ...FILTERED], { encoding: "utf8" }).split("\n").filter(Boolean);
let failures = 0;
const flag = (msg) => { failures++; console.error("FAIL:", msg); };

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Same JSON-escape-aware boundary as the filter: plain \b misses `...\nKevin`.
const wholeWord = (s) => new RegExp(`(?<=^|[^A-Za-z0-9]|\\\\[ntr])${esc(s)}(?=$|[^A-Za-z0-9])`);

for (const file of files) {
  const original = await readFile(path.join(ROOT, file), "utf8");
  for (const pair of pairs) {
    if (pair.whole && wholeWord(pair.alias).test(original)) flag(`${file}: decoy "${pair.alias}" occurs naturally — pick a different alias`);
  }
  const cleaned = run("clean", original);
  for (const pair of pairs) {
    if (pair.whole ? wholeWord(pair.real).test(cleaned) : cleaned.includes(pair.real)) flag(`${file}: real term "${pair.real}" survives clean`);
  }
  const lower = cleaned.toLowerCase();
  for (const trigger of triggers) {
    if (lower.includes(trigger)) flag(`${file}: trigger "${trigger}" survives clean — an unmapped phrasing of a flagged event`);
  }
  if (run("smudge", cleaned) !== original) flag(`${file}: smudge(clean(x)) !== x — aliasing is not lossless here`);
}

console.log(`${files.length} files checked against ${pairs.length} mappings — ${failures ? `${failures} FAILURES` : "all clean, lossless"}`);
process.exit(failures ? 1 : 0);
