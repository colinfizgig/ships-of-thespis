#!/usr/bin/env node
// Run a character's evaluation probes against the running server and print a
// scored table with the delta from the previous run.
//
//   npm run eval -- victor
//   npm run eval -- eliza-romance-of-lust --set trait_fear=80 --label "fear 80"
//   npm run eval -- creature --probe touch,violence --server http://localhost:3000
import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { formatRun, runEvaluation } from "../lib/evaluate.js";

const args = process.argv.slice(2);
if (!args.length || args.includes("--help")) {
  console.log(`usage: npm run eval -- <character-id> [--set var=value ...] [--probe id,id] [--held-out] [--label text] [--server url]`);
  process.exit(args.length ? 0 : 1);
}
const figureId = args[0];
const values = {};
let probeIds = null;
let heldOut = false;
let label = "";
let serverUrl = `http://localhost:${process.env.PORT || 3000}`;
for (let i = 1; i < args.length; i++) {
  const arg = args[i];
  const next = () => args[++i];
  if (arg === "--set") {
    const [key, raw] = String(next() || "").split("=");
    if (!key) continue;
    let value = raw;
    if (raw === "true") value = true;
    else if (raw === "false") value = false;
    else if (raw !== undefined && raw !== "" && !Number.isNaN(Number(raw))) value = Number(raw);
    values[key] = value;
  } else if (arg === "--probe") probeIds = String(next() || "").split(",").map((s) => s.trim()).filter(Boolean);
  else if (arg === "--held-out") heldOut = true;
  else if (arg === "--label") label = String(next() || "");
  else if (arg === "--server") serverUrl = String(next() || serverUrl);
}

// --held-out: run exactly the frozen eval set — the held-out generic probes
// plus this character's own ho-* probes (docs/study/probe-freeze.json).
if (heldOut) {
  const freeze = JSON.parse(await readFile(path.join(process.cwd(), "docs", "study", "probe-freeze.json"), "utf8"));
  probeIds = [...freeze.heldOutGeneric, ...(freeze.perCharacter[figureId] || [])];
}

try {
  await fetch(`${serverUrl}/api/status`);
} catch {
  console.error(`The figures server is not reachable at ${serverUrl}. Start it first (npm run serve).`);
  process.exit(1);
}

const run = await runEvaluation({
  figureId,
  values,
  probeIds,
  label,
  serverUrl,
  onEvent: (event) => {
    if (event.type === "start") console.log(`Running ${event.probes.length} probes · voice ${event.voice} · judge ${event.judge}`);
    if (event.type === "probe_start") process.stdout.write(`  ${event.title || event.probe} … `);
    if (event.type === "probe_done") console.log(event.result.error ? `error: ${event.result.error}` : `${event.result.average?.toFixed(2) ?? "—"}${event.result.delta != null ? ` (${event.result.delta > 0 ? "+" : ""}${event.result.delta.toFixed(2)})` : ""}`);
  },
});
console.log("");
console.log(formatRun(run));
console.log(`\nsaved data/eval/${figureId}/${run.id}.json`);
