// Source attribution routes. No model is called here: attribution is n-gram
// matching plus a local embedder's vectors, and passages are served from the
// character's own files.
//   GET  /api/characters/:id/attribution          status (and starts the index build)
//   POST /api/characters/:id/attribution { text } attribution for one reply
//   GET  /api/characters/:id/passage?key=&start=&end=&t=
import { attributeReply, attributionSettings, attributionStatus, getPassage } from "../lib/attribution.js";
import { apiError, noStore, sendApiError } from "../lib/http.js";
import { getSettings } from "../lib/settings.js";

const MAX_TEXT = 8000;
const POST_DEADLINE_MS = 6000;

/** A hosted deployment (env THESPIS_HOSTED=1) serves protected passages as excerpts only. */
export function isHosted() {
  return process.env.THESPIS_HOSTED === "1";
}

function intParam(value) {
  if (typeof value !== "string" || !/^\d{1,7}$/.test(value)) return undefined;
  return Number.parseInt(value, 10);
}

export async function handleAttributionStatus(req, res) {
  noStore(res);
  try {
    const settings = await getSettings();
    res.status(200).json(await attributionStatus(req.params.id, { settings }));
  } catch (error) {
    sendApiError(res, error, "Unable to read the sources");
  }
}

export async function handleAttribute(req, res) {
  noStore(res);
  try {
    const settings = await getSettings();
    if (!attributionSettings(settings).enabled) throw apiError("Source attribution is turned off in settings", 409);
    const text = typeof req.body?.text === "string" ? req.body.text : "";
    if (!text.trim() || text.length > MAX_TEXT) throw apiError("Send the reply text (up to 8000 characters)", 400);
    const attribution = await attributeReply(req.params.id, text, { settings, deadline: Date.now() + POST_DEADLINE_MS });
    res.status(200).json({ attribution });
  } catch (error) {
    sendApiError(res, error, "Unable to trace this reply");
  }
}

export async function handleGetPassage(req, res) {
  noStore(res);
  try {
    const settings = await getSettings();
    const key = typeof req.query?.key === "string" ? req.query.key : "";
    const passage = getPassage(
      req.params.id,
      { key, start: intParam(req.query?.start), end: intParam(req.query?.end), t: typeof req.query?.t === "string" ? req.query.t.slice(0, 64) : undefined },
      { hosted: isHosted(), settings },
    );
    res.status(200).json(passage);
  } catch (error) {
    sendApiError(res, error, "Unable to load the passage");
  }
}
