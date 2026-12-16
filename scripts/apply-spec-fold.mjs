// Apply a staged spec fold to a twin's package.
//
// A fold is written and COMMITTED as a JSON patch before it is applied, so a
// later measurement (above all a held-out benchmark run between staging and
// applying) can provably not have shaped it. Every op carries its grounding:
// the citable pre-boundary record the change rests on (rule 11).
//
//   node scripts/apply-spec-fold.mjs --fold <file> [--check] [--root <dir>]
//
// --check validates every op against the current files and writes nothing.
// --root reads and writes the twin under <dir>/characters/<twin>/ instead of
// the repo's own, so a fold chain can be proved on a scratch copy.
//
// Fold file:
//   { twin, fromVersion, toVersion, note,
//     ops: [ { file: "psyche.json", path: "temperament.underThreat", set: <value>, grounding },
//            { file: "psyche.json", path: "stances.known.Cyril and Vyvyan", set: <value>, grounding },
//            { file: "anchor.json", path: "invariants", replace: <old string>, with: <new string>, grounding },
//            { file: "anchor.json", path: "trueChronologyInvariant", append: [<strings>], grounding },
//            { file: "prompt.md", find: <exact text>, with: <new text>, grounding } ] }
//
// JSON paths are dot-separated; a segment may contain spaces. `replace`
// swaps one array element that equals the old string exactly. Markdown `find`
// must occur exactly once.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const token = process.argv[i];
  if (!token.startsWith("--")) continue;
  const next = process.argv[i + 1];
  if (next && !next.startsWith("--")) { args[token.slice(2)] = next; i++; } else args[token.slice(2)] = true;
}
if (!args.fold) throw new Error("usage: apply-spec-fold.mjs --fold <file> [--check] [--root <dir>]");
const check = args.check === true;
if (args.root === true) throw new Error("--root needs a directory");
const twinRoot = args.root ? path.resolve(args.root) : ROOT;

const fold = JSON.parse(await readFile(path.resolve(ROOT, args.fold), "utf8"));
if (!/^[a-z0-9-]+$/.test(fold.twin || "")) throw new Error("fold has no valid twin id");
const dir = path.join(twinRoot, "characters", fold.twin);

const manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
const current = manifest.twin?.specVersion;
if (current !== fold.fromVersion) throw new Error(`twin is at ${current}, fold expects ${fold.fromVersion}`);

const files = new Map();
const load = async (name) => {
  if (!files.has(name)) {
    const raw = await readFile(path.join(dir, name), "utf8");
    files.set(name, name.endsWith(".json") ? JSON.parse(raw) : raw);
  }
  return files.get(name);
};

const walk = (obj, dotted) => {
  const parts = dotted.split(".");
  const key = parts.pop();
  let node = obj;
  for (const p of parts) {
    if (node[p] === undefined || typeof node[p] !== "object") throw new Error(`path ${dotted}: no object at "${p}"`);
    node = node[p];
  }
  return { node, key };
};

const problems = [];
for (const [i, op] of fold.ops.entries()) {
  const label = `op ${i + 1} (${op.file}${op.path ? ` ${op.path}` : ""})`;
  if (!op.grounding) problems.push(`${label}: no grounding`);
  const doc = await load(op.file);
  try {
    if (op.file.endsWith(".md")) {
      // Fold files are written with \n; a package file may be CRLF.
      const eol = doc.includes("\r\n") ? (s) => s.replace(/\r?\n/g, "\r\n") : (s) => s;
      const find = eol(op.find);
      const count = doc.split(find).length - 1;
      if (count !== 1) throw new Error(`find text occurs ${count} times, expected 1`);
      files.set(op.file, doc.replace(find, () => eol(op.with)));
    } else if ("set" in op) {
      const { node, key } = walk(doc, op.path);
      node[key] = op.set;
    } else if ("replace" in op) {
      const { node, key } = walk(doc, op.path);
      const arr = node[key];
      if (!Array.isArray(arr)) throw new Error("replace target is not an array");
      const at = arr.indexOf(op.replace);
      if (at < 0) throw new Error("replace: old element not found exactly");
      arr[at] = op.with;
    } else if ("append" in op) {
      const { node, key } = walk(doc, op.path);
      if (!Array.isArray(node[key])) throw new Error("append target is not an array");
      node[key].push(...op.append);
    } else {
      throw new Error("op has no set / replace / append / find");
    }
  } catch (error) {
    problems.push(`${label}: ${error.message}`);
  }
}

if (problems.length) {
  console.error(`fold ${fold.fromVersion} → ${fold.toVersion}: ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`fold ${fold.fromVersion} → ${fold.toVersion}: ${fold.ops.length} op(s) valid against ${args.root ? dir : `characters/${fold.twin}/`}`);
if (check) process.exit(0);

for (const [name, doc] of files) {
  await writeFile(path.join(dir, name), name.endsWith(".json") ? JSON.stringify(doc, null, 1) + "\n" : doc, "utf8");
}
manifest.twin.specVersion = fold.toVersion;
manifest.twin.specUpdatedAt = new Date().toISOString();
await writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n", "utf8");
console.log(`applied; manifest stamped ${fold.toVersion}`);
