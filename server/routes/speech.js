// Synthetic speech for a character's replies — local only.
//   GET  /api/characters/:id/speech[?warm=1]  whether the character has a voice, and its state
//   POST /api/characters/:id/speech { text }  one chunk -> audio/wav (SYNTHETIC_, tagged)
// The speech service is a local child process started on first use; a hosted
// deployment (THESPIS_HOSTED=1) never has speech and never spawns anything.
// Request text is never logged.
import { speak, voiceStatus, warm } from "../lib/tts.js";
import { apiError, noStore, sendApiError } from "../lib/http.js";
import { isHosted } from "./attribution.js";

// Raw text may carry markdown and action beats that cleaning removes; the
// 600-character limit applies after cleaning (in tts.js).
const MAX_RAW = 4000;

export async function handleSpeechStatus(req, res) {
  noStore(res);
  try {
    const hosted = isHosted();
    const status = await voiceStatus(req.params.id, { hosted });
    if (status.available && req.query?.warm === "1" && status.state !== "ready" && status.state !== "starting") {
      status.state = await warm(req.params.id, { hosted });
    }
    res.status(200).json(status);
  } catch (error) {
    sendApiError(res, error, "Unable to read the voice");
  }
}

export async function handleSpeak(req, res) {
  noStore(res);
  try {
    if (isHosted()) throw apiError("Speech is not available on a hosted deployment", 409);
    const text = typeof req.body?.text === "string" ? req.body.text : "";
    if (!text.trim()) throw apiError("Send the text to speak", 400);
    if (text.length > MAX_RAW) throw apiError(`Send at most ${MAX_RAW} characters per request`, 400);
    const result = await speak(req.params.id, text, { hosted: isHosted() });
    if (result.empty) {
      res.status(204).end();
      return;
    }
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("X-Thespis-Synthetic", "1");
    res.setHeader("X-Thespis-Cache", result.cache);
    res.setHeader("Content-Length", String(result.audio.length));
    res.status(200).end(result.audio);
  } catch (error) {
    sendApiError(res, error, "Unable to speak this reply");
  }
}
