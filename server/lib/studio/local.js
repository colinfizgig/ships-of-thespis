// The studio's local seat call (Ollama). Separate from providers.js for the
// same reason as frontier.js: the studio needs what the shared path drops —
// done_reason ("length" means the reply was cut off, the local mirror of
// max_tokens), token counts, and timings — and the shared file is not the
// studio's to change (CLAUDE.md rule 17).
//
// Thinking is a per-call choice here, not the project default. Voice seats
// send think:false deliberately (latency, register); a design seat may be
// better with it, and the d0-local arm measures both.

const OLLAMA = process.env.OLLAMA_URL || "http://localhost:11434";

/** Load the weights before a long run (CLAUDE.md rule 24): Ollama evicts
 * the 26B after idle, and the reload outlives a first request. */
export async function warmLocal(model) {
  const res = await fetch(`${OLLAMA}/api/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model, prompt: "", keep_alive: "60m" }) });
  if (!res.ok) throw new Error(`warm-up failed: ${res.status}`);
  await res.json();
}

/**
 * One streamed local call.
 * @returns {Promise<{ text: string, thinkingChars: number, doneReason: string, evalCount: number, promptEvalCount: number, tokensPerSecond: number|null, ms: number }>}
 */
export async function localCall({ model = "gemma4:26b", system, messages, numCtx = 32768, numPredict = 30000, think = false, temperature }) {
  const started = Date.now();
  const options = { num_ctx: numCtx, num_predict: numPredict };
  if (typeof temperature === "number") options.temperature = temperature;
  const body = { model, messages: system ? [{ role: "system", content: system }, ...messages] : messages, stream: true, think, options, keep_alive: "60m" };
  const res = await fetch(`${OLLAMA}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`ollama ${res.status}: ${await res.text().catch(() => "")}`);
  const decoder = new TextDecoder();
  const reader = res.body.getReader();
  let buffer = "";
  let text = "";
  let thinkingChars = 0;
  let last = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let chunk;
      try { chunk = JSON.parse(line); } catch { continue; }
      if (chunk.error) throw new Error(`ollama: ${chunk.error}`);
      if (chunk.message?.content) text += chunk.message.content;
      if (chunk.message?.thinking) thinkingChars += chunk.message.thinking.length;
      if (chunk.done) last = chunk;
    }
  }
  const evalCount = last?.eval_count || 0;
  const evalNs = last?.eval_duration || 0;
  return {
    text: text.trim(),
    thinkingChars,
    doneReason: last?.done_reason || "unknown",
    evalCount,
    promptEvalCount: last?.prompt_eval_count || 0,
    tokensPerSecond: evalNs ? +(evalCount / (evalNs / 1e9)).toFixed(1) : null,
    ms: Date.now() - started,
  };
}
