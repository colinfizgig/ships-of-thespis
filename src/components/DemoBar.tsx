// The demo's engine picker: WebLLM in this page, Ollama on the visitor's
// machine, or their own OpenAI-compatible key. Rendered only in demo builds.
import { useEffect, useState } from "react";
import { WEBLLM_MODELS, demoSettings, preloadWebllm, saveDemoSettings, webgpuAvailable, webllmStatus } from "../demo/engine";
import type { DemoSettings } from "../demo/engine";

export function DemoBar() {
  const [settings, setSettings] = useState<DemoSettings>(() => demoSettings());
  const [web, setWeb] = useState(() => webllmStatus());
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaError, setOllamaError] = useState<string | null>(null);

  useEffect(() => {
    const onStatus = () => setWeb({ ...webllmStatus() });
    const onSettings = () => setSettings(demoSettings());
    window.addEventListener("thespis-webllm-status", onStatus);
    window.addEventListener("thespis-demo-settings", onSettings);
    return () => {
      window.removeEventListener("thespis-webllm-status", onStatus);
      window.removeEventListener("thespis-demo-settings", onSettings);
    };
  }, []);

  const update = (next: DemoSettings) => {
    setSettings(next);
    saveDemoSettings(next);
  };

  const probeOllama = async (baseUrl: string) => {
    setOllamaError(null);
    try {
      const response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/tags`);
      const data = await response.json();
      const models = (data.models || []).map((m: { name: string }) => m.name);
      setOllamaModels(models);
      if (models.length && !settings.ollama.model) update({ ...settings, ollama: { ...settings.ollama, model: models[0] } });
      if (!models.length) setOllamaError("Ollama answered, but no models are installed — `ollama pull llama3.1:8b`.");
    } catch {
      setOllamaModels([]);
      setOllamaError(
        "Could not reach Ollama. Make sure it is running, and that it allows this page: set OLLAMA_ORIGINS to this site's origin (or *) and restart Ollama.",
      );
    }
  };

  useEffect(() => {
    if (settings.engine === "ollama") void probeOllama(settings.ollama.baseUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.engine]);

  return (
    <section className="demo-bar">
      <div className="demo-bar-head">
        <h2>This is the demo</h2>
        <p>
          Everything runs in your browser — nothing you write leaves your machine. Pick an engine below. The full app (voice, worlds, the character
          wizard, memory, growth, the evaluation harness) runs locally: <a href="https://github.com/colinfizgig/ships-of-thespis">clone it from GitHub</a>.
        </p>
      </div>
      <div className="demo-engines" role="radiogroup" aria-label="Demo engine">
        <button className={settings.engine === "webllm" ? "active" : ""} onClick={() => update({ ...settings, engine: "webllm" })}>
          In this page <small>WebLLM · no install</small>
        </button>
        <button className={settings.engine === "ollama" ? "active" : ""} onClick={() => update({ ...settings, engine: "ollama" })}>
          Ollama on your machine <small>your local models</small>
        </button>
        <button className={settings.engine === "openai" ? "active" : ""} onClick={() => update({ ...settings, engine: "openai" })}>
          Your own key <small>OpenAI-compatible</small>
        </button>
      </div>

      {settings.engine === "webllm" && (
        <div className="demo-engine-detail">
          {!webgpuAvailable() ? (
            <p className="demo-warn">This browser has no WebGPU — use desktop Chrome or Edge, or pick another engine.</p>
          ) : (
            <>
              <label>
                Model
                <select value={settings.webllmModel} onChange={(event) => update({ ...settings, webllmModel: event.target.value })}>
                  {WEBLLM_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </label>
              {web.state === "idle" && (
                <button className="demo-load" onClick={() => void preloadWebllm().catch(() => undefined)}>Download &amp; load the model</button>
              )}
              {web.state === "loading" && (
                <div className="demo-progress">
                  <span style={{ width: `${Math.round(web.progress * 100)}%` }} />
                  <em>{web.text}</em>
                </div>
              )}
              {web.state === "ready" && <p className="demo-ok">Model loaded — take the stage below. It stays cached for next time.</p>}
              <label>
                Round
                <select value={settings.pipeline || "full"} onChange={(event) => update({ ...settings, pipeline: event.target.value as "full" | "fast" })}>
                  <option value="full">Full — director, inner life, review (2–3 model calls)</option>
                  <option value="fast">Fast — the character alone (1 call, about twice the speed)</option>
                </select>
              </label>
              {web.state === "error" && <p className="demo-warn">{web.text}</p>}
              <p className="demo-note">First load downloads the weights (cached by the browser afterwards). An 8B model wants a real GPU; on smaller machines pick the 3B. Each reply re-reads the character's whole prompt, so expect a pause before the words come — the Fast round or the 3B trims it, and the Ollama engine is much quicker.</p>
            </>
          )}
        </div>
      )}

      {settings.engine === "ollama" && (
        <div className="demo-engine-detail">
          <label>
            Ollama address
            <input
              value={settings.ollama.baseUrl}
              onChange={(event) => update({ ...settings, ollama: { ...settings.ollama, baseUrl: event.target.value } })}
              onBlur={() => void probeOllama(settings.ollama.baseUrl)}
            />
          </label>
          <label>
            Model
            {ollamaModels.length ? (
              <select value={settings.ollama.model} onChange={(event) => update({ ...settings, ollama: { ...settings.ollama, model: event.target.value } })}>
                {ollamaModels.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            ) : (
              <input value={settings.ollama.model} placeholder="llama3.1:8b" onChange={(event) => update({ ...settings, ollama: { ...settings.ollama, model: event.target.value } })} />
            )}
          </label>
          {ollamaError ? <p className="demo-warn">{ollamaError}</p> : <p className="demo-ok">Ollama reachable — {ollamaModels.length} model{ollamaModels.length === 1 ? "" : "s"}.</p>}
          <p className="demo-note">
            Hosted pages may talk to your local Ollama only if it allows the origin: set the environment variable <code>OLLAMA_ORIGINS=*</code> (or this
            site's origin) before starting Ollama. A 12B+ model here gets you close to the full experience.
          </p>
        </div>
      )}

      {settings.engine === "openai" && (
        <div className="demo-engine-detail">
          <label>
            Base URL
            <input value={settings.openai.baseUrl} onChange={(event) => update({ ...settings, openai: { ...settings.openai, baseUrl: event.target.value } })} />
          </label>
          <label>
            API key
            <input type="password" value={settings.openai.apiKey} placeholder="sk-…" onChange={(event) => update({ ...settings, openai: { ...settings.openai, apiKey: event.target.value } })} />
          </label>
          <label>
            Model
            <input value={settings.openai.model} onChange={(event) => update({ ...settings, openai: { ...settings.openai, model: event.target.value } })} />
          </label>
          <p className="demo-note">The key stays in this browser's storage and is sent only to the base URL above (OpenAI, Groq, Together, a remote Ollama — anything OpenAI-compatible).</p>
        </div>
      )}
    </section>
  );
}
