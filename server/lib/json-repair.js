import { chatCompletion } from "./providers.js";

export function stripFences(text) {
  let out = text.trim();
  const fence = out.match(/^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/);
  if (fence) out = fence[1].trim();
  // Some models preface JSON with prose; grab from the first brace/bracket.
  const start = out.search(/[[{]/);
  if (start > 0) out = out.slice(start);
  return out;
}

// Parse model output as JSON; on failure, one repair round-trip with the model;
// on second failure return null (caller shows raw text for manual repair).
export async function parseWithRepair({ raw, provider, temperature = 0 }) {
  const attempt = (text) => {
    try {
      return { parsed: JSON.parse(stripFences(text)), repaired: false };
    } catch {
      return null;
    }
  };

  const first = attempt(raw);
  if (first) return { ...first, raw };

  let repairedRaw = "";
  try {
    repairedRaw = await chatCompletion({
      tag: "json-repair",
      provider,
      system: "You repair malformed JSON. Return ONLY the corrected JSON document — no commentary, no code fences.",
      messages: [
        {
          role: "user",
          content: `This JSON is malformed. Return the corrected JSON only.\n\n${raw.slice(0, 12000)}`,
        },
      ],
      temperature,
      maxTokens: 4000,
      responseFormat: { type: "json_object" },
    });
  } catch {
    return { parsed: null, repaired: false, raw };
  }

  const second = attempt(repairedRaw);
  if (second) return { parsed: second.parsed, repaired: true, raw };
  return { parsed: null, repaired: false, raw };
}
