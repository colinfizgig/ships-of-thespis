// Voice-ceiling comparison: same twin, same character sheet, same frozen
// questions — only the model that SPEAKS the character changes. Spec and
// status log: docs/experiments/voice-ceiling.md.
//
//   node scripts/voice-ceiling.mjs --twin marcus --sets 1
//   node scripts/voice-ceiling.mjs --twin marcus --sets 3 --dir <same outDir>   (resumes; finished runs are skipped)
//
// Arms (default all three):
//   local   the settings' own local voice (gemma4:26b) — the paper's condition
//   sonnet  claude-sonnet-5-5 speaks; director/appraisal stay on the local model
//   opus    claude-opus-5-5 speaks;   director/appraisal stay on the local model
//   opus-directed  claude-opus-5-5 speaks AND directs (no local model in the round)
// Seats held constant: --interrogator (default claude-sonnet-5, the battery's
// own) drafts each probe set ONCE and asks the follow-ups; --judge (default
// claude-fable-5-2) files the cited verdicts. A different judge from the
// battery's Opus 5 means these rates compare ACROSS ARMS HERE, never with the
// report's earlier numbers.
// Noise floor (rule 31): the local arm replays probe set 1 once more.
//
// Needs: the API server on :3000 RESTARTED after the providers.js change, with
// ANTHROPIC_API_KEY in its environment and in this shell's (rule 23); Ollama up.
// The driver edits data/settings.json per arm and ALWAYS restores it.
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = "http://localhost:3000";
const SETTINGS_PATH = path.join(ROOT, "data", "settings.json");
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];

const twinId = args.twin || "marcus";
const sets = Math.max(1, Number(args.sets) || 1);
const targets = String(Number(args.targets) || 6);
const judge = args.judge || "claude-fable-5-2";
const interrogator = args.interrogator || "claude-sonnet-5";
const replayFloor = args.replay !== "0";
const ALL_ARMS = {
  local: { label: "local voice (settings as they stand)", model: null },
  sonnet: { label: "Sonnet 5.5 voice", model: "claude-sonnet-5-5" },
  opus: { label: "Opus 5.5 voice", model: "claude-opus-5-5" },
  // The whole pipeline on the frontier: Opus speaks AND takes the structural
  // seats. Against `opus`, the difference is the director's share.
  "sonnet-directed": { label: "Sonnet 5.5 voice + Sonnet 5.5 director/appraisal", model: "claude-sonnet-5-5", frontierDirector: true },
  "opus-directed": { label: "Opus 5.5 voice + Opus 5.5 director/appraisal", model: "claude-opus-5-5", frontierDirector: true },
};
const armIds = (args.arms || "local,sonnet,opus,opus-directed").split(",").map((s) => s.trim()).filter((id) => ALL_ARMS[id]);
if (!armIds.length) {
  console.error(`--arms matched nothing; arms: ${Object.keys(ALL_ARMS).join(", ")}`);
  process.exit(2);
}
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set in this shell (CLAUDE.md rule 23). Nothing was run.");
  process.exit(2);
}

const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
const outDir = args.dir ? path.resolve(ROOT, args.dir) : path.join(ROOT, "data", "eval", twinId, `voice-ceiling-${stamp}`);
await mkdir(outDir, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

const originalSettingsText = await readFile(SETTINGS_PATH, "utf8");
const original = JSON.parse(originalSettingsText);
const localModel = original.local?.model;
const localContext = original.local?.contextTokens || 8192;
if (!localModel || !["ollama", "lmstudio", "auto"].includes(original.provider)) {
  console.error(`settings.json must name a local voice model (found provider=${original.provider}, model=${localModel}). Nothing was run.`);
  process.exit(2);
}
let restored = false;
const restore = async () => {
  if (restored) return;
  restored = true;
  await writeFile(SETTINGS_PATH, originalSettingsText, "utf8");
};
process.on("SIGINT", async () => { await restore(); console.error("\ninterrupted — settings.json restored"); process.exit(130); });

// Frontier arm: the frontier model takes the VOICE; everything structural
// (director, appraisal, review, ledger) is pinned to the same local model at
// the same context size the local arm uses, so only the speaking call moves.
const settingsFor = (arm) => arm.model
  ? { ...original, provider: "anthropic", anthropic: { model: arm.model, contextTokens: localContext, thinkingHeadroom: 8000 }, utility: arm.frontierDirector ? { ...(original.utility || {}), enabled: false } : { ...(original.utility || {}), enabled: true, provider: original.provider === "auto" ? "ollama" : original.provider, model: localModel, contextTokens: localContext } }
  : original;

async function status(refresh = false) {
  const response = await fetch(`${SERVER}/api/status${refresh ? "?refresh=1" : ""}`);
  if (!response.ok) throw new Error(`status ${response.status}`);
  return response.json();
}
async function warm() {
  try {
    const baseUrl = (original.local?.baseUrl || "http://localhost:11434").replace(/\/$/, "");
    await fetch(`${baseUrl}/api/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: localModel, prompt: "warm", stream: false, keep_alive: "45m", options: { num_predict: 1 } }) });
  } catch (error) {
    log(`  warm-up skipped: ${String(error?.message || error).slice(0, 120)}`);
  }
}

try {
  await status();
} catch (error) {
  console.error(`The API server is not answering on ${SERVER} (${error.message}). Start it (CLAUDE.md rule 26) and re-run. Nothing was run.`);
  process.exit(2);
}

const manifest = JSON.parse(await readFile(path.join(ROOT, "characters", twinId, "manifest.json"), "utf8"));
const specVersion = manifest.twin?.specVersion || null;
log(`voice ceiling: ${twinId} ${specVersion || ""} · arms ${armIds.join(", ")} · ${sets} probe set(s) × ${targets} targets · interrogator ${interrogator} · judge ${judge}`);
log(`→ ${outDir}`);

const plan = [];
for (let set = 1; set <= sets; set++) for (const id of armIds) plan.push({ arm: id, set, name: `${id}-set${set}` });
if (replayFloor && armIds.includes("local")) plan.push({ arm: "local", set: 1, name: "local-set1-replay" });

const results = [];
try {
  for (const step of plan) {
    const arm = ALL_ARMS[step.arm];
    const outFile = path.join(outDir, `${step.name}.json`);
    const targetsFile = path.join(outDir, `targets-set${step.set}.json`);
    if (existsSync(outFile)) {
      log(`${step.name}: already done — skipped`);
    } else {
      await writeFile(SETTINGS_PATH, JSON.stringify(settingsFor(arm), null, 2) + "\n", "utf8");
      // Warm first, then ask the server what it resolved. The server finds
      // Ollama with a 2 s probe, and a cold Ollama misses it — so retry with a
      // forced re-discovery before calling the arm failed.
      await warm();
      const wantModel = arm.model || localModel;
      let live = await status(true);
      for (let attempt = 0; attempt < 5 && (live.active?.model !== wantModel || (!arm.frontierDirector && !live.local?.available)); attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 4000));
        live = await status(true);
      }
      if (!arm.frontierDirector && !live.local?.available) {
        results.push({ ...step, error: `the server cannot see a local model server (Ollama on localhost:11434 did not answer its probe) — this arm needs ${localModel}` });
        log(`${step.name}: FAILED before asking anything — ${results.at(-1).error}`);
        continue;
      }
      if (arm.model && !arm.frontierDirector && live.utility?.model !== localModel) {
        results.push({ ...step, error: `structural seats resolved to ${live.utility?.kind}/${live.utility?.model} (${live.utilityError || "no error given"}), wanted ${localModel} — without it the voice model would direct itself and the arm would be mislabelled` });
        log(`${step.name}: FAILED before asking anything — ${results.at(-1).error}`);
        continue;
      }
      if (live.active?.model !== wantModel) {
        results.push({ ...step, error: `server resolved voice ${live.active?.kind}/${live.active?.model}, wanted ${wantModel} — is the server restarted with the new providers.js and the API key?` });
        log(`${step.name}: FAILED before asking anything — ${results.at(-1).error}`);
        continue;
      }
      log(`${step.name}: voice ${live.active.kind}/${live.active.model}${live.utility ? ` · structural seats ${live.utility.kind}/${live.utility.model}` : " · structural seats = the voice model"} · ${existsSync(targetsFile) ? "replaying frozen probe set" : "drafting probe set"} ${step.set} …`);
      try {
        execFileSync(
          "node",
          [path.join(ROOT, "scripts", "witness-interrogator.mjs"), "--twin", twinId, "--targets", targets, "--dry", "1", "--out", outFile, "--interrogator", interrogator, "--judge", judge,
            ...(existsSync(targetsFile) ? ["--targets-file", targetsFile] : ["--targets-out", targetsFile])],
          { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], cwd: ROOT },
        );
        const data = JSON.parse(await readFile(outFile, "utf8"));
        data.voice = `${live.active.kind}/${live.active.model}`;
        data.arm = step.arm;
        data.probeSet = step.set;
        data.specVersion = specVersion;
        await writeFile(outFile, JSON.stringify(data, null, 2) + "\n", "utf8");
      } catch (error) {
        const stderr = String(error?.stderr || "").trim().split("\n").filter(Boolean).slice(-6).join(" | ");
        const detail = stderr ? `${String(error?.message || error).slice(0, 120)} — stderr: ${stderr.slice(-600)}` : String(error?.message || error).slice(0, 300);
        results.push({ ...step, error: detail });
        log(`  → FAILED: ${detail.slice(0, 400)}`);
        continue;
      }
    }
    const data = JSON.parse(await readFile(outFile, "utf8"));
    const notHim = data.verdicts.filter((v) => v.verdict === "not-him").length;
    const veryHim = data.verdicts.filter((v) => v.verdict === "very-him").length;
    results.push({ ...step, voice: data.voice, session: data.session, judge: data.judge, replies: data.replies, veryHim, notHim });
    log(`  → ${data.replies} replies, ${veryHim} very-him, ${notHim} not-him (session ${data.session})`);
  }
} finally {
  await restore();
  log("settings.json restored");
}

const summary = { at: new Date().toISOString(), twin: twinId, specVersion, sets, targets: Number(targets), interrogator, judge, arms: armIds.map((id) => ({ id, ...ALL_ARMS[id], model: ALL_ARMS[id].model || localModel })), results };
await writeFile(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");

console.log("\n=== VOICE CEILING SUMMARY ===");
for (const id of armIds) {
  const rows = results.filter((r) => r.arm === id && !r.error && !r.name.endsWith("-replay"));
  const failed = results.filter((r) => r.arm === id && r.error).length;
  const very = rows.reduce((n, r) => n + r.veryHim, 0);
  const not = rows.reduce((n, r) => n + r.notHim, 0);
  console.log(`${id} (${ALL_ARMS[id].label}): ${rows.length} run(s)${failed ? ` (+${failed} failed)` : ""} · very-him ${very} · not-him ${not} · not-him rate ${very + not ? Math.round((100 * not) / (very + not)) : "–"}% of ${very + not} verdicts`);
}
const replay = results.find((r) => r.name === "local-set1-replay" && !r.error);
const first = results.find((r) => r.name === "local-set1" && !r.error);
if (replay && first) console.log(`noise floor (local, probe set 1, twice): not-him ${first.notHim}/${first.notHim + first.veryHim} then ${replay.notHim}/${replay.notHim + replay.veryHim}`);
console.log(`\nsummary: ${path.join(outDir, "summary.json")}`);
