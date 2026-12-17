// Tokens by seat for a measurement run, with the cached share and an estimated
// cost (with caching, and what the same tokens would have cost uncached).
// Counts only: no prompt or reply text is read or printed.
//
//   node scripts/usage-report.mjs <replay-or-battery-folder | summary.json | smoke.json | critic-out.json> [--json]
//
// Reads, by shape:
//   replay summary.json   groups[].usage
//   battery summary.json  results[].usage
//   twin-smoke output     results[].usage
//   critic --out file     usage
// Prices come from server/lib/model-prices.js (the one price table).
// A run recorded before usage accounting existed has no usage fields: the
// report says so instead of printing zeros as if they were measured.
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mergeUsage, promptTokens } from "../server/lib/usage.js";
import { PRICES, PRICES_SOURCE, costOf } from "../server/lib/model-prices.js";

/** The by-seat usage of one run file, whatever its shape; null when it records none. */
export function collectUsage(json) {
  if (!json || typeof json !== "object") return null;
  const list = Array.isArray(json.groups) ? json.groups : Array.isArray(json.results) ? json.results : null;
  if (list) {
    const records = list.map((x) => x?.usage).filter((u) => u && typeof u === "object");
    return records.length ? mergeUsage(...records) : null;
  }
  return json.usage && typeof json.usage === "object" ? mergeUsage(json.usage) : null;
}

/** One row per seat plus a total row. Pure arithmetic over the counts and the price table. */
export function reportRows(bySeat, table = PRICES) {
  const rows = [];
  const total = { seat: "TOTAL", model: "", calls: 0, prompt: 0, input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, cost: 0, uncachedCost: 0, unpriced: [] };
  for (const [seat, e] of Object.entries(bySeat || {}).sort(([a], [b]) => a.localeCompare(b))) {
    const prompt = promptTokens(e);
    const cost = costOf(e, table);
    const row = {
      seat,
      model: e.model || "?",
      calls: e.calls || 0,
      prompt,
      input: e.input || 0,
      cacheWrite5m: e.cacheWrite5m || 0,
      cacheWrite1h: e.cacheWrite1h || 0,
      cacheRead: e.cacheRead || 0,
      output: e.output || 0,
      cachedShare: prompt ? (e.cacheRead || 0) / prompt : 0,
      cost: cost ? cost.actual : null,
      uncachedCost: cost ? cost.uncached : null,
    };
    rows.push(row);
    for (const k of ["calls", "prompt", "input", "cacheWrite5m", "cacheWrite1h", "cacheRead", "output"]) total[k] += row[k];
    if (cost) { total.cost += cost.actual; total.uncachedCost += cost.uncached; } else total.unpriced.push(seat);
  }
  total.cachedShare = total.prompt ? total.cacheRead / total.prompt : 0;
  rows.push(total);
  return rows;
}

const pct = (x) => `${(100 * x).toFixed(1)}%`;
const usd = (x) => (x === null || x === undefined ? "unpriced" : `$${x.toFixed(4)}`);

export function formatReport(rows) {
  const head = ["seat", "model", "calls", "prompt", "uncached", "write5m", "write1h", "read", "output", "cached", "est. cost", "if uncached"];
  const body = rows.map((r) => [r.seat, r.model, r.calls, r.prompt, r.input, r.cacheWrite5m, r.cacheWrite1h, r.cacheRead, r.output, pct(r.cachedShare), usd(r.cost), usd(r.uncachedCost)].map(String));
  const widths = head.map((h, i) => Math.max(h.length, ...body.map((b) => b[i].length)));
  const line = (cells) => cells.map((c, i) => (i < 2 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join("  ");
  const out = [line(head), line(widths.map((w) => "-".repeat(w))), ...body.map(line)];
  const total = rows[rows.length - 1];
  if (total?.uncachedCost > 0) out.push("", `caching saved an estimated ${usd(total.uncachedCost - total.cost)} (${pct(1 - total.cost / total.uncachedCost)}) on the priced seats`);
  if (total?.unpriced?.length) out.push(`no price row for: ${total.unpriced.join(", ")} (server/lib/model-prices.js)`);
  out.push(`prices: ${PRICES_SOURCE}`);
  return out.join("\n");
}

async function main() {
  const argv = process.argv.slice(2);
  const target = argv.find((a) => !a.startsWith("--"));
  if (!target) {
    console.error("usage: node scripts/usage-report.mjs <replay-or-battery-folder | run json> [--json]");
    process.exit(2);
  }
  const file = (await stat(target)).isDirectory() ? path.join(target, "summary.json") : target;
  const json = JSON.parse(await readFile(file, "utf8"));
  const bySeat = collectUsage(json);
  if (!bySeat || !Object.keys(bySeat).length) {
    console.log(`${file}: no usage recorded (a run from before usage accounting, or one whose seats were all local).`);
    return;
  }
  const rows = reportRows(bySeat);
  if (argv.includes("--json")) console.log(JSON.stringify({ file, rows }, null, 2));
  else console.log(`${file}\n\n${formatReport(rows)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
