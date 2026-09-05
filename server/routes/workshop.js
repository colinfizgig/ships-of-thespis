// Workshop routes: list plays, read a run, advance it (SSE), and resolve a
// hold. All of these drive the same engine the CLI drives
// (server/lib/workshop/run.js) — one step per advance, so the screen can
// stream progress and a human can intervene between steps.
//
// INTEGRITY: these routes only ever write under data/workshop/. Nothing here
// can touch a character package; see docs/experiments/shakespeare-workshop-mode.md
// and scripts/workshop-guard.mjs.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { apiError, noStore, sendApiError } from "../lib/http.js";
import * as providers from "../lib/providers.js";
import { getSettings } from "../lib/settings.js";
import { parseWithRepair } from "../lib/json-repair.js";
import { requireConsent } from "../lib/twin/consent.js";
import { advance, createRun, isWaiting, loadRun, resolveHold, runDir, saveRun } from "../lib/workshop/run.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const SAFE_ID = /^[a-z0-9-]{1,60}$/;
/** Every route takes its ids from the URL; validate them at the door. The
 * engine's runDir refuses unsafe ids too, but a crafted playId must never get
 * as far as a path join — advance() WRITES where runDir points. */
function params(req, { needPlay = true } = {}) {
  const twinId = String(req.params.id || "");
  const playId = String(req.params.playId || "");
  if (!SAFE_ID.test(twinId)) throw apiError("Invalid twin id", 400);
  if (needPlay && !SAFE_ID.test(playId)) throw apiError("Invalid play id", 400);
  return { twinId, playId };
}

/** One advance (or hold) at a time per play: a double-click on "Carry on", or
 * the CLI and the screen driving the same run, would interleave two loops on
 * one document — duplicated model spend and a forked conversation. */
const active = new Set();
function acquire(key) {
  if (active.has(key)) throw apiError("This play is already being advanced — wait for it to pause", 409);
  active.add(key);
  return () => active.delete(key);
}

function sendEvent(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function depsFor(run) {
  const settings = await getSettings();
  return {
    root: ROOT,
    providers,
    settings,
    parseWithRepair,
    pitchVocabulary: [...new Set(String(run.pitch || "").toLowerCase().match(/[a-z']{3,}/g) || [])],
    scrivenerProvider: {
      kind: "anthropic",
      model: run.scrivener,
      apiKey: process.env.ANTHROPIC_API_KEY || null,
      contextTokens: 200000,
      supportsJsonMode: false,
    },
    gateOpts: {
      canonPath: path.join(ROOT, "resources", "Complete works of Shakespeare.txt"),
      donorDir: path.join(ROOT, "characters", run.twinId, "register-sources"),
      kjvPath: path.join(ROOT, "resources", "kjv.txt"),
      bandsPath: path.join(ROOT, "resources", "metre-bands.json"),
    },
  };
}

/** A run document is large (every draft of every scene). The screen gets a
 * summary by default and asks for a scene's drafts when it wants them. */
function summarise(run) {
  return {
    twinId: run.twinId,
    playId: run.playId,
    title: run.scenario?.title || null,
    house: run.scenario?.house || null,
    status: run.status,
    mode: run.mode,
    cursor: run.cursor,
    waitingFor: run.waitingFor,
    limits: run.limits,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    pitch: run.pitch,
    vet: run.vet ? { verdict: run.vet.verdict, hisPlay: run.vet.hisPlay, source: run.vet.source, prose: run.vet.prose } : null,
    scenario: run.scenario || null,
    establishedCast: run.establishedCast,
    scenes: (run.scenes || []).map((s) => ({
      n: s.n,
      status: s.status || "in progress",
      attempts: s.attempts,
      brief: s.brief || null,
      review: s.review || null,
      openGateFailures: s.openGateFailures || null,
      text: s.text || null,
      gates: s.drafts?.[s.drafts.length - 1]?.gates || null,
      draftCount: s.drafts?.length || 0,
    })),
    log: (run.log || []).slice(-40),
  };
}

export async function handleListPlays(req, res) {
  try {
    noStore(res);
    const { twinId } = params(req, { needPlay: false });
    const base = path.join(ROOT, "data", "workshop", twinId);
    let names = [];
    try {
      names = (await readdir(base, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch { names = []; }
    const plays = [];
    for (const playId of names) {
      const run = await loadRun(ROOT, twinId, playId);
      if (!run) continue;
      plays.push({
        playId,
        title: run.scenario?.title || null,
        status: run.status,
        waitingFor: run.waitingFor,
        scenes: (run.scenes || []).filter((s) => s.status === "banked").length,
        of: run.limits?.scenes ?? null,
        updatedAt: run.updatedAt,
      });
    }
    plays.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    res.json({ plays });
  } catch (error) {
    sendApiError(res, error);
  }
}

export async function handleCreatePlay(req, res) {
  try {
    noStore(res);
    const { twinId } = params(req, { needPlay: false });
    const consent = await requireConsent(twinId);
    if (consent.relation !== "historical") throw apiError("Workshop mode is for historical twins only", 400);
    const { playId, pitch, scenes, mode, scrivener } = req.body || {};
    if (typeof playId !== "string" || !/^[a-z0-9-]{1,60}$/.test(playId)) throw apiError("A play id (lowercase letters, digits, hyphens) is required", 400);
    if (typeof pitch !== "string" || pitch.trim().length < 40) throw apiError("A pitch of at least a few sentences is required", 400);
    const existing = await loadRun(ROOT, twinId, playId);
    if (existing) throw apiError("A play with that id already exists", 409);
    const run = createRun({
      twinId,
      playId,
      pitch: pitch.trim(),
      scenes: Math.max(1, Math.min(40, Number(scenes) || 1)),
      mode: mode === "guided" ? "guided" : "autopilot",
      scrivener: typeof scrivener === "string" && scrivener ? scrivener : "claude-sonnet-5",
    });
    await saveRun(ROOT, run);
    res.status(201).json({ run: summarise(run) });
  } catch (error) {
    sendApiError(res, error);
  }
}

export async function handleGetPlay(req, res) {
  try {
    noStore(res);
    const { twinId, playId } = params(req);
    const run = await loadRun(ROOT, twinId, playId);
    if (!run) throw apiError("No such play", 404);
    res.json({ run: summarise(run) });
  } catch (error) {
    sendApiError(res, error);
  }
}

/** Every draft of one scene, with its gates — for the drafts panel. */
export async function handleGetScene(req, res) {
  try {
    noStore(res);
    const { twinId, playId } = params(req);
    const run = await loadRun(ROOT, twinId, playId);
    if (!run) throw apiError("No such play", 404);
    const scene = (run.scenes || []).find((s) => String(s.n) === String(req.params.n));
    if (!scene) throw apiError("No such scene", 404);
    res.json({ scene });
  } catch (error) {
    sendApiError(res, error);
  }
}

/** Advance the run, streaming one event per step, until it pauses or ends.
 * `steps` caps how far a single call will go, so the screen stays responsive. */
export async function handleAdvancePlay(req, res) {
  let run = null;
  let release = null;
  try {
    const { twinId, playId } = params(req);
    release = acquire(`${twinId}/${playId}`);
    run = await loadRun(ROOT, twinId, playId);
    if (!run) throw apiError("No such play", 404);
    const maxSteps = Math.max(1, Math.min(200, Number(req.body?.steps) || 50));

    noStore(res);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const deps = await depsFor(run);
    let taken = 0;
    while (run.status === "open" && !isWaiting(run) && run.cursor.step !== "done" && taken < maxSteps) {
      const result = await advance(run, deps);
      run = result.run;
      taken += 1;
      await saveRun(ROOT, run);
      sendEvent(res, { type: "step", event: result.event, cursor: run.cursor, status: run.status, waitingFor: run.waitingFor });
      if (req.destroyed) break;
    }
    sendEvent(res, { type: "done", run: summarise(run) });
    res.end();
  } catch (error) {
    if (res.headersSent) {
      sendEvent(res, { type: "error", message: String(error?.message || error) });
      res.end();
    } else {
      sendApiError(res, error);
    }
  } finally {
    release?.();
  }
}

/** Resolve a hold: accept a scene, send it back with a note, or edit the
 * scenario or brief the twin gave. */
export async function handleResolveHold(req, res) {
  let release = null;
  try {
    noStore(res);
    const { twinId, playId } = params(req);
    release = acquire(`${twinId}/${playId}`);
    let run = await loadRun(ROOT, twinId, playId);
    if (!run) throw apiError("No such play", 404);
    if (!isWaiting(run)) throw apiError("This run is not waiting for a decision", 409);
    const { accept, note, scenario, brief } = req.body || {};
    run = resolveHold(run, { accept: Boolean(accept), note: typeof note === "string" ? note : null, scenario, brief });
    await saveRun(ROOT, run);
    res.json({ run: summarise(run) });
  } catch (error) {
    sendApiError(res, error);
  } finally {
    release?.();
  }
}
