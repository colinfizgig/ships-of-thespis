// Compare two witness replays of the same frozen probe set, target by target.
// No model. Refuses when the two summaries replayed different frozen sets.
//
//   node scripts/witness-replay-diff.mjs <summaryA.json> <summaryB.json>
//
// Per frozen target: A's verdict vs B's ("very-him", "not-him", "mixed" when
// one reply drew both, "—" for no verdict). A target whose group failed, went
// unjudged, or could not be mapped in either replay is "unavailable", never
// counted as a change.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function classify(a, b) {
  if (a === b) return "unchanged";
  if (b === "very-him" && (a === "not-him" || a === "mixed")) return "flipped to very-him";
  if (b === "not-him" && (a === "very-him" || a === "mixed")) return "flipped to not-him";
  if (!a && b) return "gained a verdict";
  if (a && !b) return "lost a verdict";
  return "other change"; // a single verdict became mixed
}

export function diffSummaries(A, B) {
  if (!A?.targetsSha256 || A.targetsSha256 !== B?.targetsSha256) {
    throw Object.assign(new Error(`different frozen sets: A ${A?.targetsSha256} vs B ${B?.targetsSha256} — a diff needs the identical probe set`), { code: "sha-mismatch" });
  }
  const ids = [...new Set([...Object.keys(A.targets || {}), ...Object.keys(B.targets || {})])];
  const rows = [];
  const totals = { unchanged: 0, "flipped to very-him": 0, "flipped to not-him": 0, "gained a verdict": 0, "lost a verdict": 0, "other change": 0, unavailable: 0 };
  for (const id of ids) {
    const a = A.targets?.[id];
    const b = B.targets?.[id];
    const ok = a?.status === "judged" && b?.status === "judged";
    const change = ok ? classify(a.verdict || null, b.verdict || null) : "unavailable";
    totals[change] += 1;
    rows.push({ id, group: a?.group ?? b?.group, a: ok ? a.verdict || null : `(${a?.status || "absent"})`, b: ok ? b.verdict || null : `(${b?.status || "absent"})`, change });
  }
  return { rows, totals };
}

async function main() {
  const [fileA, fileB] = process.argv.slice(2);
  if (!fileA || !fileB) {
    console.error("usage: witness-replay-diff.mjs <summaryA.json> <summaryB.json>");
    process.exit(2);
  }
  const A = JSON.parse(await readFile(path.resolve(fileA), "utf8"));
  const B = JSON.parse(await readFile(path.resolve(fileB), "utf8"));
  let result;
  try {
    result = diffSummaries(A, B);
  } catch (error) {
    console.error(`refused: ${error.message}`);
    process.exit(1);
  }
  const fmt = (v) => (v === null ? "—" : v);
  console.log(`A: ${fileA} (spec ${A.specVersion}, voice ${A.voiceModel}, embedder ${A.embedder}, judge ${A.judge})`);
  console.log(`B: ${fileB} (spec ${B.specVersion}, voice ${B.voiceModel}, embedder ${B.embedder}, judge ${B.judge})`);
  if (A.voiceModel !== B.voiceModel || A.embedder !== B.embedder || A.judge !== B.judge) console.log("WARNING: the two replays ran on different instruments (voice model, embedder, or judge differ).");
  console.log("");
  const width = Math.max(10, ...result.rows.map((r) => r.id.length));
  for (const r of result.rows) {
    const mark = r.change === "unchanged" ? " " : r.change === "unavailable" ? "?" : "*";
    console.log(`${mark} g${r.group} ${r.id.padEnd(width)}  ${String(fmt(r.a)).padEnd(12)} → ${String(fmt(r.b)).padEnd(12)}  ${r.change}`);
  }
  console.log("\ntotals:");
  for (const [k, v] of Object.entries(result.totals)) console.log(`  ${k}: ${v}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
