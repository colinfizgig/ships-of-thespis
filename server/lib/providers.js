import { apiError, safetyIdentifier } from "./http.js";
import { applyPromptCache, promptCacheFromEnv, promptCacheFromSettings } from "./prompt-cache.js";

// Injected by the static demo build (src/demo) so cast/brief/json-repair can
// call an in-browser model through the same chatCompletion signature.
let browserChat = null;
export function setBrowserChat(fn) {
  browserChat = fn;
}

// Known local OpenAI-compatible servers, probed in preference order.
const LOCAL_CANDIDATES = [
  { kind: "ollama", baseUrl: "http://localhost:11434/v1" },
  { kind: "lmstudio", baseUrl: "http://localhost:1234/v1" },
  { kind: "koboldcpp", baseUrl: "http://localhost:5001/v1" },
  { kind: "llamacpp", baseUrl: "http://localhost:8080/v1" },
];

// 2000, not 500: Ollama answers /api/tags slowly while it cold-loads or
// generates with a large model, and a timed-out probe read as "no server".
const PROBE_TIMEOUT_MS = 2000;
const DISCOVERY_CACHE_MS = 30_000;

let discoveryCache = { at: 0, results: [] };

async function fetchWithTimeout(url, options = {}, timeoutMs = PROBE_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function probeOllama(baseUrl) {
  // Ollama's native API gives a richer model list than /v1/models.
  const root = baseUrl.replace(/\/v1$/, "");
  const response = await fetchWithTimeout(`${root}/api/tags`);
  if (!response.ok) return null;
  const data = await response.json();
  const models = (data.models || []).map((m) => m.name).filter(Boolean);
  return { models };
}

async function probeOpenAiCompatible(baseUrl) {
  const response = await fetchWithTimeout(`${baseUrl}/models`);
  if (!response.ok) return null;
  const data = await response.json();
  const models = (data.data || []).map((m) => m.id).filter(Boolean);
  return { models };
}

export async function discoverLocal({ force = false } = {}) {
  const now = Date.now();
  if (!force && now - discoveryCache.at < DISCOVERY_CACHE_MS) {
    return discoveryCache.results;
  }

  const results = (
    await Promise.all(
      LOCAL_CANDIDATES.map(async (candidate) => {
        try {
          const probe =
            candidate.kind === "ollama"
              ? await probeOllama(candidate.baseUrl)
              : await probeOpenAiCompatible(candidate.baseUrl);
          if (!probe) return null;
          return { ...candidate, models: probe.models };
        } catch {
          return null;
        }
      }),
    )
  ).filter(Boolean);

  // An empty discovery is never cached: one slow probe would otherwise black
  // out every model call for the whole cache window. A W3 battery run died
  // this way — its first chat landed inside the 30 s after a failed probe.
  if (results.length) discoveryCache = { at: now, results };
  return results;
}

function cloudAvailable() {
  return Boolean(process.env.OPENAI_API_KEY);
}

function pickModel(preferred, models) {
  if (preferred && (!models.length || models.includes(preferred))) return preferred;
  return models[0] || "";
}

// ---- Anthropic (Claude) as a settings provider ------------------------------
// settings.provider "anthropic" (or utility.provider "anthropic") resolves to
// the first-class `anthropic` kind below, with a settings block
//   anthropic: { model, contextTokens, maxTokens, effort }
// The API key comes ONLY from the server's environment (ANTHROPIC_API_KEY);
// it is never read from or written to settings. Claude 5-family models think
// on every call and thinking is billed against max_tokens (CLAUDE.md rule 29),
// so a settings seat carries its own request budget (`maxTokens`) instead of
// generation.maxTokens, which keeps meaning the reply cap for local/OpenAI.
export const ANTHROPIC_DEFAULTS = Object.freeze({ contextTokens: 200000, maxTokens: 12000, effort: "low" });
export const ANTHROPIC_EFFORTS = Object.freeze(["low", "medium", "high", "xhigh", "max"]);
/** Utility seats on Claude answer small JSON calls: rule 29's floor. */
export const ANTHROPIC_UTILITY_FLOOR = 6000;
/** Ceiling for a settings seat's budget (it always streams, so no SDK timeout limit applies). */
export const ANTHROPIC_SETTINGS_CAP = 64000;

// Settings view for a role: "voice" uses the top-level choice; "utility" uses
// the utility block when enabled, else falls back to voice.
export function settingsForRole(settings, role = "voice") {
  const u = settings.utility;
  if (role !== "utility" || !u?.enabled) return settings;
  const a = settings.anthropic || {};
  return {
    ...settings,
    provider: u.provider || "auto",
    local: { ...(settings.local || {}), model: u.model || "", contextTokens: u.contextTokens || settings.local?.contextTokens || 8192 },
    openai: { ...(settings.openai || {}), model: u.model || settings.openai?.model || "" },
    custom: { baseUrl: u.baseUrl || "", apiKey: u.apiKey || "", model: u.model || "", contextTokens: u.contextTokens || 8192, jsonMode: u.jsonMode },
    // A Claude utility seat: its own model, the utility budget (never below
    // the small-JSON floor), the voice block's effort unless the utility sets one.
    anthropic: {
      model: u.model || a.model || "",
      contextTokens: u.contextTokens || a.contextTokens || ANTHROPIC_DEFAULTS.contextTokens,
      maxTokens: Math.max(Number(u.maxTokens) || 0, ANTHROPIC_UTILITY_FLOOR),
      effort: u.effort !== undefined ? u.effort : a.effort,
    },
  };
}

/**
 * The request budget for the speaking seat: a settings-resolved Claude
 * provider's own max_tokens (thinking headroom + reply), else
 * generation.maxTokens as before. The chat route sizes its context check and
 * prompt window with this, so the check uses the budget actually sent.
 */
export function voiceMaxTokens(provider, settings) {
  if (provider?.kind === "anthropic" && provider.settingsSeat && Number(provider.maxTokens) > 0) return provider.maxTokens;
  return settings?.generation?.maxTokens || 900;
}

/**
 * What a resolved provider is, for measurement records: kind and model, plus
 * effort and max_tokens for a settings-resolved Claude seat. Never a key or a
 * URL with credentials.
 */
export function describeProvider(provider) {
  if (!provider) return null;
  const out = { kind: provider.kind || null, model: provider.model || null, contextTokens: provider.contextTokens ?? null };
  if (provider.kind === "anthropic") {
    out.effort = provider.effort ?? null;
    out.maxTokens = provider.maxTokens ?? null;
  }
  return out;
}

/**
 * The voice and utility seats as the server resolves them for a chat round
 * (resolveProviders), described for a measurement record. A script runs in
 * its own process, which may lack the server's ANTHROPIC_API_KEY: a missing
 * key does not stop the description (the server, not the script, makes the call).
 * Returns { voice, utility, utilityFollowsVoice } or { error }.
 */
export async function describeSeats(settings) {
  try {
    const { voice, utility } = await resolveProviders(settings, { requireKey: false });
    return { voice: describeProvider(voice), utility: describeProvider(utility), utilityFollowsVoice: utility === voice };
  } catch (error) {
    return { voice: null, utility: null, utilityFollowsVoice: null, error: String(error?.message || error).slice(0, 300) };
  }
}

function resolveAnthropic(settings, { requireKey = true, env = process.env } = {}) {
  const a = settings.anthropic || {};
  const key = typeof env?.ANTHROPIC_API_KEY === "string" ? env.ANTHROPIC_API_KEY.trim() : "";
  if (requireKey && !key) {
    throw Object.assign(
      apiError("The Anthropic provider needs ANTHROPIC_API_KEY in the server's environment (it is never stored in settings). Set it in the shell that starts the server and restart it; on this machine it lives in the Windows User environment (CLAUDE.md rule 23).", 503),
      { reason: "no-key" },
    );
  }
  const model = typeof a.model === "string" ? a.model.trim() : "";
  if (!model) throw Object.assign(apiError("The Anthropic provider has no model chosen (settings anthropic.model, e.g. claude-sonnet-5-5).", 503), { reason: "no-model" });
  const effort = a.effort === undefined ? ANTHROPIC_DEFAULTS.effort : a.effort || null;
  if (effort !== null && !ANTHROPIC_EFFORTS.includes(effort)) {
    throw Object.assign(apiError(`Anthropic effort "${effort}" is not one of ${ANTHROPIC_EFFORTS.join(", ")} (settings anthropic.effort).`, 503), { reason: "bad-effort" });
  }
  const maxTokens = Math.min(Math.max(Math.round(Number(a.maxTokens) || ANTHROPIC_DEFAULTS.maxTokens), 1024), ANTHROPIC_SETTINGS_CAP);
  return {
    kind: "anthropic",
    baseUrl: "https://api.anthropic.com",
    // Never carried on the provider object: the request reads the environment.
    apiKey: null,
    model,
    contextTokens: Number(a.contextTokens) || ANTHROPIC_DEFAULTS.contextTokens,
    maxTokens,
    effort,
    // JSON rides on the prompt + parseWithRepair (Claude 5 has no json_object mode).
    supportsJsonMode: false,
    // Marks a seat chosen in settings: its own budget and effort, stop-reason
    // handling and always-streamed requests. Script-built anthropic providers
    // (battery, mint, workshop) never carry it and keep their old request.
    settingsSeat: true,
    // Prompt caching (server/lib/prompt-cache.js): settings.promptCache, with
    // THESPIS_PROMPT_CACHE=0 as the off-switch. Applied only to calls that
    // pass a cache plan; it never changes the text a model reads.
    promptCache: promptCacheFromSettings(settings, env),
  };
}

// Resolves the provider the next request should use for a role.
// Returns { kind, baseUrl, apiKey, model, contextTokens, supportsJsonMode, role }.
export async function resolveActive(settingsIn, role = "voice", { requireLocal = false, requireKey = true } = {}) {
  const settings = settingsForRole(settingsIn, role);
  const resolved = await resolveForSettings(settings, { requireKey });
  if (requireLocal && !isLocalProvider(resolved)) {
    throw Object.assign(
      apiError("Twin data stays local: switch to a local provider (Ollama, LM Studio, llama.cpp on this machine), or opt this twin in to cloud processing in its consent settings.", 403),
      { reason: "twin-local-only" },
    );
  }
  return { ...resolved, role };
}

/** A provider that runs on this machine: not OpenAI, and a loopback base URL. */
export function isLocalProvider(provider) {
  if (!provider || provider.kind === "openai") return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(String(provider.baseUrl || ""));
}

// Both providers for a round; utility falls back to voice if it can't resolve.
export async function resolveProviders(settings, { requireKey = true } = {}) {
  const voice = await resolveActive(settings, "voice", { requireKey });
  if (!settings.utility?.enabled) return { voice, utility: voice };
  try {
    return { voice, utility: await resolveActive(settings, "utility", { requireKey }) };
  } catch (error) {
    console.error(`Utility provider unavailable (${error.message}); using the voice model for everything.`);
    return { voice, utility: voice };
  }
}

// List models at an arbitrary OpenAI-compatible base URL (for remote servers).
export async function listRemoteModels(baseUrl, apiKey = "") {
  const base = String(baseUrl || "").replace(/\/$/, "");
  if (!/^https?:\/\//.test(base)) throw new Error("Base URL must start with http:// or https://");
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  // Ollama's native list is richer; try it first when the URL looks like Ollama.
  try {
    const root = base.replace(/\/v1$/, "");
    const response = await fetchWithTimeout(`${root}/api/tags`, { headers }, 2500);
    if (response.ok) {
      const data = await response.json();
      const models = (data.models || []).map((m) => m.name).filter(Boolean);
      if (models.length) return { kind: "ollama", models };
    }
  } catch {
    // Not Ollama; fall through.
  }
  const response = await fetchWithTimeout(`${base}/models`, { headers }, 2500);
  if (!response.ok) throw new Error(`The server answered ${response.status}`);
  const data = await response.json();
  return { kind: "openai-compatible", models: (data.data || []).map((m) => m.id).filter(Boolean) };
}

// What Ollama currently has loaded in memory (for the co-residency readout).
export async function loadedModels() {
  const local = (await discoverLocal()).find((entry) => entry.kind === "ollama");
  if (!local) return [];
  try {
    const root = local.baseUrl.replace(/\/v1$/, "");
    const response = await fetchWithTimeout(`${root}/api/ps`, {}, 1500);
    if (!response.ok) return [];
    const data = await response.json();
    return (data.models || []).map((m) => ({ name: m.name, sizeVram: m.size_vram || 0, size: m.size || 0, expiresAt: m.expires_at || null }));
  } catch {
    return [];
  }
}

async function resolveForSettings(settings, { requireKey = true } = {}) {
  const wanted = settings.provider || "auto";

  // Claude is chosen explicitly, never by "auto" (auto keeps meaning local
  // first, then OpenAI).
  if (wanted === "anthropic") return resolveAnthropic(settings, { requireKey });

  if (wanted === "openai" || (wanted === "auto" && !(await discoverLocal()).length)) {
    if (!cloudAvailable()) {
      throw Object.assign(
        apiError("No AI provider is available. Start Ollama (or another local server), or add an OpenAI key.", 503),
        { reason: "no-provider" },
      );
    }
    return {
      kind: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: process.env.OPENAI_API_KEY,
      model: settings.openai?.model || process.env.OPENAI_TEXT_MODEL || "gpt-5.6-terra",
      contextTokens: settings.openai?.contextTokens || 100000,
      supportsJsonMode: true,
    };
  }

  if (wanted === "custom") {
    const custom = settings.custom || {};
    if (!custom.baseUrl) throw Object.assign(apiError("Custom provider has no base URL configured.", 503), { reason: "no-provider" });
    if (!custom.model) throw Object.assign(apiError("Custom provider has no model chosen.", 503), { reason: "no-model" });
    return {
      kind: "custom",
      baseUrl: custom.baseUrl.replace(/\/$/, ""),
      apiKey: custom.apiKey || null,
      model: custom.model,
      contextTokens: custom.contextTokens || 8192,
      // Ollama, LM Studio, and llama.cpp behind a URL all honor json_object;
      // set custom.jsonMode=false for a server that doesn't.
      supportsJsonMode: custom.jsonMode !== false,
    };
  }

  const discovered = await discoverLocal();
  const match =
    wanted === "auto"
      ? discovered[0]
      : discovered.find((entry) => entry.kind === wanted);

  if (!match) {
    throw Object.assign(
      apiError(
        wanted === "auto"
          ? "No AI provider is available. Start Ollama (or another local server), or add an OpenAI key."
          : `The ${wanted} server is not reachable.`,
        503,
      ),
      { reason: "no-provider" },
    );
  }

  const configured = settings.local || {};
  const model = pickModel(configured.model, match.models);
  if (!model) {
    throw Object.assign(
      apiError(`${match.kind} is running but has no models. Pull one first (e.g. "ollama pull mistral-small3.2").`, 503),
      { reason: "no-model" },
    );
  }

  return {
    kind: match.kind,
    baseUrl: match.baseUrl,
    apiKey: null,
    model,
    contextTokens: configured.contextTokens || 8192,
    // Ollama only: how long to keep the model resident after a call.
    keepAlive: configured.keepAlive || "30m",
    // llama.cpp enforces JSON via grammar; KoboldCpp's compat layer is inconsistent.
    supportsJsonMode: ["ollama", "lmstudio", "llamacpp"].includes(match.kind),
  };
}

// Tests only: a stand-in for the Anthropic SDK client (no network). The
// server never sets it.
let anthropicClientFactory = null;
export function setAnthropicClientFactory(fn) {
  anthropicClientFactory = fn;
}

// One chat-completions client for every backend, streaming or not.
// The flywheel registers a tee here (server only); every call's inputs and
// output are handed to it. The demo build never registers one.
let callTee = null;
export function setCallTee(fn) {
  callTee = fn;
}

// Usage accounting: every Claude reply's token counts ({ tag, role, model,
// usage }, never text) go to this listener when one is registered — the
// server's per-request scope (server/lib/usage-scope.js) or a script's own.
let usageListener = null;
export function setUsageListener(fn) {
  usageListener = fn;
}
function reportUsage(tag, provider, message) {
  if (!usageListener || !message?.usage) return;
  try {
    usageListener({ tag: tag || "", role: provider?.role || "", model: message.model || provider?.model || null, usage: message.usage });
  } catch (error) {
    console.error("Usage listener failed", error);
  }
}

// onDelta(text) fires per content chunk when stream is true.
// Returns the full assistant text. `tag` labels the call's purpose for the
// flywheel (speak/director/review/judge/…); it is never sent to the model.
export async function chatCompletion(options) {
  if (!callTee) return chatCompletionInner(options);
  const started = Date.now();
  let output = "";
  let aborted = false;
  let failure = null;
  try {
    output = await chatCompletionInner(options);
    return output;
  } catch (error) {
    if (error?.name === "AbortError") aborted = true;
    else failure = error?.message || String(error);
    throw error;
  } finally {
    try {
      callTee({
        tag: options.tag || "",
        role: options.provider?.role || "",
        provider: { kind: options.provider?.kind, model: options.provider?.model, contextTokens: options.provider?.contextTokens },
        system: options.system,
        messages: options.messages,
        output,
        aborted,
        error: failure,
        durationMs: Date.now() - started,
        temperature: options.temperature,
        maxTokens: options.maxTokens,
        responseFormat: options.responseFormat?.type || null,
      });
    } catch (teeError) {
      console.error("Flywheel tee failed", teeError);
    }
  }
}

async function chatCompletionInner({
  provider,
  system,
  messages,
  temperature,
  maxTokens,
  stream = false,
  onDelta,
  responseFormat,
  presencePenalty,
  frequencyPenalty,
  signal,
  effort,
  onResponse,
  tag,
  cache,
}) {
  if (provider.kind === "ollama") {
    return ollamaChat({ provider, system, messages, temperature, maxTokens, stream, onDelta, responseFormat, presencePenalty, frequencyPenalty, signal });
  }
  // The browser demo registers an in-page engine (WebLLM) under this kind;
  // the server never resolves a provider to it.
  if (provider.kind === "webllm") {
    if (!browserChat) throw apiError("The in-browser engine is not loaded yet", 503);
    return browserChat({ provider, system, messages, temperature, maxTokens, stream, onDelta, responseFormat, signal });
  }

  // First-class Anthropic (frontier) provider via the official SDK — used for
  // frontier judge/interrogator seats and frontier-voice experiment arms.
  // Lazily imported so the demo bundle never pulls the SDK in. Note: Claude 5
  // models reject `temperature`, run adaptive thinking by default, and return
  // content as typed blocks; JSON needs ride on the prompt + parseWithRepair
  // (supportsJsonMode should be false on these providers).
  //
  // Two optional, opt-in fields (the cloud mint, server/lib/mint-call.js):
  // `effort` sends output_config.effort; `onResponse` receives the reply's
  // metadata (model, usage, stop_reason, stop_details, max_tokens sent),
  // never its text. Absent, the request and the return value are as before.
  //
  // `cache` (optional) is a prompt-cache plan (server/lib/prompt-cache.js):
  // where the stable prefix of the system / one message ends. With caching on
  // it repackages that string as marked text blocks of the SAME text; with
  // caching off, or no plan, the request is exactly as before.
  if (provider.kind === "anthropic") {
    const client = anthropicClientFactory
      ? anthropicClientFactory(provider)
      : new (await import("@anthropic-ai/sdk")).default({ apiKey: provider.apiKey || process.env.ANTHROPIC_API_KEY });
    const cacheConfig = provider.promptCache || promptCacheFromEnv();
    if (provider.settingsSeat) {
      return anthropicSettingsSeat({ client, provider, system, messages, maxTokens, stream, onDelta, signal, effort, onResponse, tag, cache, cacheConfig });
    }
    const request = {
      model: provider.model,
      max_tokens: Math.min(Math.max(maxTokens || 4096, 256), 32000),
      system,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    };
    if (effort) request.output_config = { effort };
    const sent = applyPromptCache(request, cache, cacheConfig);
    const report = (message) => {
      reportUsage(tag, provider, message);
      onResponse?.({
        model: message?.model ?? null,
        usage: message?.usage ?? null,
        stop_reason: message?.stop_reason ?? null,
        stop_details: message?.stop_details ?? null,
        max_tokens: request.max_tokens,
      });
    };
    if (!stream) {
      const response = await client.messages.create(sent, { signal });
      report(response);
      return response.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    }
    const streaming = client.messages.stream(sent, { signal });
    streaming.on("text", (delta) => onDelta?.(delta));
    const final = await streaming.finalMessage();
    report(final);
    return final.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  }

  const headers = { "Content-Type": "application/json" };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;

  const body = {
    model: provider.model,
    messages: [{ role: "system", content: system }, ...messages],
    temperature,
    max_tokens: maxTokens,
    stream,
  };
  if (provider.kind === "openai") {
    body.user = safetyIdentifier();
  }
  if (typeof presencePenalty === "number" && presencePenalty !== 0) body.presence_penalty = presencePenalty;
  if (typeof frequencyPenalty === "number" && frequencyPenalty !== 0) body.frequency_penalty = frequencyPenalty;
  // "Thinking" models (Qwen3/3.5, Gemma 4, DeepSeek-R1…) otherwise spend the whole
  // token budget on hidden reasoning and return empty content — for character
  // lines as much as for JSON. Ollama honors reasoning_effort: "none"; other
  // local servers ignore the field harmlessly. Cloud keeps its own defaults.
  if (provider.kind !== "openai") body.reasoning_effort = "none";
  if (responseFormat && provider.supportsJsonMode) {
    body.response_format = responseFormat;
  }

  const response = await fetch(`${provider.baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    let detail = "";
    try {
      const data = await response.json();
      detail = data?.error?.message || data?.error || "";
    } catch {
      // Non-JSON error body; ignore.
    }
    console.error(`Provider ${provider.kind} error`, response.status, detail);
    throw apiError("The figure could not answer just now", 502);
  }

  if (!stream) {
    const data = await response.json();
    return (data.choices?.[0]?.message?.content || "").trim();
  }

  // SSE stream: parse "data: {...}" lines, accumulate deltas.
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  let buffer = "";
  let full = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newlineIndex;
    while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload);
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) {
          full += delta;
          onDelta?.(delta);
        }
      } catch {
        // Partial or malformed chunk; skip.
      }
    }
  }

  return full.trim();
}

function seatError(message, reason, extra = {}) {
  // exposeMessage: the chat route passes these words to the stream's error
  // event instead of its generic "could not answer" line.
  return Object.assign(apiError(message, 502), { reason, exposeMessage: true, ...extra });
}

function textOf(message) {
  return (Array.isArray(message?.content) ? message.content : []).filter((b) => b?.type === "text").map((b) => b.text).join("").trim();
}

/**
 * One call on a Claude seat chosen in settings (provider.settingsSeat).
 *   - max_tokens: the seat's budget (thinking headroom + reply), or the
 *     caller's request when larger; capped at ANTHROPIC_SETTINGS_CAP;
 *   - output_config.effort from the call or the seat; no sampling parameters
 *     (temperature/top_p/penalties are never sent to Claude);
 *   - always streamed (no SDK long-request limit); deltas forwarded only when
 *     the caller asked to stream;
 *   - stop_reason "refusal" → a refusal error at once (no fallback model: a
 *     reply silently produced by another model would corrupt a measurement);
 *     "max_tokens" with no text → a budget error naming the setting to raise;
 *     an empty reply on a normal stop → one retry, then an error (rule 29).
 */
async function anthropicSettingsSeat({ client, provider, system, messages, maxTokens, stream, onDelta, signal, effort, onResponse, tag, cache, cacheConfig }) {
  const budget = Math.min(Math.max(Number(maxTokens) || 0, Number(provider.maxTokens) || ANTHROPIC_DEFAULTS.maxTokens), ANTHROPIC_SETTINGS_CAP);
  let request = {
    model: provider.model,
    max_tokens: budget,
    system,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
  };
  const chosenEffort = effort || provider.effort || null;
  if (chosenEffort) request.output_config = { effort: chosenEffort };
  request = applyPromptCache(request, cache, cacheConfig);
  const setting = provider.role === "utility" ? "utility.maxTokens" : "anthropic.maxTokens";
  for (let attempt = 0; ; attempt += 1) {
    let final;
    try {
      const streaming = client.messages.stream(request, { signal });
      if (stream) streaming.on("text", (delta) => onDelta?.(delta));
      final = await streaming.finalMessage();
    } catch (error) {
      // The SDK's abort error is not named AbortError; the chat route keys its
      // planned interruptions and client disconnects on that name.
      if (signal?.aborted || error?.name === "AbortError") throw Object.assign(new Error("aborted"), { name: "AbortError", cause: error });
      const status = error?.status ? ` ${error.status}` : "";
      throw seatError(`Claude API error${status} on ${provider.model}: ${String(error?.message || error).slice(0, 300)}`, "anthropic-api-error", { cause: error });
    }
    reportUsage(tag, provider, final);
    onResponse?.({
      model: final?.model ?? null,
      usage: final?.usage ?? null,
      stop_reason: final?.stop_reason ?? null,
      stop_details: final?.stop_details ?? null,
      max_tokens: budget,
      attempt,
    });
    const stop = final?.stop_reason ?? null;
    const text = textOf(final);
    if (stop === "refusal") {
      const category = final?.stop_details?.category || "unspecified";
      throw seatError(`${provider.model} declined to answer (stop_reason "refusal", category "${category}"). No fallback model is tried; nothing from this reply is kept.`, "anthropic-refusal", { stopReason: "refusal", category });
    }
    if (text) return text;
    if (stop === "max_tokens") {
      throw seatError(`${provider.model} spent the whole max_tokens budget (${budget}) on thinking and returned no text. Raise ${setting} in data/settings.json (or lower the effort).`, "anthropic-budget", { stopReason: "max_tokens", budget });
    }
    if (attempt === 0) continue;
    throw seatError(`${provider.model} returned an empty reply twice (stop_reason "${stop}"; max_tokens ${budget}). Nothing was kept.`, "anthropic-empty", { stopReason: stop, budget });
  }
}

// Ollama's native chat API. Used instead of its OpenAI-compatible endpoint so
// each call can size its own context window (num_ctx) — a small utility model
// then loads with a small KV cache and stays resident beside the big voice
// model instead of evicting it — and so thinking is switched off outright.
async function ollamaChat({ provider, system, messages, temperature, maxTokens, stream, onDelta, responseFormat, presencePenalty, frequencyPenalty, signal }) {
  const root = provider.baseUrl.replace(/\/v1$/, "");
  const options = { temperature, num_predict: maxTokens, num_ctx: provider.contextTokens };
  if (typeof presencePenalty === "number" && presencePenalty !== 0) options.presence_penalty = presencePenalty;
  if (typeof frequencyPenalty === "number" && frequencyPenalty !== 0) options.frequency_penalty = frequencyPenalty;
  const body = {
    model: provider.model,
    messages: [{ role: "system", content: system }, ...messages],
    stream,
    options,
    think: false,
    keep_alive: provider.keepAlive || "30m",
  };
  if (responseFormat?.type === "json_object") body.format = "json";

  const response = await fetch(`${root}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    let detail = "";
    try {
      detail = (await response.json())?.error || "";
    } catch {
      // ignore
    }
    console.error("Provider ollama error", response.status, detail);
    throw apiError("The figure could not answer just now", 502);
  }
  if (!stream) {
    const data = await response.json();
    return (data.message?.content || "").trim();
  }
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  let buffer = "";
  let full = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIndex;
    while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        const delta = parsed.message?.content;
        if (delta) {
          full += delta;
          onDelta?.(delta);
        }
      } catch {
        // Partial chunk; skip.
      }
    }
  }
  return full.trim();
}
