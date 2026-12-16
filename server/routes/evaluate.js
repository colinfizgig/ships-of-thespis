import { getFigureLive } from "../lib/drift.js";
import { draftProbes, getRun, listRuns, loadProbes, readOwnProbes, runEvaluation, writeOwnProbes } from "../lib/evaluate.js";
import { runWithTrace } from "../lib/flywheel.js";
import { apiError, noStore, sendApiError } from "../lib/http.js";
import { resolveActive } from "../lib/providers.js";
import { getSettings } from "../lib/settings.js";
import { assertSeatAllowed, readConsent, tracePrivate, twinRequiresLocal } from "../lib/twin/consent.js";

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function probeView(p) {
  return { id: p.id, title: p.title, encounterMode: p.encounterMode || "scene", turns: p.turns, rubric: p.rubric, own: Boolean(p.own), note: p.note || "", direction: p.direction || "", secret: p.secret || "" };
}

export async function handleListEval(req, res) {
  noStore(res);
  try {
    const [runs, probes] = await Promise.all([listRuns(req.params.id), loadProbes(req.params.id)]);
    res.status(200).json({ runs, probes: probes.map(probeView) });
  } catch (error) {
    sendApiError(res, error, "Unable to list evaluations");
  }
}

export async function handleGetEvalRun(req, res) {
  noStore(res);
  try {
    const run = await getRun(req.params.id, String(req.params.runId || ""));
    if (!run) throw apiError("Unknown run", 404);
    res.status(200).json({ run });
  } catch (error) {
    sendApiError(res, error, "Unable to load the run");
  }
}

// POST /api/characters/:id/probes/draft — propose character-specific probes.
export async function handleDraftProbes(req, res) {
  noStore(res);
  try {
    const figure = await getFigureLive(req.params.id);
    const settings = await getSettings();
    // Twin probes are drafted from real personal material: private trace,
    // local provider unless the twin's consent opts in.
    const consent = await readConsent(req.params.id);
    const provider = assertSeatAllowed(consent, "probe-draft", await resolveActive(settings, "utility", { requireLocal: twinRequiresLocal(consent) }));
    const count = Math.max(3, Math.min(8, Number(req.body?.count) || 6));
    const probes = await runWithTrace({ private: tracePrivate(consent) }, () => draftProbes({ provider, figure, count }));
    res.status(200).json({ probes: probes.map((p) => probeView({ ...p, own: true })) });
  } catch (error) {
    sendApiError(res, error, "Unable to draft probes");
  }
}

// GET/PUT /api/characters/:id/probes — the character's own probes.
export async function handleGetOwnProbes(req, res) {
  noStore(res);
  try {
    res.status(200).json({ probes: (await readOwnProbes(req.params.id)).map((p) => probeView({ ...p, own: true })) });
  } catch (error) {
    sendApiError(res, error, "Unable to load probes");
  }
}

export async function handleSaveOwnProbes(req, res) {
  noStore(res);
  try {
    const probes = Array.isArray(req.body?.probes) ? req.body.probes : [];
    const saved = await writeOwnProbes(req.params.id, probes);
    res.status(200).json({ probes: saved.map((p) => probeView({ ...p, own: true })) });
  } catch (error) {
    sendApiError(res, error, "Unable to save probes");
  }
}

// POST /api/characters/:id/eval — SSE progress, ends with the saved run.
export async function handleRunEval(req, res) {
  noStore(res);
  const id = req.params.id;
  if (!ID_PATTERN.test(id)) {
    sendApiError(res, apiError("Unknown figure", 404), "Unknown figure");
    return;
  }
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const values = body.values && typeof body.values === "object" ? body.values : {};
  const probeIds = Array.isArray(body.probeIds) ? body.probeIds.filter((p) => typeof p === "string") : null;
  const label = typeof body.label === "string" ? body.label.slice(0, 120) : "";
  const serverUrl = `http://localhost:${process.env.PORT || 3000}`;

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();
  const send = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  try {
    await runEvaluation({ figureId: id, values, probeIds, label, serverUrl, onEvent: send, signal: abort.signal });
  } catch (error) {
    if (error?.name !== "AbortError") {
      console.error(error);
      send({ type: "error", error: error.message || "Evaluation failed" });
    }
  }
  res.end();
}
