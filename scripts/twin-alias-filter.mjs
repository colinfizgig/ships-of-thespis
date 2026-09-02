// Git clean/smudge filter for twin privacy aliasing.
//
//   clean:  real names/events -> aliases   (what gets committed)
//   smudge: aliases -> real                (what the working tree sees)
//
// The dictionary lives at data/twins/<id>/aliases.json — gitignored, local
// only. On a machine without it, `clean` fails loudly (so real names can never
// be committed unaliased) and a fresh clone simply has no filter configured,
// so files stay in their committed, sanitized form: the corpus degrades
// gracefully instead of leaking. Substitutions are word-boundary, applied
// longest-first; events (exact phrases) run before names so phrases that
// contain names map as a unit. `verify` round-trips every filtered file.
//
// Wire-up (once per machine, from the repo root):
//   git config filter.twinalias.clean  "node scripts/twin-alias-filter.mjs clean"
//   git config filter.twinalias.smudge "node scripts/twin-alias-filter.mjs smudge"
//   git config filter.twinalias.required true
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TWIN = "colin";
// Resolve relative to this script, not cwd — git runs filters from odd
// working directories (filter-branch uses a temp rewrite dir).
const DICTIONARY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "twins", TWIN, "aliases.json");

async function loadPairs() {
  const dict = JSON.parse(await readFile(DICTIONARY, "utf8"));
  const pairs = [];
  for (const event of dict.events || []) {
    for (const swap of event.swaps || []) pairs.push({ real: swap.real, alias: swap.alias, whole: false });
  }
  for (const group of ["people", "employers", "places"]) {
    for (const [real, alias] of Object.entries(dict[group] || {})) pairs.push({ real, alias, whole: true });
  }
  return pairs;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Word boundary that also treats JSON escapes (\n, \t, \r) as boundaries —
// plain \b fails on `...\nKevin` because the "n" of the escape is a word char.
function wholeWord(from) {
  const escaped = escapeRegExp(from);
  return new RegExp(`(?<=^|[^A-Za-z0-9]|\\\\[ntr])${escaped}(?=$|[^A-Za-z0-9])`, "g");
}

function substitute(text, pairs, direction) {
  // Longest source first, per direction, so long event spans substitute before
  // the shorter name pairs can break them ("Acme Studios" before
  // "Acme", a whole event phrase before the names inside it).
  const ordered = [...pairs].sort((a, b) => {
    const [fa, fb] = direction === "clean" ? [a.real, b.real] : [a.alias, b.alias];
    return fb.length - fa.length;
  });
  let out = text;
  for (const pair of ordered) {
    const [from, to] = direction === "clean" ? [pair.real, pair.alias] : [pair.alias, pair.real];
    const pattern = pair.whole ? wholeWord(from) : new RegExp(escapeRegExp(from), "g");
    out = out.replace(pattern, to);
  }
  return out;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

const mode = process.argv[2];
if (!["clean", "smudge"].includes(mode)) {
  console.error("usage: twin-alias-filter.mjs clean|smudge  (git filter; reads stdin)");
  process.exit(2);
}

let pairs;
try {
  pairs = await loadPairs();
} catch (error) {
  if (mode === "smudge") {
    // No dictionary: pass committed (sanitized) content through untouched.
    process.stdout.write(await readStdin());
    process.exit(0);
  }
  // No dictionary on clean = refuse to stage: never commit real names bare.
  console.error(`twin-alias-filter: cannot read ${DICTIONARY} — refusing to clean (${error.message})`);
  process.exit(1);
}

process.stdout.write(substitute(await readStdin(), pairs, mode));
