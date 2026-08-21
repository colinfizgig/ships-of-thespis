import "dotenv/config";

// Shared visitor-model engine for the generation and arc runners.
// Env: GEN_VISITOR=ollama|openai|anthropic, GEN_MODEL, GEN_BASE_URL,
// GEN_API_KEY, ANTHROPIC_API_KEY. Local default is a non-thinking model.

export const VISITOR_KIND = process.env.GEN_VISITOR || "ollama";
export const VISITOR_MODEL =
  process.env.GEN_MODEL || (VISITOR_KIND === "anthropic" ? "claude-sonnet-5" : VISITOR_KIND === "openai" ? "gpt-4o-mini" : "llama3.1:8b");

const stripThinking = (text) => text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();

export async function visitorChat(system, messages, { json = false, maxTokens = 400, think = false } = {}) {
  if (VISITOR_KIND === "anthropic") {
    // Thinking is disabled by default: the API sometimes returns a
    // thinking-only block (no text at all) on structured prompts, and on long
    // spec-writing calls the thinking budget can eat the whole max_tokens.
    const body = { model: VISITOR_MODEL, max_tokens: maxTokens, system, messages };
    if (!think) body.thinking = { type: "disabled" };
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY || "", "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error?.message || `anthropic ${response.status}`);
    // Hybrid-reasoning replies may lead with a thinking block; join all text blocks.
    const text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    if (!text.trim()) console.error("[visitor] empty text; stop:", data.stop_reason, "blocks:", (data.content || []).map((b) => b.type).join(","));
    return stripThinking(text);
  }
  const baseUrl = VISITOR_KIND === "openai" ? (process.env.GEN_BASE_URL || "https://api.openai.com/v1") : "http://localhost:11434/v1";
  const headers = { "Content-Type": "application/json" };
  if (process.env.GEN_API_KEY) headers.Authorization = `Bearer ${process.env.GEN_API_KEY}`;
  const body = { model: VISITOR_MODEL, messages: [{ role: "system", content: system }, ...messages], max_tokens: maxTokens, temperature: 0.9 };
  if (json) body.response_format = { type: "json_object" };
  const response = await fetch(`${baseUrl}/chat/completions`, { method: "POST", headers, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message || `visitor ${response.status}`);
  return stripThinking(data.choices?.[0]?.message?.content || "");
}

/** Extract the first JSON object from a model reply (fences/prose tolerated). */
export function parseLooseJson(raw) {
  const cleaned = stripThinking(raw);
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error(`no JSON in reply (len ${cleaned.length}: ${JSON.stringify(cleaned.slice(0, 160))})`);
  return JSON.parse(cleaned.slice(start, end + 1));
}

/** Play one round against the app and return what was produced. */
export async function playRound(server, figureId, sessionId, messages, scenario) {
  const response = await fetch(`${server}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ figureId, sessionId, messages, scenario }),
  });
  if (!response.ok) throw new Error(`chat ${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const produced = [];
  let inner = null;
  let ledger = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      let event;
      try {
        event = JSON.parse(line.slice(5));
      } catch {
        continue;
      }
      if (event.type === "speaker_done") produced.push({ role: "assistant", text: event.text, speaker: event.speaker, interrupted: event.interrupted, cutBy: event.cutBy });
      if (event.type === "stage") produced.push({ role: "system", kind: "stage", text: event.text });
      if (event.type === "inner" && event.states) inner = event.states;
      if (event.type === "ledger" && event.ledger) ledger = event.ledger;
      if (event.type === "error" && !event.speaker) throw new Error(event.error);
    }
  }
  return { produced, inner, ledger };
}
