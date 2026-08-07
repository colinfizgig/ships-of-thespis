import { compileInstructions, getFigure } from "./_lib/figures.js";
import {
  allowMethods,
  noStore,
  parseJsonBody,
  safetyIdentifier,
  sendApiError,
} from "./_lib/http.js";

const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 4_000;
const MAX_TRANSCRIPT_CHARS = 40_000;

function validateMessages(value) {
  if (!Array.isArray(value) || value.length > MAX_MESSAGES) {
    throw Object.assign(new Error("The conversation is too long to continue in this session"), { statusCode: 400 });
  }

  const messages = value.map((message) => {
    const role = message?.role;
    const text = typeof message?.text === "string" ? message.text.trim() : "";
    if (!(["user", "assistant"].includes(role)) || !text || text.length > MAX_MESSAGE_CHARS) {
      throw Object.assign(new Error("Invalid conversation message"), { statusCode: 400 });
    }
    return { role, text };
  });

  if (messages.reduce((sum, message) => sum + message.text.length, 0) > MAX_TRANSCRIPT_CHARS) {
    throw Object.assign(new Error("The conversation is too long to continue in this session"), { statusCode: 400 });
  }

  return messages;
}

function outputText(response) {
  if (typeof response.output_text === "string" && response.output_text.trim()) {
    return response.output_text.trim();
  }

  return (response.output || [])
    .flatMap((item) => item.content || [])
    .filter((part) => part.type === "output_text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

export default async function handler(req, res) {
  if (!allowMethods(req, res, ["POST"])) return;
  noStore(res);

  try {
    if (!process.env.OPENAI_API_KEY) {
      throw Object.assign(new Error("OPENAI_API_KEY is not configured"), { statusCode: 503 });
    }

    const body = parseJsonBody(req);
    const figureId = typeof body.figureId === "string" ? body.figureId : "";
    const messages = validateMessages(body.messages || []);
    const figure = await getFigure(figureId);

    const input = messages.length
      ? messages.map((message) => ({
          role: message.role,
          content: [{ type: message.role === "assistant" ? "output_text" : "input_text", text: message.text }],
        }))
      : [{ role: "user", content: [{ type: "input_text", text: "Begin the encounter now." }] }];

    const openaiResponse = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.OPENAI_TEXT_MODEL || "gpt-5.6-terra",
        instructions: compileInstructions(figure),
        input,
        reasoning: { effort: "low" },
        text: { verbosity: "medium" },
        max_output_tokens: 900,
        store: false,
        safety_identifier: safetyIdentifier(req),
      }),
    });

    const data = await openaiResponse.json();
    if (!openaiResponse.ok) {
      console.error("OpenAI Responses API error", openaiResponse.status, data?.error?.message);
      throw Object.assign(new Error("The figure could not answer just now"), { statusCode: 502 });
    }

    const text = outputText(data);
    if (!text) throw Object.assign(new Error("The figure returned an empty response"), { statusCode: 502 });

    res.status(200).json({ message: { role: "assistant", text } });
  } catch (error) {
    sendApiError(res, error, "The figure could not answer just now");
  }
}

