// Workshop cycle routes: the review-and-performance stages that come AFTER
// the first take — assemble the book, audit the ledger, play it to the house
// (instrument v3), the reading pass, the guard — driven from the screen.
//
// These routes do not reimplement the stages: they spawn the same scripts the
// CLI runs (scripts/workshop-*.mjs), which are the checkpointed, measured
// implementations, and stream their stdout to the screen over SSE. One source
// of truth; the CLI and the screen produce identical artifacts.
//
// INTEGRITY: everything here writes only under data/workshop/ (the scripts
// enforce it; workshop-guard.mjs is itself one of the stages). Stage names
// are a whitelist — nothing from the client reaches a command line except
// validated ids and the patron's note, passed as a single argv entry (no
// shell interpretation).
import { readdir, readFile, rename } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { apiError, noStore, sendApiError } from "../lib/http.js";
import { loadRun } from "../lib/workshop/run.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SAFE_ID = /^[a-z0-9-]{1,60}$/;

function params(req) {
  const twinId = String(req.params.id || "");
  const playId = String(req.params.playId || "");
  if (!SAFE_ID.test(twinId)) throw apiError("Invalid twin id", 400);
  if (!SAFE_ID.test(playId)) throw apiError("Invalid play id", 400);
  return { twinId, playId };
}

/** One stage at a time per play — same discipline as advance(). A rehearsal
 * and a reading interleaved on one run document would fork the conversation. */
const active = new Set();
function acquire(key) {
  if (active.has(key)) throw apiError("A stage is already running on this play — wait for it to finish", 409);
  active.add(key);
  return () => active.delete(key);
}

function sendEvent(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

const dirOf = (twinId, playId) => path.join(ROOT, "data", "workshop", twinId, playId);

/** house-v<N>.json is what the rehearsal writes; house-v<N>i<I>-show<S>.json
 * is a kept showing under instrument I. The current instrument is v3. */
const SHOWING = /^house-v(\d+)i(\d+)-show(\d+)\.json$/;
const FRESH_REPORT = /^house-v(\d+)\.json$/;

async function listHouseFiles(dir) {
  let names = [];
  try { names = await readdir(dir); } catch { /* no dir yet */ }
  return names;
}

/** The kept showings of the LATEST version under the NEWEST instrument
 * present — what a reading should carry as its house findings. Numbers from
 * different instruments are never mixed. */
async function latestShowings(dir) {
  const names = (await listHouseFiles(dir)).filter((n) => SHOWING.test(n));
  const rows = names.map((n) => {
    const m = n.match(SHOWING);
    return { file: n, version: Number(m[1]), instrument: Number(m[2]), show: Number(m[3]) };
  }).filter((r) => r.instrument >= 2);
  if (!rows.length) return [];
  const topInstrument = Math.max(...rows.map((r) => r.instrument));
  const atInstrument = rows.filter((r) => r.instrument === topInstrument);
  const topVersion = Math.max(...atInstrument.map((r) => r.version));
  return atInstrument.filter((r) => r.version === topVersion).sort((a, b) => a.show - b.show).map((r) => r.file);
}

/** After a rehearsal exits, the fresh house-v<N>.json is renamed to the next
 * kept showing slot under its OWN instrument stamp (…i<I>-show<S>.json),
 * exactly as the CLI runs were kept. */
async function keepFreshReport(dir) {
  const names = await listHouseFiles(dir);
  const fresh = names.filter((n) => FRESH_REPORT.test(n));
  if (!fresh.length) return null;
  // The rehearsal writes exactly one per run; if relic v1-instrument files
  // linger (early runs), take the newest by version number.
  const file = fresh.sort((a, b) => Number(b.match(FRESH_REPORT)[1]) - Number(a.match(FRESH_REPORT)[1]))[0];
  const version = Number(file.match(FRESH_REPORT)[1]);
  let instrument = 3;
  try {
    const report = JSON.parse(await readFile(path.join(dir, file), "utf8"));
    const m = String(report.instrument || "").match(/^house-v(\d+)$/);
    if (m) instrument = Number(m[1]);
  } catch { /* keep the default */ }
  const taken = names.map((n) => n.match(SHOWING)).filter(Boolean)
    .filter((m) => Number(m[1]) === version && Number(m[2]) === instrument).map((m) => Number(m[3]));
  const show = (taken.length ? Math.max(...taken) : 0) + 1;
  const kept = `house-v${version}i${instrument}-show${show}.json`;
  await rename(path.join(dir, file), path.join(dir, kept));
  return kept;
}

/** The stages, whitelisted. Each is a script under scripts/, given only
 * validated ids (plus the reading's options). */
function stagePlan(stage, { twinId, playId, options, houseFiles }) {
  const idArgs = ["--twin", twinId, "--play", playId];
  switch (stage) {
    case "assemble": return { script: "workshop-assemble.mjs", args: idArgs };
    case "ledger": return { script: "workshop-ledger.mjs", args: idArgs };
    case "rehearsal": return { script: "workshop-rehearsal.mjs", args: idArgs, keepReport: true };
    case "guard": return { script: "workshop-guard.mjs", args: [] };
    case "reading": {
      const args = [...idArgs];
      if (houseFiles.length) args.push("--house", houseFiles.join(","));
      if (options?.jig) args.push("--jig");
      if (options?.insist) args.push("--insist");
      const patron = typeof options?.patron === "string" ? options.patron.trim().slice(0, 2000) : "";
      if (patron) args.push("--patron", patron);
      return { script: "workshop-reading.mjs", args };
    }
    default: throw apiError("Unknown stage", 400);
  }
}

/** Run one stage as a child process, streaming each stdout/stderr line as an
 * SSE event. The client aborting the request kills the child (the reading
 * checkpoints; a killed rehearsal just loses that showing). */
export async function handleRunStage(req, res) {
  let release = null;
  let child = null;
  try {
    const { twinId, playId } = params(req);
    const stage = String(req.body?.stage || "");
    const options = req.body?.options || {};
    release = acquire(`${twinId}/${playId}`);
    const run = await loadRun(ROOT, twinId, playId);
    if (!run) throw apiError("No such play", 404);
    const dir = dirOf(twinId, playId);
    const houseFiles = stage === "reading" ? await latestShowings(dir) : [];
    const plan = stagePlan(stage, { twinId, playId, options, houseFiles });
    if (stage === "reading" && !process.env.ANTHROPIC_API_KEY) {
      throw apiError("The reading needs ANTHROPIC_API_KEY in the server's environment (the scrivener seat)", 409);
    }

    noStore(res);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    sendEvent(res, { type: "start", stage, script: plan.script, house: houseFiles });

    child = spawn(process.execPath, [path.join(ROOT, "scripts", plan.script), ...plan.args], {
      cwd: ROOT,
      env: process.env,
      windowsHide: true,
    });
    let buffer = "";
    const onChunk = (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (line.trim()) sendEvent(res, { type: "line", text: line.slice(0, 500) });
      }
    };
    child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);
    req.on("close", () => { if (child && child.exitCode === null) child.kill(); });

    const code = await new Promise((resolve) => child.on("close", resolve));
    if (buffer.trim()) sendEvent(res, { type: "line", text: buffer.slice(0, 500) });
    let kept = null;
    if (code === 0 && plan.keepReport) {
      kept = await keepFreshReport(dir);
      if (kept) sendEvent(res, { type: "line", text: `showing kept as ${kept}` });
    }
    sendEvent(res, { type: "done", stage, code, kept });
    res.end();
  } catch (error) {
    if (res.headersSent) {
      sendEvent(res, { type: "error", message: String(error?.message || error) });
      res.end();
    } else {
      sendApiError(res, error);
    }
  } finally {
    if (child && child.exitCode === null) child.kill();
    release?.();
  }
}

/** The house's record for a play: every kept showing (totals + verdicts, so
 * the screen can draw the applause table), plus the assembled versions. */
export async function handleListHouse(req, res) {
  try {
    noStore(res);
    const { twinId, playId } = params(req);
    const dir = dirOf(twinId, playId);
    const names = await listHouseFiles(dir);
    const reports = [];
    for (const file of names.filter((n) => SHOWING.test(n)).sort()) {
      try {
        const d = JSON.parse(await readFile(path.join(dir, file), "utf8"));
        const m = file.match(SHOWING);
        reports.push({
          file,
          version: Number(m[1]),
          instrument: d.instrument || `i${m[2]}`,
          show: Number(m[3]),
          at: d.at || null,
          applause: d.totals?.applause || null,
          wouldPayAgain: d.totals?.wouldPayAgain || null,
          verdicts: (d.verdicts || []).map((v) => ({ persona: v.persona, applause: Boolean(v.applause), yardVerdict: String(v.yardVerdict || "").slice(0, 300) })),
        });
      } catch { /* a malformed report is skipped, not fatal */ }
    }
    const versions = names.filter((n) => /^play(-v\d+)?\.md$/.test(n)).sort();
    const hasLedger = names.includes("ledger.json");
    res.json({ reports, versions, hasLedger });
  } catch (error) {
    sendApiError(res, error);
  }
}
