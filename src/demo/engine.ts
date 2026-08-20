// Demo engines: WebLLM in-page, local Ollama over CORS, or the visitor's own
// OpenAI-compatible key. Settings persist in localStorage; the WebLLM engine
// is a lazy singleton whose download progress is broadcast to the UI.
import { setBrowserChat } from "../../server/lib/providers.js";

export type DemoEngine = "webllm" | "ollama" | "openai";

export interface DemoSettings {
  engine: DemoEngine;
  webllmModel: string;
  /** "full" runs director + inner life + review; "fast" is speaker-only. */
  pipeline?: "full" | "fast";
  ollama: { baseUrl: string; model: string; contextTokens: number };
  openai: { baseUrl: string; apiKey: string; model: string; contextTokens: number };
}

export const WEBLLM_MODELS = [
  { id: "Llama-3.1-8B-Instruct-q4f16_1-MLC", label: "Llama 3.1 8B (quantized, ~4.6 GB download — needs a real GPU)", contextWindow: 12288 },
  { id: "Llama-3.2-3B-Instruct-q4f16_1-MLC", label: "Llama 3.2 3B (~1.8 GB — lighter machines)", contextWindow: 10240 },
];
export function webllmWindow(model: string): number {
  return WEBLLM_MODELS.find((m) => m.id === model)?.contextWindow || 10240;
}

const KEY = "thespis-demo-settings";

export function demoSettings(): DemoSettings {
  const defaults: DemoSettings = {
    engine: "webllm",
    webllmModel: WEBLLM_MODELS[0].id,
    pipeline: "full",
    ollama: { baseUrl: "http://localhost:11434", model: "", contextTokens: 16384 },
    openai: { baseUrl: "https://api.openai.com/v1", apiKey: "", model: "gpt-4o-mini", contextTokens: 100000 },
  };
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return defaults;
    const stored = JSON.parse(raw);
    return {
      ...defaults,
      ...stored,
      ollama: { ...defaults.ollama, ...(stored.ollama || {}) },
      openai: { ...defaults.openai, ...(stored.openai || {}) },
    };
  } catch {
    return defaults;
  }
}

export function saveDemoSettings(next: DemoSettings) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // private mode
  }
  window.dispatchEvent(new CustomEvent("thespis-demo-settings"));
}

// The provider object handed to the shared chatCompletion().
export function demoProvider() {
  const s = demoSettings();
  if (s.engine === "ollama") {
    return { kind: "ollama", baseUrl: s.ollama.baseUrl.replace(/\/$/, "") + "/v1", model: s.ollama.model, contextTokens: s.ollama.contextTokens, keepAlive: "30m" };
  }
  if (s.engine === "openai") {
    return { kind: "custom", baseUrl: s.openai.baseUrl.replace(/\/$/, ""), apiKey: s.openai.apiKey, model: s.openai.model, contextTokens: s.openai.contextTokens, supportsJsonMode: true };
  }
  return { kind: "webllm", model: s.webllmModel, contextTokens: webllmWindow(s.webllmModel) };
}

// ---------------------------------------------------------------------------
// WebLLM singleton
// ---------------------------------------------------------------------------

export interface WebllmStatus {
  state: "idle" | "loading" | "ready" | "error" | "unsupported";
  model: string | null;
  progress: number;
  text: string;
}

let status: WebllmStatus = { state: "idle", model: null, progress: 0, text: "" };
let enginePromise: Promise<any> | null = null;
let engineModel: string | null = null;

export function webllmStatus(): WebllmStatus {
  return status;
}

function setStatus(next: Partial<WebllmStatus>) {
  status = { ...status, ...next };
  window.dispatchEvent(new CustomEvent("thespis-webllm-status"));
}

export function webgpuAvailable(): boolean {
  return typeof navigator !== "undefined" && "gpu" in navigator;
}

async function getEngine(model: string) {
  if (!webgpuAvailable()) {
    setStatus({ state: "unsupported", text: "This browser has no WebGPU — use desktop Chrome or Edge, or pick the Ollama / API-key engine." });
    throw new Error("WebGPU is not available in this browser");
  }
  if (enginePromise && engineModel === model) return enginePromise;
  engineModel = model;
  setStatus({ state: "loading", model, progress: 0, text: "Preparing the model…" });
  enginePromise = import("@mlc-ai/web-llm").then((webllm) =>
    webllm.CreateMLCEngine(
      model,
      {
        initProgressCallback: (report: { progress: number; text: string }) => {
          setStatus({ state: "loading", progress: report.progress, text: report.text });
        },
      },
      // The prebuilt configs default lower. Sized per model, with headroom
      // over the compiler's estimate (chars/4 undercounts real Llama tokens).
      { context_window_size: webllmWindow(model) },
    ),
  );
  try {
    const engine = await enginePromise;
    setStatus({ state: "ready", progress: 1, text: "Ready" });
    return engine;
  } catch (error) {
    enginePromise = null;
    engineModel = null;
    setStatus({ state: "error", text: error instanceof Error ? error.message : "The model failed to load" });
    throw error;
  }
}

/** Load (or switch) the WebLLM model ahead of the first line. */
export function preloadWebllm(): Promise<unknown> {
  return getEngine(demoSettings().webllmModel);
}

// chatCompletion-compatible bridge, registered with the shared provider layer.
function translateWebllmError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/context/i.test(message) && /window|size|exceed/i.test(message)) {
    return new Error("The prompt outgrew the in-page model's context window — reload the page so the model reloads with a fresh window, or switch to the Ollama / API-key engine.");
  }
  return error instanceof Error ? error : new Error(message);
}

async function webllmChat({ provider, system, messages, temperature, maxTokens, stream, onDelta, responseFormat, signal }: any): Promise<string> {
  const engine = await getEngine(provider.model);
  const request: any = {
    messages: [{ role: "system", content: system }, ...messages],
    temperature,
    max_tokens: maxTokens,
    stream: Boolean(stream),
  };
  // WebLLM's grammar compiler wants a schema string and crashes on a bare
  // json_object request; skip grammar mode and steer + repair instead (the
  // shared parseWithRepair path already handles providers without JSON mode).
  if (responseFormat?.type === "json_object") {
    const last = request.messages[request.messages.length - 1];
    if (last?.role === "user") last.content += "\n\nReturn ONLY the JSON object — no prose, no code fences.";
  }
  try {
    if (!stream) {
      const reply = await engine.chat.completions.create(request);
      return (reply.choices?.[0]?.message?.content || "").trim();
    }
  } catch (error) {
    throw translateWebllmError(error);
  }
  const chunks = await engine.chat.completions.create(request).catch((error: unknown) => {
    throw translateWebllmError(error);
  });
  let full = "";
  for await (const chunk of chunks) {
    if (signal?.aborted) {
      try {
        await engine.interruptGenerate();
      } catch {
        // best effort
      }
      const abort = new Error("aborted");
      abort.name = "AbortError";
      throw abort;
    }
    const delta = chunk.choices?.[0]?.delta?.content;
    if (delta) {
      full += delta;
      onDelta?.(delta);
    }
  }
  return full.trim();
}

setBrowserChat(webllmChat);
