import { compileInstructions, getFigure } from "./_lib/figures.js";
import { allowMethods, noStore, safetyIdentifier, sendApiError } from "./_lib/http.js";

export default async function handler(req, res) {
  if (!allowMethods(req, res, ["GET"])) return;
  noStore(res);

  try {
    if (!process.env.OPENAI_API_KEY) {
      throw Object.assign(new Error("OPENAI_API_KEY is not configured"), { statusCode: 503 });
    }

    const figureId = typeof req.query?.figure === "string" ? req.query.figure : "";
    const figure = await getFigure(figureId);

    const openaiResponse = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
        "OpenAI-Safety-Identifier": safetyIdentifier(req),
      },
      body: JSON.stringify({
        expires_after: { anchor: "created_at", seconds: 600 },
        session: {
          type: "realtime",
          model: process.env.OPENAI_REALTIME_MODEL || "gpt-realtime-2.1",
          output_modalities: ["audio"],
          instructions: compileInstructions(figure),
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
      throw Object.assign(new Error("Voice could not be started"), { statusCode: 502 });
    }

    res.status(200).json({ value: data.value, expiresAt: data.expires_at });
  } catch (error) {
    sendApiError(res, error, "Voice could not be started");
  }
}
