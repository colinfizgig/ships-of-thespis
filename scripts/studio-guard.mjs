// The studio leakage guard (spec Part G, rules 1 and 5). Generated games
// must never become exemplars: no 8-gram of studio output may appear in a
// character package, in the studio's own specs and prompts, in the house
// personas, or in the judge rubric. And data/studio/ must stay out of git.
//
// Run after every studio session, beside scripts/workshop-guard.mjs.
//
//   node scripts/studio-guard.mjs
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const N = 8;

// Places a generated game must never reach. server/lib/studio holds the
// designer and pen specs once they exist; scripts/studio holds the house
// personas, the rubric, and the pitch sets.
const PROTECTED = process.env.STUDIO_GUARD_PROTECTED
  ? process.env.STUDIO_GUARD_PROTECTED.split(path.delimiter) // self-test only (studio-g0.mjs)
  : ["characters", "worlds", path.join("server", "lib", "studio"), path.join("scripts", "studio")];

const normalise = (t) => String(t).toLowerCase().replace(/[’']/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
const stripInkComments = (t) => String(t).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

async function walk(dir) {
  const out = [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

// The generated text itself: every .ink file under data/studio, header off.
const generated = (await walk(path.join(ROOT, "data", "studio"))).filter((f) => f.endsWith(".ink"));
const grams = new Set();
for (const file of generated) {
  const words = normalise(stripInkComments(await readFile(file, "utf8"))).split(" ").filter(Boolean);
  for (let i = 0; i + N <= words.length; i++) grams.add(words.slice(i, i + N).join(" "));
}
// A game echoing its own pitch is expected, and the text flowed INTO the
// game, not out of it. Grams that already occur in the studio's inputs (the
// pitches) are not generated text, so they are removed before the scan.
const INPUTS = [path.join("scripts", "studio", "pitches")];
let inputGrams = 0;
for (const dir of INPUTS) {
  for (const file of await walk(path.resolve(ROOT, dir))) {
    if (!/.(txt|md)$/.test(file)) continue;
    const words = normalise(await readFile(file, "utf8")).split(" ").filter(Boolean);
    for (let i = 0; i + N <= words.length; i++) if (grams.delete(words.slice(i, i + N).join(" "))) inputGrams += 1;
  }
}
console.log(`studio: ${generated.length} generated ink files, ${grams.size} ${N}-grams (${inputGrams} echoed from the pitches, excluded)`);

// One pass per protected file: slide an N-word window and look each window
// up in the set. (A substring search per gram per file was quadratic: nine
// games' 56,000 grams against characters/ ran for minutes.)
const violations = [];
if (grams.size) {
  for (const dir of PROTECTED) {
    for (const file of await walk(path.resolve(ROOT, dir))) {
      if (!/.(md|json|txt|ink|js|mjs)$/.test(file)) continue;
      const words = normalise(await readFile(file, "utf8")).split(" ").filter(Boolean);
      for (let i = 0; i + N <= words.length; i++) {
        const gram = words.slice(i, i + N).join(" ");
        if (grams.has(gram)) { violations.push({ file: path.relative(ROOT, file), gram }); break; }
      }
    }
  }
}

let tracked = [];
try {
  tracked = execFileSync("git", ["ls-files", "data/studio"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
} catch { /* not a repo */ }

if (violations.length || tracked.length) {
  console.error("\nSTUDIO GUARD FAILED");
  for (const v of violations) console.error(`  generated text in ${v.file}: "${v.gram}"`);
  for (const t of tracked) console.error(`  studio output is tracked by git: ${t}`);
  process.exit(1);
}
console.log(`guard clean: no generated text in ${PROTECTED.join(", ")}; nothing under data/studio tracked by git`);
