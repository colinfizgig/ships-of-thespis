// The leakage guard. Every fidelity number in docs/report/witness-loop.md
// rests on the twin's corpus being genuinely his; a line of generated verse
// finding its way into characters/ would invalidate the chain as surely as a
// held-out answer would. This fails loudly if any workshop text appears
// anywhere under characters/.
//
// Run it beside scripts/freeze-identities.mjs --check.
//
//   node scripts/workshop-guard.mjs [--twin shakespeare]
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin || "shakespeare";
const N = 8;

const normalise = (t) => String(t).toLowerCase().replace(/[’']/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();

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

const workshopDir = path.join(ROOT, "data", "workshop", twinId);
const workshopFiles = (await walk(workshopDir)).filter((f) => /\.(md|json)$/.test(f));
if (!workshopFiles.length) {
  console.log(`no workshop output for ${twinId} — nothing to check (clean by construction)`);
  process.exit(0);
}

// Collect n-grams from every generated SCENE (the play text itself).
const grams = new Set();
let sceneCount = 0;
for (const file of workshopFiles) {
  if (!/[\\/]scenes[\\/]/.test(file)) continue;
  sceneCount += 1;
  const words = normalise((await readFile(file, "utf8")).replace(/<!--[\s\S]*?-->/g, "")).split(" ").filter(Boolean);
  for (let i = 0; i + N <= words.length; i++) grams.add(words.slice(i, i + N).join(" "));
}
console.log(`workshop: ${sceneCount} generated scenes, ${grams.size} ${N}-grams`);

const characterFiles = await walk(path.join(ROOT, "characters", twinId));
const violations = [];
for (const file of characterFiles) {
  if (!/\.(md|json|txt)$/.test(file)) continue;
  const text = normalise(await readFile(file, "utf8"));
  for (const gram of grams) {
    if (text.includes(gram)) {
      violations.push({ file: path.relative(ROOT, file), gram });
      break;
    }
  }
}

// The workshop directory must also stay outside git.
const { execFileSync } = await import("node:child_process");
let tracked = [];
try {
  tracked = execFileSync("git", ["ls-files", "data/workshop"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
} catch { /* not a repo */ }

if (violations.length || tracked.length) {
  console.error("\nGUARD FAILED");
  for (const v of violations) console.error(`  generated text in ${v.file}: "${v.gram}"`);
  for (const t of tracked) console.error(`  workshop output is tracked by git: ${t}`);
  process.exit(1);
}
console.log(`guard clean: no generated text under characters/${twinId}, nothing tracked by git`);
