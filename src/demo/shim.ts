// The demo's server: a fetch interceptor that answers /api/* in the page.
// Everything the static build can honestly do is implemented; everything else
// returns a friendly 501.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { allVariables } from "../../server/lib/compile.js";
import { demoSettings, saveDemoSettings, webgpuAvailable, webllmStatus } from "./engine";
import { listFigures, listScenarios, loadFigure } from "./packages";
import { runDemoRound } from "./round";

const realFetch = window.fetch.bind(window);

function json(payload: any, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

const notInDemo = (what = "That part of the app") => json({ error: `${what} needs the full local app — clone github.com/colinfizgig/ships-of-thespis and run npm start.` }, 501);

const SAVED_KEY = "thespis-demo-scenarios";
function savedScenarios(): Record<string, any[]> {
  try {
    return JSON.parse(window.localStorage.getItem(SAVED_KEY) || "{}");
  } catch {
    return {};
  }
}
function writeSavedScenarios(all: Record<string, any[]>) {
  try {
    window.localStorage.setItem(SAVED_KEY, JSON.stringify(all));
  } catch {
    // private mode
  }
}

async function handle(url: URL, init: RequestInit | undefined): Promise<Response> {
  const method = (init?.method || "GET").toUpperCase();
  const path = url.pathname.replace(/\/$/, "");
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;

  if (path === "/api/figures") return json({ figures: listFigures() });

  if (path === "/api/status") {
    const s = demoSettings();
    const web = webllmStatus();
    const active =
      s.engine === "ollama"
        ? { kind: "ollama", model: s.ollama.model || "(pick a model)", contextTokens: s.ollama.contextTokens, baseUrl: s.ollama.baseUrl }
        : s.engine === "openai"
          ? { kind: "custom", model: s.openai.model, contextTokens: s.openai.contextTokens, baseUrl: s.openai.baseUrl }
          : { kind: "webllm", model: s.webllmModel, contextTokens: 4096 };
    return json({
      demo: true,
      local: { available: s.engine !== "webllm" || web.state === "ready", kind: active.kind, baseUrl: active.baseUrl || "", models: [], all: [] },
      cloud: { available: false },
      provider: s.engine,
      active,
      utility: null,
      routing: false,
      loaded: [],
      retrieval: { enabled: false, embedder: null },
      webllm: { ...web, supported: webgpuAvailable() },
    });
  }

  if (path === "/api/settings") {
    if (method === "PUT" && body?.settings) saveDemoSettings(body.settings.demo || demoSettings());
    return json({ settings: { formatVersion: 1, provider: demoSettings().engine, generation: { temperature: 0.8, maxTokens: 700 }, demo: demoSettings() } });
  }

  const variables = path.match(/^\/api\/characters\/([a-z0-9-]+)\/variables$/);
  if (variables) {
    try {
      return json({ variables: allVariables(loadFigure(variables[1])) });
    } catch {
      return json({ error: "Unknown figure" }, 404);
    }
  }

  const scenarios = path.match(/^\/api\/characters\/([a-z0-9-]+)\/scenarios$/);
  if (scenarios) {
    const id = scenarios[1];
    if (method === "POST") {
      const all = savedScenarios();
      const slug = String(body?.name || "scenario").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "scenario";
      const scenario = { formatVersion: 3, id: slug, ...body, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      all[id] = [...(all[id] || []).filter((s) => s.id !== slug), scenario];
      writeSavedScenarios(all);
      return json({ scenario });
    }
    return json({ scenarios: [...listScenarios(id), ...(savedScenarios()[id] || [])] });
  }

  const scenarioOne = path.match(/^\/api\/characters\/([a-z0-9-]+)\/scenarios\/([a-z0-9-]+)$/);
  if (scenarioOne && method === "DELETE") {
    const all = savedScenarios();
    all[scenarioOne[1]] = (all[scenarioOne[1]] || []).filter((s) => s.id !== scenarioOne[2]);
    writeSavedScenarios(all);
    return json({ ok: true });
  }

  if (/^\/api\/characters\/[a-z0-9-]+\/memories$/.test(path)) return json({ enabled: false, memories: [] });
  if (/^\/api\/characters\/[a-z0-9-]+\/memories\/enabled$/.test(path)) return json({ enabled: false });
  if (/^\/api\/characters\/[a-z0-9-]+\/memories\/distill$/.test(path)) return json({ ok: true, memories: [] });
  if (/^\/api\/characters\/[a-z0-9-]+\/growth$/.test(path)) return json({ enabled: false, traitEntries: [], amendments: [], effective: {} });
  if (/^\/api\/characters\/[a-z0-9-]+\/growth\//.test(path)) return json({ enabled: false, traitEntries: [], amendments: [], effective: {} });
  if (/^\/api\/characters\/[a-z0-9-]+\/brief\/draft$/.test(path)) return notInDemo("Drafting a brief");
  if (/^\/api\/characters\/[a-z0-9-]+$/.test(path) && method === "DELETE") return notInDemo("Deleting characters");

  if (path === "/api/sessions" && method === "GET") return json({ sessions: [] });
  if (path.startsWith("/api/sessions")) return json({ ok: true, session: null });
  if (path === "/api/realtime-token") return json({ error: "Voice needs the full local app.", reason: "no-cloud" }, 503);
  if (path === "/api/providers/models") return json({ models: [] });

  if (path === "/api/chat" && method === "POST") {
    const abort = new AbortController();
    if (init?.signal) {
      if (init.signal.aborted) abort.abort();
      else init.signal.addEventListener("abort", () => abort.abort(), { once: true });
    }
    const stream = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        const emit = (payload: any) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
          } catch {
            // stream already closed (cut in / navigation)
          }
        };
        runDemoRound(body, emit, abort.signal)
          .catch((error) => {
            if (error?.name !== "AbortError") {
              console.error(error);
              emit({ type: "error", error: error instanceof Error ? error.message : "The figure could not answer just now" });
            }
          })
          .finally(() => {
            try {
              controller.close();
            } catch {
              // already closed
            }
          });
      },
      cancel() {
        abort.abort();
      },
    });
    return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  }

  return notInDemo();
}

window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(raw, window.location.href);
  if (url.origin === window.location.origin && url.pathname.startsWith("/api/")) {
    return handle(url, init ?? (input instanceof Request ? { method: input.method } : undefined)).catch(
      (error) => new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Demo error" }), { status: 500, headers: { "Content-Type": "application/json" } }),
    );
  }
  return realFetch(input as any, init);
}) as typeof window.fetch;
