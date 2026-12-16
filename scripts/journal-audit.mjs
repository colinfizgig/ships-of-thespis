#!/usr/bin/env node
// Journal audit (McLuhan spec E2): run the boundary guard over every journal
// entry of a twin. Prints counts by source and by refusal code and the entry
// ids of violations — never transcript or question text. Exits 1 on any
// violation (an entry without provenance is one), 2 on a configuration error
// (no boundary, no routing snapshot, bad arguments), 0 when clean.
//
//   node scripts/journal-audit.mjs --twin <id> [--boundary YYYY-MM-DD] [--routing <path>] [--root <dir>] [--json]
//
// The boundary comes from characters/<id>/manifest.json -> twin.boundary
// unless --boundary is given; a missing boundary is an error, never a pass.
// Routing comes only from resources/<id>/routing.json (or --routing).
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { REPO_ROOT, checkEntry, loadBoundary, loadRouting, parseBoundary } from "./lib/boundary-guard.mjs";

function parseArgs(argv) {
  const args = { twin: null, boundary: null, routing: null, root: REPO_ROOT, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === "--twin") args.twin = next();
    else if (a === "--boundary") args.boundary = next();
    else if (a === "--routing") args.routing = next();
    else if (a === "--root") args.root = path.resolve(next());
    else if (a === "--json") args.json = true;
    else throw new Error(`Unknown argument ${a}`);
  }
  if (!args.twin) throw new Error("--twin <id> is required");
  return args;
}

async function readEntries(root, twin) {
  const dir = path.join(root, "characters", twin, "journal", "entries");
  let names = [];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".json")).sort();
  } catch {
    return { entries: [], unreadable: [] };
  }
  const entries = [];
  const unreadable = [];
  for (const name of names) {
    try {
      entries.push(JSON.parse(await readFile(path.join(dir, name), "utf8")));
    } catch {
      unreadable.push(name);
    }
  }
  return { entries, unreadable };
}

async function main() {
  let args;
  let boundary;
  let boundarySource;
  try {
    args = parseArgs(process.argv.slice(2));
    if (args.boundary) {
      boundary = parseBoundary(args.boundary);
      boundarySource = "--boundary";
    } else {
      boundary = loadBoundary(args.twin, { root: args.root });
      boundarySource = "manifest";
    }
  } catch (err) {
    console.error(`journal-audit: ${err.message}`);
    return 2;
  }

  const { entries, unreadable } = await readEntries(args.root, args.twin);
  const report = { twin: args.twin, boundary, boundarySource, routing: null, entries: entries.length, unreadable, clean: 0, violations: [], bySource: {}, byCode: {}, resolvedBy: {} };

  if (entries.length === 0 && unreadable.length === 0) {
    if (args.json) console.log(JSON.stringify({ ...report, empty: true }, null, 2));
    else console.log(`journal-audit ${args.twin}: the journal is empty (0 entries, 0 violations). Boundary ${boundary} (${boundarySource}).`);
    return 0;
  }

  let routing;
  try {
    routing = loadRouting(args.twin, { root: args.root, file: args.routing });
    report.routing = args.routing || path.join("resources", args.twin, "routing.json");
  } catch (err) {
    console.error(`journal-audit: ${err.message}`);
    return 2;
  }
  if (routing.boundary && parseBoundary(routing.boundary) !== boundary) {
    report.routingBoundaryMismatch = routing.boundary;
  }

  for (const entry of entries) {
    const check = checkEntry(entry.provenance, { boundary, routing });
    const key = check.sourceId || "(none)";
    const s = (report.bySource[key] ||= { entries: 0, chars: 0, violations: 0 });
    s.entries += 1;
    s.chars += typeof entry.transcript === "string" ? entry.transcript.length : 0;
    if (check.resolvedBy) report.resolvedBy[check.resolvedBy] = (report.resolvedBy[check.resolvedBy] || 0) + 1;
    if (check.ok) {
      report.clean += 1;
      continue;
    }
    s.violations += 1;
    for (const r of check.refusals) report.byCode[r.code] = (report.byCode[r.code] || 0) + 1;
    report.violations.push({ id: entry.id, sourceId: check.sourceId, codes: check.refusals.map((r) => r.code) });
  }

  const failed = report.violations.length > 0 || unreadable.length > 0;
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    return failed ? 1 : 0;
  }
  console.log(`journal-audit ${args.twin}: ${entries.length} entries, ${report.clean} clean, ${report.violations.length} in violation. Boundary ${boundary} (${boundarySource}); routing ${report.routing}.`);
  if (report.routingBoundaryMismatch) console.log(`  note: routing snapshot says boundary ${report.routingBoundaryMismatch}, audit used ${boundary}`);
  console.log("By source (entries / chars / violations):");
  for (const [src, s] of Object.entries(report.bySource).sort(([a], [b]) => a.localeCompare(b))) console.log(`  ${src.padEnd(14)} ${String(s.entries).padStart(5)} ${String(s.chars).padStart(9)} ${String(s.violations).padStart(5)}`);
  if (Object.keys(report.resolvedBy).length) console.log(`Id resolution: ${Object.entries(report.resolvedBy).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  if (Object.keys(report.byCode).length) {
    console.log("By refusal code:");
    for (const [code, n] of Object.entries(report.byCode).sort(([a], [b]) => a.localeCompare(b))) console.log(`  ${code.padEnd(22)} ${n}`);
    console.log("Violations (entry id: codes):");
    for (const v of report.violations) console.log(`  ${v.id}: ${v.codes.join(", ")}`);
  }
  if (unreadable.length) console.log(`Unreadable entry files (counted as violations): ${unreadable.join(", ")}`);
  return failed ? 1 : 0;
}

process.exitCode = await main();
