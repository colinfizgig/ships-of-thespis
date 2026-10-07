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

// SCOPE: studio text can only reach a protected file by CHANGING it, so
// the scan covers protected files that differ from the branch point (the
// merge-base with literary-twin) or are untracked. A full scan of unchanged
// files cannot tell a leak from a stock phrase the file always had: the
// first local run "found" "the air is thick with the scent of" in 16
// character scenario files untouched since the branch was cut. --full scans
// everything and reports such matches as pre-existing, never as failures.
// The self-test override (STUDIO_GUARD_PROTECTED) always scans in full.
const FULL = process.argv.includes("--full");
let changed = null; // null = scan everything
if (!process.env.STUDIO_GUARD_PROTECTED) {
  try {
    const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" });
    const base = git("merge-base", "HEAD", "literary-twin").trim();
    const dirs = PROTECTED.map((d) => d.split(path.sep).join("/"));
    const list = [
      ...git("diff", "--name-only", base, "--", ...dirs).split(/\r?\n/),
      ...git("ls-files", "--others", "--exclude-standard", "--", ...dirs).split(/\r?\n/),
    ].filter(Boolean);
    changed = new Set(list.map((f) => path.resolve(ROOT, f)));
  } catch {
    changed = null; // no git or no base: fall back to a full scan
  }
}

// One pass per file: slide an N-word window and look each window up in the
// set. (A substring search per gram per file was quadratic: nine games'
// 56,000 grams against characters/ ran for minutes.)
const violations = [];
const preexisting = [];
let scanned = 0;
if (grams.size) {
  for (const dir of PROTECTED) {
    for (const file of await walk(path.resolve(ROOT, dir))) {
      if (!/\.(md|json|txt|ink|js|mjs)$/.test(file)) continue;
      const inScope = changed === null || changed.has(file);
      if (!inScope && !FULL) continue;
      scanned += 1;
      const words = normalise(await readFile(file, "utf8")).split(" ").filter(Boolean);
      for (let i = 0; i + N <= words.length; i++) {
        const gram = words.slice(i, i + N).join(" ");
        if (grams.has(gram)) { (inScope ? violations : preexisting).push({ file: path.relative(ROOT, file), gram }); break; }
      }
    }
  }
}
console.log(`scanned ${scanned} protected file(s) ${changed === null ? "(full scan)" : FULL ? "(full scan; unchanged files reported, not failed)" : `changed since the branch point (${changed.size} changed or new)`}`);
for (const p of preexisting) console.log(`  pre-existing shared phrase (file unchanged since the branch point, not a leak): ${p.file}: "${p.gram}"`);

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
