// Workshop mode CLI — a thin client of the engine in
// server/lib/workshop/run.js, which the routes and the screen also drive.
// See docs/experiments/shakespeare-workshop-mode.md.
//
// A run is a document (data/workshop/<twin>/<play>/run.json). This resumes an
// existing run by default, so a crash or an interrupt costs one step, not the
// whole play.
//
//   node scripts/workshop.mjs --twin shakespeare --play the-glass --pitch <file>
//     [--scenes 1] [--scrivener claude-sonnet-5] [--mode autopilot|guided]
//     [--restart] [--status]
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const providers = await import(new URL("../server/lib/providers.js", import.meta.url));
const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { createRun, loadRun, saveRun, advanceUntilPaused, isWaiting, runDir } = await import(new URL("../server/lib/workshop/run.js", import.meta.url));
const { loadProfile, gateOptsFrom } = await import(new URL("../server/lib/workshop/profile.js", import.meta.url));

// Boolean flags may appear anywhere, so a value is consumed only when the next
// token is not itself a flag. (The naive pairwise parser used elsewhere in
// scripts/ silently mis-pairs when a bare flag precedes a valued one.)
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const token = process.argv[i];
  if (!token.startsWith("--")) continue;
  const next = process.argv[i + 1];
  const key = token.replace(/^--/, "");
  if (next && !next.startsWith("--")) { args[key] = next; i++; } else { args[key] = true; }
}
const flag = (name) => args[name] === true || process.argv.includes(`--${name}`);
const twinId = args.twin || "shakespeare";
const playId = args.play || "untitled";

const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

const consent = await requireConsent(twinId);
if (consent.relation !== "historical") throw new Error("workshop mode is for historical twins only");

let run = flag("restart") ? null : await loadRun(ROOT, twinId, playId);

if (flag("status")) {
  if (!run) { console.log(`no run at data/workshop/${twinId}/${playId}`); process.exit(0); }
  console.log(`${twinId}/${playId}: status ${run.status}, step ${run.cursor.step}, scene ${run.cursor.scene}/${run.limits.scenes}${run.waitingFor ? `, WAITING for ${run.waitingFor}` : ""}`);
  for (const s of run.scenes) console.log(`  scene ${s.n}: ${s.status || "in progress"}, ${s.attempts} draft(s)${s.review ? `, he says ${s.review.verdict}` : ""}`);
  process.exit(0);
}

const settings = await getSettings();
if (!run) {
  if (!args.pitch) throw new Error("no existing run — pass --pitch <file> to start one");
  const pitch = (await readFile(path.resolve(ROOT, args.pitch), "utf8")).trim();
  run = createRun({
    twinId, playId, pitch,
    scrivener: args.scrivener || "claude-sonnet-5",
    mode: args.mode || "autopilot",
    scenes: Number(args.scenes) || 1,
  });
  await saveRun(ROOT, run);
  // --source <file>: the tale the play is drawn from (public domain, or the
  // patron's own prose). Copied beside the run document; the scrivener draws
  // a proportional window of it per scene; the dramaturg is told a written
  // copy exists but is never read the source (his asks stay conversational).
  if (args.source) {
    const { copyFile } = await import("node:fs/promises");
    const sourceText = await readFile(path.resolve(ROOT, args.source), "utf8");
    await copyFile(path.resolve(ROOT, args.source), path.join(runDir(ROOT, twinId, playId), "source.txt"));
    run.source = { file: "source.txt", chars: sourceText.length, from: args.source };
    await saveRun(ROOT, run);
    log(`source: ${args.source} (${Math.round(sourceText.length / 1000)}k chars) → source.txt`);
  }
  log(`new run: ${playId} (${run.limits.scenes} scene(s), ${run.mode})`);
} else {
  log(`resuming ${playId} at step "${run.cursor.step}", scene ${run.cursor.scene}, status ${run.status}`);
}

// The visitor's own words establish the play's domain vocabulary.
const pitchVocabulary = [...new Set(run.pitch.toLowerCase().match(/[a-z']{3,}/g) || [])];

const profile = await loadProfile(ROOT, twinId);
const deps = {
  root: ROOT,
  providers, settings, parseWithRepair,
  pitchVocabulary,
  profile,
  scrivenerProvider: { kind: "anthropic", model: run.scrivener, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 200000, supportsJsonMode: false },
  gateOpts: gateOptsFrom(profile),
};

// Warm the local voice model: Ollama evicts the weights after idle and the
// reload outlives the first request (ECONNRESET on every cold run 1).
try {
  const model = settings?.local?.model;
  if (model) {
    await fetch(`${(settings.local.baseUrl || "http://localhost:11434").replace(/\/$/, "")}/api/generate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, prompt: "warm", stream: false, keep_alive: "45m", options: { num_predict: 1 } }),
    });
    log(`warmed ${model}`);
  }
} catch { log("warm-up skipped"); }

const describe = (event) => {
  const d = event.detail || {};
  switch (event.event) {
    case "vetted": return `he says the story is ${d.verdict}${d.source ? ` (source: ${d.source})` : ""}`;
    case "refused": return `REFUSED — already his: ${d.hisPlay || "(unnamed)"}`;
    case "blocked": return `he asks a question: ${d.question || "(unclear)"}`;
    case "scenario": return `scenario "${d.title || "(untitled)"}" — ${d.parts} parts, ${d.acts} acts, ${d.house}`;
    case "brief": return `scene ${d.scene} brief: ${d.where} — ${(d.onStage || []).join(", ")} — ${d.verseOrProse}, ~${d.lengthLines} lines`;
    case "draft": return `scene ${d.scene} draft ${d.attempt}: plagiarism ${d.gates.plagiarism ? "pass" : "FAIL"} (longest ${d.gates.longestSharedRun}), anachronism ${d.gates.anachronism ? "pass" : `FAIL ${d.gates.flagged.join(", ")}`}, metre ${d.gates.metre}, continuity ${d.gates.continuity ? "pass" : "FAIL"}${d.failures ? ` -> ${d.failures} gate failure(s)` : ""}`;
    case "review": return `scene ${d.scene}: he says ${d.verdict}${d.notes ? ` with ${d.notes} notes` : ""}`;
    case "banked": return `scene ${d.scene} banked after ${d.attempts} draft(s)${d.accepted ? " — accepted by him" : " — open notes"}`;
    case "waiting": return `paused for ${d.waitingFor}`;
    default: return `${event.event} ${JSON.stringify(d).slice(0, 120)}`;
  }
};

await advanceUntilPaused(run, deps, (event) => log(describe(event)));

console.log("\n=== RUN ===");
console.log(`status: ${run.status}${isWaiting(run) ? ` (waiting for ${run.waitingFor})` : ""}`);
for (const s of run.scenes) {
  const gates = s.drafts[s.drafts.length - 1]?.gates;
  console.log(`scene ${s.n}: ${s.attempts} draft(s), ${s.review?.verdict === "accept" ? "accepted by him" : "banked with open notes"}, longest shared run ${gates?.plagiarism?.longest ?? "?"}, metre ${gates?.metre?.skipped || `${gates?.metre?.inBand}/${gates?.metre?.of}`}`);
}
console.log(`\noutput: ${path.join(ROOT, "data", "workshop", twinId, playId)}`);
