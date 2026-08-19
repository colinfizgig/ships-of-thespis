import { useEffect, useState } from "react";
import { ThemeToggle } from "../components/ThemeToggle";
import type { ProviderStatus } from "../types";
import { readFilesAsText } from "./SourceScan";

interface WorldSummary {
  id: string;
  name: string;
  description: string;
  era?: string;
  entries?: number;
  sources?: { name: string; kind?: string; chars?: number }[];
  generatedAt?: string | null;
}

interface WorldEntry {
  id: string;
  title: string;
  keys: string[];
  content: string;
  priority?: number;
}

interface World {
  id: string;
  name: string;
  description: string;
  notes?: string;
  sources: { name: string; kind?: string; chars?: number; batches?: number }[];
  bible: Record<string, unknown>;
  entries: WorldEntry[];
  generatedAt?: string;
}

interface Source {
  name: string;
  text: string;
  kind: "text" | "wikipedia" | "note";
}

type Phase = "list" | "input" | "building" | "review";

export function Worlds({ providerStatus, onClose }: { providerStatus: ProviderStatus | null; onClose: () => void }) {
  const [phase, setPhase] = useState<Phase>("list");
  const [worlds, setWorlds] = useState<WorldSummary[]>([]);
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [sources, setSources] = useState<Source[]>([]);
  const [paste, setPaste] = useState("");
  const [pasteName, setPasteName] = useState("");
  const [wiki, setWiki] = useState("");
  const [wikiBusy, setWikiBusy] = useState(false);
  const [progress, setProgress] = useState<string>("");
  const [world, setWorld] = useState<World | null>(null);
  const [bibleText, setBibleText] = useState("");
  const [entriesText, setEntriesText] = useState("");
  const [tab, setTab] = useState<"bible" | "entries">("bible");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    fetch("/api/worlds")
      .then((r) => (r.ok ? r.json() : { worlds: [] }))
      .then((data: { worlds: WorldSummary[] }) => setWorlds(data.worlds || []))
      .catch(() => undefined);
  };
  useEffect(load, []);

  const active = providerStatus?.active;

  const addWikipedia = async () => {
    if (!wiki.trim()) return;
    setWikiBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/worlds/wikipedia", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: wiki.trim() }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not fetch the article");
      setSources((cur) => [...cur, { name: `Wikipedia: ${data.title}`, text: data.text, kind: "wikipedia" }]);
      if (!name.trim()) setName(data.title);
      setWiki("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not fetch the article");
    } finally {
      setWikiBusy(false);
    }
  };

  const addPaste = () => {
    if (!paste.trim()) return;
    setSources((cur) => [...cur, { name: pasteName.trim() || `Pasted text ${cur.length + 1}`, text: paste, kind: "note" }]);
    setPaste("");
    setPasteName("");
  };

  const build = async () => {
    if (!name.trim() || !sources.length || busy) return;
    setBusy(true);
    setError(null);
    setPhase("building");
    setProgress("Starting…");
    try {
      const response = await fetch("/api/worlds/build", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim(), notes, sources }) });
      if (!response.ok || !response.body) {
        let message = "Unable to build the world";
        try {
          message = (await response.json()).error || message;
        } catch {
          // ignore
        }
        throw new Error(message);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let built: World | null = null;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line.startsWith("data:")) continue;
          let event: { type?: string; stage?: string; done?: number; total?: number; notes?: number; source?: string; batches?: number; world?: World; error?: string };
          try {
            event = JSON.parse(line.slice(5));
          } catch {
            continue;
          }
          if (event.type === "progress") {
            if (event.stage === "planned") setProgress(`Reading ${event.batches} batches across ${sources.length} source${sources.length === 1 ? "" : "s"}…`);
            if (event.stage === "extracting") setProgress(`Extracting the world — ${event.done}/${event.total} batches, ${event.notes} notes so far (${event.source})`);
            if (event.stage === "synthesizing") setProgress(`Writing the bible and lorebook from ${event.notes} notes…`);
          }
          if (event.type === "done" && event.world) built = event.world;
          if (event.type === "error") throw new Error(event.error || "Unable to build the world");
        }
      }
      if (!built) throw new Error("The build ended without a world");
      setWorld(built);
      setBibleText(JSON.stringify(built.bible, null, 2));
      setEntriesText(JSON.stringify(built.entries, null, 2));
      setPhase("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to build the world");
      setPhase("input");
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!world) return;
    setBusy(true);
    setError(null);
    try {
      let bible: Record<string, unknown>;
      let entries: WorldEntry[];
      try {
        bible = JSON.parse(bibleText);
        entries = JSON.parse(entriesText);
      } catch {
        throw new Error("The bible or entries JSON does not parse — fix it before saving");
      }
      const response = await fetch("/api/worlds", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ world: { ...world, name: name.trim() || world.name, bible, entries } }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save the world");
      setPhase("list");
      setWorld(null);
      setSources([]);
      setName("");
      setNotes("");
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save the world");
    } finally {
      setBusy(false);
    }
  };

  const openExisting = async (id: string) => {
    const data = await fetch(`/api/worlds/${id}`).then((r) => (r.ok ? r.json() : null));
    if (!data?.world) return;
    setWorld(data.world);
    setName(data.world.name);
    setNotes(data.world.notes || "");
    setBibleText(JSON.stringify(data.world.bible, null, 2));
    setEntriesText(JSON.stringify(data.world.entries, null, 2));
    setPhase("review");
  };

  const remove = async (id: string, worldName: string) => {
    if (!window.confirm(`Delete the world "${worldName}"? Characters native to it keep working from their own files but lose the shared lore. (It moves to data/trash.)`)) return;
    await fetch(`/api/worlds/${id}`, { method: "DELETE" });
    load();
  };

  const totalChars = sources.reduce((sum, s) => sum + s.text.length, 0);

  return (
    <main className="wizard-shell">
      <header className="wizard-header">
        <div>
          <p className="eyebrow"><span>Worlds</span></p>
          <h1>{phase === "list" ? "Where characters live" : name || "A new world"}</h1>
        </div>
        <div className="wizard-header-actions">
          <ThemeToggle variant="inline" />
          <button className="close-button" onClick={onClose} aria-label="Close">×</button>
        </div>
      </header>

      {error && <div className="notice wizard-notice" role="alert">{error}</div>}

      {phase === "list" && (
        <section className="wizard-input">
          <p className="wizard-provider-note">
            A world is a place characters can be born into: a bible of its setting, era, rules, manners, powers, public figures, and history, plus a keyword lorebook. Build one from a novel, a stack of pulp stories, a Wikipedia article, or your own synopsis — several texts blend into one world. Then mint natives of it from the wizard.
          </p>
          <button className="wizard-primary" onClick={() => setPhase("input")}>New world</button>
          {worlds.length > 0 && (
            <div className="worlds-list">
              {worlds.map((w) => (
                <div key={w.id} className="worlds-row">
                  <button className="worlds-open" onClick={() => void openExisting(w.id)}>
                    <strong>{w.name}</strong>
                    <span>{w.description}</span>
                    <small>{w.era ? `${w.era} · ` : ""}{w.entries} lore entries · from {(w.sources || []).map((s) => s.name).join(", ") || "—"}</small>
                  </button>
                  <button className="sandbox-forget" title="Delete this world" onClick={() => void remove(w.id, w.name)}>×</button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {phase === "input" && (
        <section className="wizard-input">
          <p className="wizard-provider-note">
            {active ? `Building with ${active.model}. ` : "No AI provider is active. "}
            The texts are read in batches (long ones are sampled evenly), world notes are extracted, and a bible and lorebook are written from them. A 70k-character article takes about a minute locally.
          </p>
          <label>
            <span>World name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. The World of Weird Tales" />
          </label>
          <label>
            <span>Notes for the builder (optional)</span>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Treat this as the world of the pulp trade — writers, editors, readers; natives may be any of them." />
          </label>

          <div className="worlds-sources">
            <div className="worlds-source-add">
              <label>
                <span>Wikipedia article (title or URL)</span>
                <div className="worlds-inline">
                  <input value={wiki} onChange={(e) => setWiki(e.target.value)} placeholder="e.g. Weird Tales, or https://en.wikipedia.org/wiki/…" onKeyDown={(e) => { if (e.key === "Enter") void addWikipedia(); }} />
                  <button className="sandbox-forget-all" disabled={wikiBusy || !wiki.trim()} onClick={() => void addWikipedia()}>{wikiBusy ? "Fetching…" : "Add"}</button>
                </div>
              </label>
              <label>
                <span>Text files (.txt/.md) — a novel, stories, notes</span>
                <input type="file" accept=".txt,.md,text/plain,text/markdown" multiple onChange={async (e) => {
                  if (!e.target.files?.length) return;
                  try {
                    const read = await readFilesAsText(e.target.files);
                    setSources((cur) => [...cur, ...read.map((r) => ({ ...r, kind: "text" as const }))]);
                  } catch {
                    setError("Could not read one of the files.");
                  }
                }} />
              </label>
              <label>
                <span>Or paste a synopsis / your own text</span>
                <input value={pasteName} onChange={(e) => setPasteName(e.target.value)} placeholder="a name for this text (optional)" />
                <textarea rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste a synopsis, an outline of your own world, a story…" />
                <button className="sandbox-forget-all" disabled={!paste.trim()} onClick={addPaste}>Add text</button>
              </label>
            </div>
            {sources.length > 0 && (
              <ul className="worlds-source-list">
                {sources.map((s, i) => (
                  <li key={s.name + i}>
                    <span className="sandbox-recalled-kind">{s.kind}</span> {s.name} · {(s.text.length / 1000).toFixed(0)}k chars
                    <button className="sandbox-forget" title="Remove" onClick={() => setSources((cur) => cur.filter((_, j) => j !== i))}>×</button>
                  </li>
                ))}
                <li><small>{sources.length} source{sources.length === 1 ? "" : "s"} · {(totalChars / 1000).toFixed(0)}k characters{sources.length > 1 ? " — these will be blended into one world; the bible records the seams." : ""}</small></li>
              </ul>
            )}
          </div>

          <div className="eval-drafted-actions">
            <button className="wizard-primary" disabled={busy || !name.trim() || !sources.length || !active} onClick={() => void build()}>Build the world</button>
            <button className="sandbox-forget-all" onClick={() => setPhase("list")}>Back</button>
          </div>
        </section>
      )}

      {phase === "building" && (
        <section className="wizard-progress">
          <div className="wizard-step running">
            <span className="wizard-step-index">··</span>
            <span className="wizard-step-label">{progress}</span>
            <span className="wizard-step-state"><i className="wizard-spinner" /></span>
          </div>
        </section>
      )}

      {phase === "review" && world && (
        <section className="wizard-review">
          <p className="wizard-caveat">
            {world.description}
            {" "}· {world.sources?.map((s) => s.name).join(", ")}
            {Array.isArray((world.bible as { seams?: string[] }).seams) && ((world.bible as { seams?: string[] }).seams || []).length ? ` · seams: ${((world.bible as { seams?: string[] }).seams || []).join(" / ")}` : ""}
          </p>
          <label>
            <span>Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="wizard-tabs">
            <button className={tab === "bible" ? "active" : ""} onClick={() => setTab("bible")}>Bible</button>
            <button className={tab === "entries" ? "active" : ""} onClick={() => setTab("entries")}>Lorebook ({(() => { try { return JSON.parse(entriesText).length; } catch { return "?"; } })()})</button>
          </div>
          <textarea className="wizard-editor" rows={22} value={tab === "bible" ? bibleText : entriesText} onChange={(e) => (tab === "bible" ? setBibleText(e.target.value) : setEntriesText(e.target.value))} spellCheck={false} />
          <div className="eval-drafted-actions">
            <button className="wizard-primary" disabled={busy} onClick={() => void save()}>Save world</button>
            <button className="sandbox-forget-all" onClick={() => { setPhase("list"); setWorld(null); }}>Discard</button>
          </div>
        </section>
      )}
    </main>
  );
}
