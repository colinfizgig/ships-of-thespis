// The data flywheel: every model call and every played round is appended to
// JSONL under data/flywheel/, so ordinary play produces training-grade data.
// Server-only — the demo build never imports this module, so its tee stays
// unregistered there and nothing a demo visitor writes is ever logged.
import { appendFile, mkdir } from "node:fs/promises";
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { setCallTee } from "./providers.js";

const FLYWHEEL_DIR = path.join(process.cwd(), "data", "flywheel");

let enabled = true;
export function setFlywheelEnabled(value) {
  enabled = value !== false;
}
export function flywheelEnabled() {
  return enabled;
}

// Correlation ids (sessionId/roundId) flow to call records via async context,
// so the 19 chatCompletion call sites need no changes beyond a tag.
const trace = new AsyncLocalStorage();
export function runWithTrace(context, fn) {
  return trace.run(context, fn);
}

function fileStamp() {
  return new Date().toISOString().slice(0, 10);
}

async function append(kind, record) {
  if (!enabled) return;
  try {
    await mkdir(FLYWHEEL_DIR, { recursive: true });
    await appendFile(path.join(FLYWHEEL_DIR, `${kind}-${fileStamp()}.jsonl`), `${JSON.stringify(record)}\n`, "utf8");
  } catch (error) {
    console.error("Flywheel append failed", error);
  }
}

/** One record per played round: takes (incl. retracted ones), director
 *  decision, compiled prompts, inner-state movement, final cut. */
export function logRound(record) {
  void append("rounds", { at: new Date().toISOString(), ...record });
}

/** Register the call-level tee: one record per chatCompletion call. */
export function installCallTee() {
  setCallTee((record) => {
    const t = trace.getStore() || {};
    void append("calls", { at: new Date().toISOString(), sessionId: t.sessionId || null, roundId: t.roundId || null, ...record });
  });
}
