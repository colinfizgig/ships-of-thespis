import { isCloudMint, modelCall } from "./mint-call.js";

// How much of a malformed reply the repair call sees. A cloud-mint step may
// run to 16,000+ output tokens, so its repair sees far more than the 12,000
// characters every other caller has always sent.
const REPAIR_INPUT_CHARS = 12000;
const CLOUD_MINT_REPAIR_INPUT_CHARS = 200000;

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
// `label` names the call in the cloud-mint log; ignored for every other provider.
export async function parseWithRepair({ raw, provider, temperature = 0, label = "" }) {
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
    repairedRaw = await modelCall({
      tag: "json-repair",
      provider,
      system: "You repair malformed JSON. Return ONLY the corrected JSON document — no commentary, no code fences.",
      messages: [
        {
          role: "user",
          content: `This JSON is malformed. Return the corrected JSON only.\n\n${raw.slice(0, isCloudMint(provider) ? CLOUD_MINT_REPAIR_INPUT_CHARS : REPAIR_INPUT_CHARS)}`,
        },
      ],
      temperature,
      maxTokens: 4000,
      responseFormat: { type: "json_object" },
    }, { floor: "repair", label: label || "json-repair" });
  } catch (error) {
    // A cloud-mint failure (refusal, starvation, API error) stops the mint;
    // every other provider's repair failure stays a soft null as before.
    if (error?.mintFatal) throw error;
    return { parsed: null, repaired: false, raw };
  }

  const second = attempt(repairedRaw);
  if (second) return { parsed: second.parsed, repaired: true, raw };
  return { parsed: null, repaired: false, raw };
}
