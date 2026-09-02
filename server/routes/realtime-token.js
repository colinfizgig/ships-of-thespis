import { getFigure } from "../lib/characters.js";
import { compileInstructions } from "../lib/compile.js";
import { apiError, noStore, safetyIdentifier, sendApiError } from "../lib/http.js";
import { readConsent, twinRequiresLocal } from "../lib/twin/consent.js";

export async function handleRealtimeToken(req, res) {
  noStore(res);

  try {
    if (!process.env.OPENAI_API_KEY) {
      throw Object.assign(apiError("Voice requires an OpenAI API key", 503), { reason: "no-cloud" });
    }

    const body = req.body && typeof req.body === "object" ? req.body : {};
    const figureId = typeof body.figureId === "string" ? body.figureId : "";
    const scenario = body.scenario && typeof body.scenario === "object" ? body.scenario : {};
    const figure = await getFigure(figureId);
    if (figure.manifest?.kind === "twin" && twinRequiresLocal(await readConsent(figureId))) {
      throw Object.assign(apiError("Voice mode runs in the cloud; this twin has not opted in to cloud processing.", 403), { reason: "twin-local-only" });
    }

    const { system } = compileInstructions(figure, {
      values: scenario.values && typeof scenario.values === "object" ? scenario.values : {},
      sceneNote: typeof scenario.sceneNote === "string" ? scenario.sceneNote : "",
      openingBeat: typeof scenario.openingBeat === "string" ? scenario.openingBeat : "",
    });

    const openaiResponse = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
        "OpenAI-Safety-Identifier": safetyIdentifier(),
      },
      body: JSON.stringify({
        expires_after: { anchor: "created_at", seconds: 600 },
        session: {
          type: "realtime",
          model: process.env.OPENAI_REALTIME_MODEL || "gpt-realtime-2.1",
          output_modalities: ["audio"],
          instructions: system,
          max_output_tokens: 2400,
          audio: {
            input: {
              transcription: { model: "gpt-realtime-whisper" },
              noise_reduction: { type: "near_field" },
              turn_detection: {
                type: "semantic_vad",
                eagerness: "low",
                create_response: false,
                interrupt_response: false
              }
            },
            output: {
              voice: figure.manifest.voice || "marin",
              speed: figure.manifest.voiceSpeed ?? 1
            }
          }
        }
      }),
    });

    const data = await openaiResponse.json();
    if (!openaiResponse.ok) {
      console.error("OpenAI Realtime API error", openaiResponse.status, data?.error?.message);
      throw apiError("Voice could not be started", 502);
    }

    res.status(200).json({ value: data.value, expiresAt: data.expires_at });
  } catch (error) {
    sendApiError(res, error, "Voice could not be started");
  }
}
