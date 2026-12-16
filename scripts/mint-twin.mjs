// Mint an existing twin from its journal, end to end, from the command line.
//
//   node scripts/mint-twin.mjs --twin <id> --plan
//   node scripts/mint-twin.mjs --twin <id> --notes-file <path>
//   node scripts/mint-twin.mjs --twin <id> --resume [--from <step>] [--stop-after <step>]
//   node scripts/mint-twin.mjs --twin <id> --draft <draftId> --finalize
//
// Runs IN-PROCESS: it calls the wizard's own route handlers
// (server/routes/wizard.js) with stand-in req/res objects, so the draft,
// its artifacts, the seat gate and the cloud-mint routing are exactly the
// server's — no server needs to be running, and no server has to be
// restarted to receive the API key. The key reaches this process only
// through its own environment (ANTHROPIC_API_KEY; CLAUDE.md rule 23).
//
// Which model runs is decided by the twin's consent.json, never by this
// script: a twin whose consent carries the owner's corpus.cloudMint flag
// mints on that model through the API; any other twin mints on the active
// local provider exactly as the wizard does.
//
// Steps run in STEP_ORDER (evidence, outline, manifest, persona, psyche,
// anchor, world, variables, scenarios); artifacts are saved where the wizard
// saves them (data/drafts/<draftId>/). The draft id is remembered in
// data/eval/<twin>/mint-cli.json so --resume picks it up. Nothing is written
// into characters/<twin>/ unless --finalize is given; then the files the
// commit will overwrite are first copied to data/eval/<twin>/pre-finalize-<stamp>/.
//
// Output is status and token counts only: never journal text, never model text.
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The server libs resolve characters/ and data/ from process.cwd() at import.
process.chdir(ROOT);

function parseArgs(argv) {
  const out = { flags: new Set(), values: {} };
  const valued = new Set(["--twin", "--notes-file", "--draft", "--from", "--stop-after"]);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (valued.has(arg)) {
      out.values[arg.slice(2)] = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--")) {
      out.flags.add(arg.slice(2));
    } else {
      throw new Error(`unexpected argument: ${arg}`);
    }
  }
  return out;
}

const USAGE = "usage: node scripts/mint-twin.mjs --twin <id> [--plan] [--notes-file <path>] [--resume | --draft <id>] [--from <step>] [--stop-after <step>] [--finalize]";

const args = parseArgs(process.argv.slice(2));
const twinId = args.values.twin || "";
if (!twinId || args.flags.has("help")) {
  console.log(USAGE);
  process.exit(twinId ? 0 : 2);
}

const { handleStartDraft, handleRunStep, handleGetDraft, handleCommitDraft, journalScanSources } = await import("../server/routes/wizard.js");
const { TWIN_ID_PATTERN, cloudMintFlag, cloudMintProvider, readConsent, twinRequiresLocal } = await import("../server/lib/twin/consent.js");
const { planScan } = await import("../server/lib/textscan.js");
const { MINT_FLOORS, MINT_EFFORT, mintLogPath } = await import("../server/lib/mint-call.js");
const { stepsFor } = await import("../server/wizard/steps.js");

if (!TWIN_ID_PATTERN.test(twinId)) throw new Error(`invalid twin id: ${twinId}`);
const EVAL_DIR = path.join(ROOT, "data", "eval", twinId);
const CLI_STATE = path.join(EVAL_DIR, "mint-cli.json");
const LOG = mintLogPath(twinId);

// ---------------------------------------------------------------- helpers

async function call(handler, { params = {}, body = {} } = {}) {
  const res = {
    statusCode: 200,
    payload: undefined,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(value) { this.payload = value; return this; },
  };
  await handler({ params, body }, res);
  if (res.statusCode >= 400) {
    throw Object.assign(new Error(res.payload?.error || `failed (${res.statusCode})`), { reason: res.payload?.reason || "", status: res.statusCode });
  }
  return res.payload;
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

async function logSize() {
  try {
    return (await stat(LOG)).size;
  } catch {
    return 0;
  }
}

/** Sum the mint-log lines written since byte `offset`. */
async function usageSince(offset) {
  let text = "";
  try {
    text = (await readFile(LOG)).subarray(offset).toString("utf8");
  } catch {
    return null;
  }
  const lines = text.split("\n").filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
  if (!lines.length) return null;
  const sum = { calls: lines.length, retries: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, models: new Set(), stops: {} };
  for (const line of lines) {
    if (line.retry > 0) sum.retries += 1;
    sum.input += line.usage?.input_tokens || 0;
    sum.output += line.usage?.output_tokens || 0;
    sum.cacheRead += line.usage?.cache_read_input_tokens || 0;
    sum.cacheWrite += line.usage?.cache_creation_input_tokens || 0;
    if (line.model) sum.models.add(line.model);
    const stop = line.stop_reason || (line.error ? "error" : "none");
    sum.stops[stop] = (sum.stops[stop] || 0) + 1;
  }
  return sum;
}

function usageLine(sum) {
  if (!sum) return "";
  const stops = Object.entries(sum.stops).map(([k, v]) => `${k}×${v}`).join(" ");
  return ` | ${sum.calls} API call${sum.calls === 1 ? "" : "s"}${sum.retries ? ` (${sum.retries} retry)` : ""}, in ${sum.input} / out ${sum.output} tokens${sum.cacheRead || sum.cacheWrite ? `, cache r${sum.cacheRead}/w${sum.cacheWrite}` : ""}, ${[...sum.models].join(",") || "model ?"}, stop ${stops}`;
}

// ---------------------------------------------------------------- preflight

const consent = await readConsent(twinId);
if (!consent) throw new Error(`characters/${twinId}/consent.json not found: not a twin`);
const flag = cloudMintFlag(consent);
const living = twinRequiresLocal(consent);
let seat = "local (the active voice provider in Settings, as the wizard resolves it)";
let keyProblem = "";
if (flag && !living) {
  try {
    cloudMintProvider(consent, { twinId });
  } catch (error) {
    keyProblem = error.message;
  }
  seat = `CLOUD: ${flag.model} via the Anthropic API (owner flag decided ${flag.decided}); effort ${MINT_EFFORT}; max_tokens floors scan ${MINT_FLOORS.scan}, step ${MINT_FLOORS.step}, repair ${MINT_FLOORS.repair}; no fallback model`;
}
console.log(`[mint] twin ${twinId}: scan + wizard steps run on ${seat}`);
if (flag && !living) console.log(`[mint] every API call is logged (metadata only) to ${path.relative(ROOT, LOG)}`);

const { sources } = await journalScanSources(twinId);
const plan = planScan({ sources, aliases: [consent.subject, consent.subject.split(/\s+/)[0]].filter((a, i, arr) => a && arr.indexOf(a) === i) });
const chars = sources.reduce((n, s) => n + s.text.length, 0);
const headed = sources.some((s) => Array.isArray(s.passages));
console.log(`[mint] journal: ${sources.length} source(s), ${chars} characters, ${plan.allHits.length} passages${headed ? " (provenance headers on every passage)" : ""} -> ${plan.batches.length} extract batches`);
console.log(`[mint] expected model calls: ${plan.batches.length} scan + 8 wizard steps = ${plan.batches.length + 8} (plus a repair call for any unparseable JSON, plus at most one retry per starved call)`);
if (keyProblem) console.error(`[mint] ${keyProblem}`);
if (args.flags.has("plan")) process.exit(0);
if (keyProblem) process.exit(2);

// ---------------------------------------------------------------- the draft

const cliState = await readJson(CLI_STATE, {});
let draftId = args.values.draft || (args.flags.has("resume") ? cliState.draftId : "");
if (args.flags.has("resume") && !draftId) {
  console.error(`[mint] nothing to resume for ${twinId} (no open draft in ${path.relative(ROOT, CLI_STATE)}); start without --resume`);
  process.exit(2);
}
let draft;
if (draftId) {
  ({ draft } = await call(handleGetDraft, { params: { draftId } }));
  if (draft.mode !== "twin" || draft.twin?.id !== twinId) throw new Error(`draft ${draftId} is not a twin draft for ${twinId}`);
  console.log(`[mint] resuming draft ${draftId} (completed: ${draft.completed.join(", ") || "none"})`);
  if (args.values["notes-file"]) console.log("[mint] note: --notes-file is ignored on resume (operator notes were fixed when the draft started)");
} else {
  let notes = "";
  if (args.values["notes-file"]) notes = (await readFile(path.resolve(args.values["notes-file"]), "utf8")).trim();
  ({ draft } = await call(handleStartDraft, { body: { mode: "twin", twinId, notes } }));
  draftId = draft.id;
  console.log(`[mint] started draft ${draftId}${notes ? ` with ${notes.length} characters of operator notes` : " with NO operator notes"}`);
}
await mkdir(EVAL_DIR, { recursive: true });
await writeFile(CLI_STATE, JSON.stringify({ ...cliState, twinId, draftId, updatedAt: new Date().toISOString() }, null, 2) + "\n", "utf8");

// ---------------------------------------------------------------- the steps

const steps = stepsFor(draft);
const from = args.values.from;
const stopAfter = args.values["stop-after"];
for (const name of [from, stopAfter]) if (name && !steps.includes(name)) throw new Error(`unknown step "${name}" (steps: ${steps.join(", ")})`);
const startAt = from ? steps.indexOf(from) : Math.max(0, steps.findIndex((s) => !draft.completed.includes(s)));
const allDone = !from && steps.every((s) => draft.completed.includes(s));
const draftDir = path.join(ROOT, "data", "drafts", draftId);

if (!allDone) {
  for (let i = startAt; i < steps.length; i++) {
    const step = steps[i];
    const started = Date.now();
    const offset = await logSize();
    let result;
    try {
      result = await call(handleRunStep, { params: { draftId }, body: { step } });
    } catch (error) {
      const sum = await usageSince(offset);
      console.error(`[mint] ${step} FAILED${error.reason ? ` [${error.reason}]` : ""}: ${error.message}${usageLine(sum)}`);
      console.error(`[mint] resume with: node scripts/mint-twin.mjs --twin ${twinId} --resume --from ${step}`);
      process.exit(1);
    }
    const sum = await usageSince(offset);
    const secs = Math.round((Date.now() - started) / 1000);
    const warn = (result.warnings || []).length ? ` — warnings: ${result.warnings.join("; ")}` : "";
    if (step === "evidence") {
      // The HTTP reply is cut to 300 notes; count the stored artifact.
      const stored = await readJson(path.join(draftDir, "evidence.json"), {});
      const notes = Array.isArray(stored.evidence) ? stored.evidence : [];
      const tagged = notes.filter((n) => n && n.from).length;
      console.log(`[mint] evidence: ${notes.length} notes${tagged ? ` (${tagged} tied to an entry)` : ""}, ${(stored.quotes || []).length} quotes (${secs}s)${warn}${usageLine(sum)}`);
      if (!notes.length) {
        console.error("[mint] the scan found no evidence; stopping");
        process.exit(1);
      }
    } else if (result.artifact === null) {
      console.error(`[mint] ${step}: unparseable output even after repair (${secs}s)${usageLine(sum)}. Raw text: ${path.relative(ROOT, path.join(draftDir, `${step}.raw.txt`))}`);
      console.error(`[mint] fix it by hand (PUT /api/wizard/${draftId}/artifact) or rerun: node scripts/mint-twin.mjs --twin ${twinId} --resume --from ${step}`);
      process.exit(1);
    } else {
      console.log(`[mint] ${step} done (${secs}s)${result.repaired ? " [JSON repaired]" : ""}${warn}${usageLine(sum)}`);
    }
    if (stopAfter && step === stopAfter) {
      console.log(`[mint] stopped after ${step}; resume with --resume`);
      process.exit(0);
    }
  }
}

// ---------------------------------------------------------------- finalize

({ draft } = await call(handleGetDraft, { params: { draftId } }));
const missing = steps.filter((s) => !draft.completed.includes(s));
if (missing.length) {
  console.log(`[mint] draft incomplete (missing: ${missing.join(", ")})`);
  process.exit(1);
}
if (!args.flags.has("finalize")) {
  console.log(`[mint] all steps done. Artifacts: ${path.relative(ROOT, draftDir)}. Nothing was written to characters/${twinId}/.`);
  console.log(`[mint] to write the character: node scripts/mint-twin.mjs --twin ${twinId} --resume --finalize`);
  process.exit(0);
}

// The files handleCommitDraft writes (or overwrites) in characters/<twin>/.
const a = draft.artifacts;
const targets = ["manifest.json", "prompt.md", "anchor.json", "world.json", "variables.json"];
if (a.psyche) targets.push("psyche.json");
if (a.evidence && !a.evidence.skipped && Array.isArray(a.evidence.evidence) && a.evidence.evidence.length) targets.push("dossier.json");
if (a.engine && typeof a.engine === "object") targets.push("engine.json");
for (const scenario of a.scenarios?.scenarios || []) if (/^[a-z0-9][a-z0-9-]*$/.test(scenario.id || "")) targets.push(path.join("scenarios", `${scenario.id}.json`));
const charDir = path.join(ROOT, "characters", twinId);
const backupDir = path.join(EVAL_DIR, `pre-finalize-${new Date().toISOString().replace(/[:.]/g, "-")}`);
let backedUp = 0;
for (const rel of targets) {
  const src = path.join(charDir, rel);
  try {
    await stat(src);
  } catch {
    continue;
  }
  await mkdir(path.dirname(path.join(backupDir, rel)), { recursive: true });
  await copyFile(src, path.join(backupDir, rel));
  backedUp += 1;
}
if (backedUp) console.log(`[mint] backed up ${backedUp} existing file(s) to ${path.relative(ROOT, backupDir)}`);
const committed = await call(handleCommitDraft, { params: { draftId }, body: {} });
console.log(`[mint] finalized into characters/${committed.id}/: ${targets.join(", ")}`);
console.log("[mint] untouched: consent.json, claims.json, witness/, journal/, and any other existing file. The draft folder was removed by the commit.");
await writeFile(CLI_STATE, JSON.stringify({ ...cliState, twinId, draftId: null, finalizedDraft: draftId, finalizedAt: new Date().toISOString() }, null, 2) + "\n", "utf8");
