// What the interrogator and judge seats actually read of a twin's witness
// pile (repo rule 30). Numbers only: no witness text is ever printed.
//
// The seats' reading code is inline in scripts/witness-interrogator.mjs
// (≈ lines 49-58) and scripts/witness-critic.mjs (≈ lines 55-63); both are
// top-level scripts that call models when imported, so it cannot be imported
// here. It is reproduced exactly:
//
//   budget    = frontier seat ? 400000 : 30000
//   names     = (await readdir(characters/<id>/witness)).sort()   // every file, no extension filter
//   perSource = Math.floor(budget / Math.max(1, names.length))
//   text      = await readFile(file, "utf8")                       // a BOM stays, as one char
//   if (text.length > perSource) text = text.slice(0, perSource)    // the HEAD, in UTF-16 units
//
// The unused part of a short file's slot is NOT redistributed.
//
//   node scripts/witness-seat-view.mjs --twin mcluhan-1969 [--budgets 400000,30000] [--json]
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CLOUD_BUDGET = 400000;
export const LOCAL_BUDGET = 30000;

// Bracketed piece separators in combined witness files ("=== [D-001.06 …").
// Only the bracketed ID is reported.
const PIECE = /^=== \[([A-Z]-\d{3}(?:\.\d+)?[a-z]?)/gm;

export function perSourceFor(budget, fileCount) {
  return Math.floor(budget / Math.max(1, fileCount));
}

/** files: [{ name, text }] in any order. Returns the seats' reading, numbers only. */
export function seatView(files, budget) {
  const sorted = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const perSource = perSourceFor(budget, sorted.length);
  const rows = sorted.map(({ name, text }) => {
    const total = text.length;
    const read = Math.min(total, perSource);
    const cut = total > perSource;
    const starts = [...text.matchAll(PIECE)].map((m) => ({ id: m[1], start: m.index }));
    const pieces = starts.map((p, i) => {
      const end = i + 1 < starts.length ? starts[i + 1].start : total;
      const len = end - p.start;
      const got = Math.max(0, Math.min(end, read) - p.start);
      return { id: p.id, start: p.start, chars: len, read: got, pct: len ? Math.round((1000 * got) / len) / 10 : 100 };
    });
    return {
      file: name,
      chars: total,
      read,
      unused: Math.max(0, perSource - total),
      cut,
      cutAt: cut ? perSource : null,
      cutPct: cut ? Math.round((1000 * perSource) / total) / 10 : null,
      pieces,
    };
  });
  return {
    budget,
    files: rows.length,
    perSource,
    readTotal: rows.reduce((s, r) => s + r.read, 0),
    unusedTotal: rows.reduce((s, r) => s + r.unused, 0),
    rows,
  };
}

export async function loadWitness(root, twin) {
  const dir = path.join(root, "characters", twin, "witness");
  const names = (await readdir(dir)).sort();
  return Promise.all(names.map(async (name) => ({ name, text: await readFile(path.join(dir, name), "utf8") })));
}

function render(view) {
  const lines = [`budget ${view.budget}: ${view.files} files, ${view.perSource} per file; read ${view.readTotal}, slot left unused ${view.unusedTotal}`];
  for (const r of view.rows) {
    lines.push(`  ${r.file}: ${r.chars} chars, read ${r.read}${r.cut ? ` — CUT at offset ${r.cutAt} (${r.cutPct}% of the file)` : " — whole"}`);
    for (const p of r.pieces) lines.push(`      piece ${p.id}: offset ${p.start}, ${p.chars} chars, read ${p.read} (${p.pct}%)`);
  }
  return lines.join("\n");
}

async function main() {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) args[argv[i].slice(2)] = true;
    else { args[argv[i].slice(2)] = next; i++; }
  }
  if (!args.twin || !/^[a-z0-9][a-z0-9-]*$/.test(args.twin)) {
    console.error("usage: witness-seat-view.mjs --twin <id> [--budgets 400000,30000] [--json]");
    process.exit(2);
  }
  const budgets = typeof args.budgets === "string" ? args.budgets.split(",").map(Number) : [CLOUD_BUDGET, LOCAL_BUDGET];
  const files = await loadWitness(ROOT, args.twin);
  const views = budgets.map((b) => seatView(files, b));
  if (args.json) console.log(JSON.stringify({ twin: args.twin, views }, null, 2));
  else console.log(`${args.twin}\n${views.map(render).join("\n")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
