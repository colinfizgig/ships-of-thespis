import { useEffect, useRef, useState } from "react";
import type { ProviderStatus } from "../types";

const PROVIDER_LABELS: Record<string, string> = {
  ollama: "Ollama",
  lmstudio: "LM Studio",
  koboldcpp: "KoboldCpp",
  llamacpp: "llama.cpp",
  custom: "Remote",
  openai: "OpenAI",
};

interface UtilitySettings {
  enabled: boolean;
  provider: string;
  model: string;
  contextTokens: number;
  baseUrl: string;
  apiKey: string;
}

const DEFAULT_UTILITY: UtilitySettings = { enabled: false, provider: "auto", model: "", contextTokens: 8192, baseUrl: "", apiKey: "" };

function gb(bytes: number) {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export function StatusBadge({
  status,
  onStatusChange,
}: {
  status: ProviderStatus | null;
  onStatusChange: (status: ProviderStatus) => void;
}) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState("auto");
  const [model, setModel] = useState("");
  const [contextTokens, setContextTokens] = useState(8192);
  const [temperature, setTemperature] = useState(0.8);
  const [custom, setCustom] = useState({ baseUrl: "", apiKey: "", model: "", contextTokens: 8192 });
  const [customModels, setCustomModels] = useState<string[]>([]);
  const [customError, setCustomError] = useState<string | null>(null);
  const [utility, setUtility] = useState<UtilitySettings>(DEFAULT_UTILITY);
  const [utilityRemoteModels, setUtilityRemoteModels] = useState<string[]>([]);
  const [utilityRemoteError, setUtilityRemoteError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    fetch("/api/settings")
      .then((response) => response.json())
      .then((data) => {
        if (!data?.settings) return;
        setProvider(data.settings.provider || "auto");
        setModel(data.settings.local?.model || "");
        setContextTokens(data.settings.local?.contextTokens ?? 8192);
        setTemperature(data.settings.generation?.temperature ?? 0.8);
        setCustom({ baseUrl: "", apiKey: "", model: "", contextTokens: 8192, ...(data.settings.custom || {}) });
        setUtility({ ...DEFAULT_UTILITY, ...(data.settings.utility || {}) });
      })
      .catch(() => undefined);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const save = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const refreshed = await fetch("/api/status?refresh=1").then((response) => response.json());
      onStatusChange(refreshed);
    } catch {
      // Status refresh failure is non-fatal.
    } finally {
      setSaving(false);
    }
  };

  const fetchRemote = async (baseUrl: string, apiKey: string, set: (models: string[]) => void, setError: (e: string | null) => void) => {
    if (!baseUrl.trim()) return;
    setError(null);
    try {
      const data = await fetch(`/api/providers/models?baseUrl=${encodeURIComponent(baseUrl.trim())}&apiKey=${encodeURIComponent(apiKey || "")}`).then((r) => r.json());
      if (data.error) setError(data.error);
      set(Array.isArray(data.models) ? data.models : []);
    } catch {
      setError("Could not reach that server");
      set([]);
    }
  };

  const saveUtility = (patch: Partial<UtilitySettings>) => {
    const next = { ...utility, ...patch };
    setUtility(next);
    void save({ utility: next });
  };

  const active = status?.active;
  const label = active
    ? `${PROVIDER_LABELS[active.kind] || active.kind} · ${active.model}${status?.utility ? ` + ${status.utility.model}` : ""}`
    : "No AI provider";
  const dotClass = active ? (active.kind === "openai" ? "cloud" : "local") : "offline";

  const discovered = status?.local?.all || [];
  // Model list follows the chosen server (or the auto-selected first one).
  const selectedLocal =
    (provider !== "auto" && provider !== "openai" && provider !== "custom" ? discovered.find((entry) => entry.kind === provider) : null) ||
    (provider === "custom" ? null : discovered[0]) ||
    null;
  const utilityLocal =
    (utility.provider !== "auto" && utility.provider !== "openai" && utility.provider !== "custom" ? discovered.find((entry) => entry.kind === utility.provider) : null) ||
    (utility.provider === "custom" || utility.provider === "openai" ? null : discovered[0]) ||
    null;
  const loaded = status?.loaded || [];
  const coResident =
    status?.utility && active && loaded.length
      ? loaded.some((m) => m.name === active.model || m.name.startsWith(`${active.model}:`)) && loaded.some((m) => m.name === status.utility!.model || m.name.startsWith(`${status.utility!.model}:`))
      : null;

  const providerOptions = (
    <>
      <option value="auto">Auto (local first)</option>
      <option value="ollama">Ollama</option>
      <option value="llamacpp">llama.cpp</option>
      <option value="lmstudio">LM Studio</option>
      <option value="koboldcpp">KoboldCpp</option>
      <option value="custom">Remote / custom URL</option>
      <option value="openai">OpenAI cloud</option>
    </>
  );

  return (
    <div className="status-badge-wrap" ref={panelRef}>
      <button
        className={`status-badge ${dotClass}`}
        onClick={() => setOpen((current) => !current)}
        title="AI provider settings"
      >
        <span className="status-dot" aria-hidden="true" />
        <span className="status-label">{label}</span>
      </button>

      {open && (
        <div className="status-panel" role="dialog" aria-label="AI provider settings">
          <div className="status-row">
            <span>Local</span>
            <strong>
              {discovered.length
                ? discovered.map((entry) => `${PROVIDER_LABELS[entry.kind] || entry.kind} ✓`).join(" · ")
                : "Not detected"}
            </strong>
          </div>
          <div className="status-row">
            <span>Cloud</span>
            <strong>{status?.cloud?.available ? "OpenAI key present ✓" : "No key"}</strong>
          </div>
          {status?.retrieval && (
            <div className="status-row">
              <span>Retrieval</span>
              <strong>{status.retrieval.embedder ? `${status.retrieval.embedder.replace(/^ollama:/, "")} ✓` : "no embedding model (ollama pull nomic-embed-text)"}</strong>
            </div>
          )}

          <h4 className="status-heading">Voice — the characters' lines</h4>

          <label className="status-field">
            <span>Provider</span>
            <select
              value={provider}
              disabled={saving}
              onChange={(event) => {
                setProvider(event.target.value);
                void save({ provider: event.target.value });
              }}
            >
              {providerOptions}
            </select>
          </label>

          {provider === "custom" && (
            <>
              <label className="status-field">
                <span>Server URL (OpenAI-compatible, e.g. http://192.168.1.20:11434/v1)</span>
                <input
                  value={custom.baseUrl}
                  placeholder="http://host:11434/v1"
                  disabled={saving}
                  onChange={(event) => setCustom({ ...custom, baseUrl: event.target.value })}
                  onBlur={() => {
                    void save({ custom: { baseUrl: custom.baseUrl.trim() } });
                    void fetchRemote(custom.baseUrl, custom.apiKey, setCustomModels, setCustomError);
                  }}
                />
              </label>
              <label className="status-field">
                <span>Model{customError ? ` — ${customError}` : ""}</span>
                {customModels.length ? (
                  <select value={custom.model} disabled={saving} onChange={(event) => { setCustom({ ...custom, model: event.target.value }); void save({ custom: { model: event.target.value } }); }}>
                    <option value="">Choose…</option>
                    {customModels.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                ) : (
                  <input value={custom.model} placeholder="model name" disabled={saving} onChange={(event) => setCustom({ ...custom, model: event.target.value })} onBlur={() => void save({ custom: { model: custom.model.trim() } })} />
                )}
              </label>
            </>
          )}

          {selectedLocal && (
            <label className="status-field">
              <span>Local model · {PROVIDER_LABELS[selectedLocal.kind] || selectedLocal.kind}</span>
              <select
                value={model}
                disabled={saving}
                onChange={(event) => {
                  setModel(event.target.value);
                  void save({ local: { model: event.target.value } });
                }}
              >
                <option value="">Auto (first available)</option>
                {selectedLocal.models.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </label>
          )}

          {(status?.local?.available || provider === "custom") && (
            <label className="status-field">
              <span>Context window</span>
              <select
                value={provider === "custom" ? custom.contextTokens : contextTokens}
                disabled={saving}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  if (provider === "custom") {
                    setCustom({ ...custom, contextTokens: next });
                    void save({ custom: { contextTokens: next } });
                  } else {
                    setContextTokens(next);
                    void save({ local: { contextTokens: next } });
                  }
                }}
              >
                <option value={4096}>4K tokens</option>
                <option value={8192}>8K tokens</option>
                <option value={16384}>16K tokens (Cass needs this)</option>
                <option value={32768}>32K tokens</option>
              </select>
            </label>
          )}

          <label className="status-field">
            <span>Temperature · {temperature.toFixed(1)}</span>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.1}
              value={temperature}
              disabled={saving}
              onChange={(event) => setTemperature(Number(event.target.value))}
              onPointerUp={() => void save({ generation: { temperature } })}
            />
          </label>

          <h4 className="status-heading">
            Utility — director, appraisal, review, ledger, memory & growth
            <button
              role="switch"
              aria-checked={utility.enabled}
              className={`sandbox-toggle ${utility.enabled ? "on" : ""}`}
              disabled={saving}
              onClick={() => saveUtility({ enabled: !utility.enabled })}
              title="Route structural calls to a second model — a small fast one, the cloud, or a server on another machine"
            >
              <i />
            </button>
          </h4>

          {utility.enabled ? (
            <>
              <label className="status-field">
                <span>Provider</span>
                <select value={utility.provider} disabled={saving} onChange={(event) => saveUtility({ provider: event.target.value, model: "" })}>
                  {providerOptions}
                </select>
              </label>
              {utility.provider === "custom" && (
                <label className="status-field">
                  <span>Server URL</span>
                  <input
                    value={utility.baseUrl}
                    placeholder="http://host:11434/v1"
                    disabled={saving}
                    onChange={(event) => setUtility({ ...utility, baseUrl: event.target.value })}
                    onBlur={() => {
                      saveUtility({ baseUrl: utility.baseUrl.trim() });
                      void fetchRemote(utility.baseUrl, utility.apiKey, setUtilityRemoteModels, setUtilityRemoteError);
                    }}
                  />
                </label>
              )}
              {utility.provider === "openai" ? (
                <label className="status-field">
                  <span>Model</span>
                  <input value={utility.model} placeholder="e.g. gpt-5.6-terra-mini" disabled={saving} onChange={(event) => setUtility({ ...utility, model: event.target.value })} onBlur={() => saveUtility({ model: utility.model.trim() })} />
                </label>
              ) : utility.provider === "custom" ? (
                <label className="status-field">
                  <span>Model{utilityRemoteError ? ` — ${utilityRemoteError}` : ""}</span>
                  {utilityRemoteModels.length ? (
                    <select value={utility.model} disabled={saving} onChange={(event) => saveUtility({ model: event.target.value })}>
                      <option value="">Choose…</option>
                      {utilityRemoteModels.map((name) => <option key={name} value={name}>{name}</option>)}
                    </select>
                  ) : (
                    <input value={utility.model} placeholder="model name" disabled={saving} onChange={(event) => setUtility({ ...utility, model: event.target.value })} onBlur={() => saveUtility({ model: utility.model.trim() })} />
                  )}
                </label>
              ) : utilityLocal ? (
                <label className="status-field">
                  <span>Model · {PROVIDER_LABELS[utilityLocal.kind] || utilityLocal.kind}</span>
                  <select value={utility.model} disabled={saving} onChange={(event) => saveUtility({ model: event.target.value })}>
                    <option value="">Auto (first available)</option>
                    {utilityLocal.models.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="status-field">
                <span>Context window</span>
                <select value={utility.contextTokens} disabled={saving} onChange={(event) => saveUtility({ contextTokens: Number(event.target.value) })}>
                  <option value={4096}>4K tokens</option>
                  <option value={8192}>8K tokens</option>
                  <option value={16384}>16K tokens</option>
                  <option value={32768}>32K tokens</option>
                </select>
              </label>
              {status?.utilityError && <p className="status-note warn">Utility model unavailable — {status.utilityError}. The voice model is doing everything.</p>}
              {status?.utility && !status.utilityError && (
                <p className="status-note">
                  Routing to {PROVIDER_LABELS[status.utility.kind] || status.utility.kind} · {status.utility.model}
                  {status.utility.baseUrl ? ` at ${status.utility.baseUrl}` : ""}.
                </p>
              )}
            </>
          ) : (
            <p className="status-note">Off — the voice model does everything. Turn on for a cloud/local hybrid, a small fast helper beside a big voice model, or a director served from another machine.</p>
          )}

          {loaded.length > 0 && (
            <div className="status-row status-loaded">
              <span>In memory now</span>
              <strong>
                {loaded.map((m) => `${m.name} (${gb(m.sizeVram || m.size)})`).join(" · ")}
                {coResident === true && " — both resident, no swapping"}
                {coResident === false && " — models will swap in and out"}
              </strong>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
