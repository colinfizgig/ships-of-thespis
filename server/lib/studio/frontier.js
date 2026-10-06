// The studio's frontier seat call. Separate from providers.js on purpose:
// that path caps max_tokens at 32000 and returns text only, but a whole game
// in one reply needs more room, and CLAUDE.md rule 29 requires stop_reason
// before an empty or short reply is called anything — budget starvation
// (max_tokens) and a refusal look identical as text.
//
// No server-side refusal fallback is enabled. A fallback silently serves the
// turn from a different model, which would contaminate every comparison the
// studio makes; a refusal is recorded as a finding instead (the workshop's
// rule: refusals are boundaries, not bugs).
import Anthropic from "@anthropic-ai/sdk";

// $ per million tokens (first-party API, cached 2026-09-25).
const PRICES = {
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5": { input: 5, output: 25 },
};

export function costOf(model, usage) {
  const p = PRICES[model];
  if (!p || !usage) return null;
  return +(((usage.input_tokens || 0) * p.input + (usage.output_tokens || 0) * p.output) / 1e6).toFixed(4);
}

/**
 * One streamed call. Thinking stays adaptive (the model default — rule 29:
 * account for it, never disable it); max_tokens is thinking headroom PLUS
 * output.
 * @returns {Promise<{ text: string, stopReason: string, stopDetails: object|null, usage: object, model: string, cost: number|null, ms: number }>}
 */
export async function frontierCall({ model = "claude-sonnet-5-5", system, messages, maxTokens = 64000, effort = "high" }) {
  const client = new Anthropic();
  const started = Date.now();
  const request = { model, max_tokens: maxTokens, messages, output_config: { effort } };
  if (system) request.system = system;
  const final = await client.messages.stream(request).finalMessage();
  const text = final.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  return {
    text,
    stopReason: final.stop_reason,
    stopDetails: final.stop_details || null,
    usage: final.usage,
    model: final.model,
    cost: costOf(model, final.usage),
    ms: Date.now() - started,
  };
}
