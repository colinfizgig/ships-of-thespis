import { useEffect, useMemo, useState } from "react";
import { ThemeToggle } from "../components/ThemeToggle";
import type { ProviderStatus } from "../types";
import { readFilesAsText } from "./SourceScan";

const STEP_LABELS: Record<string, string> = {
  evidence: "Evidence from the text",
  outline: "Research outline",
  manifest: "Identity card",
  persona: "Persona & staged disclosure",
  psyche: "Psyche",
  anchor: "Canonical anchor",
  world: "World lore",
  variables: "Reality variables",
  scenarios: "Scenario suggestions",
  engine: "Narrative engine",
};

interface WorldSummary { id: string; name: string; description: string; era?: string; entries?: number }
interface EngineSummary { id: string; name: string; tagline: string; description: string; origin?: string }

type StepState = "pending" | "running" | "done" | "warn" | "error";

interface DraftState {
  id: string;
  book: string;
  character: string;
  notes: string;
  completed: string[];
  artifacts: Record<string, unknown>;
  raws: Record<string, string>;
}

interface WizardProps {
  providerStatus: ProviderStatus | null;
  onClose: () => void;
  onCreated: (id: string) => void;
}

export function Wizard({ providerStatus, onClose, onCreated }: WizardProps) {
  const [phase, setPhase] = useState<"input" | "drafting" | "review">("input");
  const [book, setBook] = useState("");
  const [character, setCharacter] = useState("");
  const [notes, setNotes] = useState("");
  const [sources, setSources] = useState<{ name: string; text: string }[]>([]);
  const [aliases, setAliases] = useState("");
  const [narrator, setNarrator] = useState("");
  // Mode: a character from a book (canon) or an original native of a world.
  const [mode, setMode] = useState<"canon" | "native">("canon");
  const [worlds, setWorlds] = useState<WorldSummary[]>([]);
  const [worldId, setWorldId] = useState("");
  const [role, setRole] = useState("");
  const [engines, setEngines] = useState<EngineSummary[]>([]);
  const [engineId, setEngineId] = useState("");
  // Per-source aliases: when set on more than one text, the people are blended.
  const [sourceAliases, setSourceAliases] = useState<string[]>([]);
  const [steps, setSteps] = useState<string[]>([]);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [stepStates, setStepStates] = useState<Record<string, StepState>>({});
  const [stepWarnings, setStepWarnings] = useState<Record<string, string[]>>({});
  const [resumable, setResumable] = useState<{ id: string; book: string; character: string; completed: string[] }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState("manifest");
  const [editorText, setEditorText] = useState("");
  const [editorDirty, setEditorDirty] = useState(false);
  const [commitId, setCommitId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/wizard")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!data) return;
        setResumable(data.drafts || []);
        setSteps(data.steps || []);
        setEngines(data.engines || []);
      })
      .catch(() => undefined);
    fetch("/api/worlds")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (data?.worlds) setWorlds(data.worlds);
      })
      .catch(() => undefined);
  }, []);

  const active = providerStatus?.active;
  const providerNote = active
    ? active.kind === "openai" || active.kind === "anthropic"
      ? `Drafting with ${active.model} (cloud).`
      : `Drafting locally with ${active.model}. A larger or cloud model produces richer drafts; everything is editable afterwards.`
    : "No AI provider is available — start Ollama or add an OpenAI key before drafting.";

  const refreshDraft = async (draftId: string) => {
    const data = await fetch(`/api/wizard/${draftId}`).then((response) => response.json());
    setDraft(data.draft);
    setSteps(data.steps || steps);
    return data.draft as DraftState;
  };

  const runSteps = async (draftId: string, allSteps: string[], skipCompleted: string[]) => {
    setPhase("drafting");
    setError(null);
    for (const step of allSteps) {
      if (skipCompleted.includes(step)) {
        setStepStates((current) => ({ ...current, [step]: "done" }));
        continue;
      }
      setStepStates((current) => ({ ...current, [step]: "running" }));
      try {
        const response = await fetch(`/api/wizard/${draftId}/step`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ step }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Step failed");
        const warnings: string[] = data.warnings || [];
        setStepWarnings((current) => ({ ...current, [step]: warnings }));
        setStepStates((current) => ({
          ...current,
          [step]: data.artifact === null || warnings.length ? "warn" : "done",
        }));
      } catch (stepError) {
        setStepStates((current) => ({ ...current, [step]: "error" }));
        setError(stepError instanceof Error ? stepError.message : "Step failed");
        // Continue is pointless if a step failed hard — later steps depend on it.
        break;
      }
    }
    const fresh = await refreshDraft(draftId);
    const manifest = fresh.artifacts.manifest as { id?: string } | undefined;
    setCommitId(manifest?.id || "");
    setPhase("review");
    setActiveTab("outline");
  };

  const canStart = mode === "native" ? Boolean(worldId) : Boolean(book.trim() && character.trim());

  const start = async () => {
    if (!canStart || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/wizard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          book: book.trim(),
          character: character.trim(),
          worldId: mode === "native" ? worldId : undefined,
          role: mode === "native" ? role.trim() : undefined,
          engineId: engineId || undefined,
          notes: notes.trim(),
          sources: sources.map((source, i) => ({ ...source, aliases: (sourceAliases[i] || "").split(",").map((a) => a.trim()).filter(Boolean) })),
          aliases: aliases.split(",").map((a) => a.trim()).filter(Boolean),
          narrator,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to start");
      setDraft(data.draft);
      setSteps(data.steps || []);
      await runSteps(data.draft.id, data.steps, []);
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : "Unable to start");
      setPhase("input");
    } finally {
      setBusy(false);
    }
  };

  const resume = async (draftId: string) => {
    setBusy(true);
    setError(null);
    try {
      const fresh = await refreshDraft(draftId);
      setBook(fresh.book);
      setCharacter(fresh.character);
      setNotes(fresh.notes);
      await runSteps(draftId, steps.length ? steps : Object.keys(STEP_LABELS), fresh.completed || []);
    } catch {
      setError("Unable to resume the draft");
      setPhase("input");
    } finally {
      setBusy(false);
    }
  };

  const currentArtifactText = useMemo(() => {
    if (!draft) return "";
    const artifact = draft.artifacts[activeTab];
    if (artifact === undefined || artifact === null) {
      return draft.raws[activeTab] || "";
    }
    return typeof artifact === "string" ? artifact : JSON.stringify(artifact, null, 2);
  }, [draft, activeTab]);

  useEffect(() => {
    setEditorText(currentArtifactText);
    setEditorDirty(false);
  }, [currentArtifactText, activeTab]);

  const saveEdit = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      let content: unknown = editorText;
      if (activeTab !== "persona") {
        try {
          content = JSON.parse(editorText);
        } catch {
          throw new Error("This artifact must be valid JSON — fix the syntax and save again.");
        }
      }
      const response = await fetch(`/api/wizard/${draft.id}/artifact`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: activeTab, content }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save");
      setStepWarnings((current) => ({ ...current, [activeTab]: data.warnings || [] }));
      setStepStates((current) => ({ ...current, [activeTab]: (data.warnings || []).length ? "warn" : "done" }));
      await refreshDraft(draft.id);
      if (activeTab === "manifest") {
        try {
          setCommitId((JSON.parse(editorText) as { id?: string }).id || commitId);
        } catch {
          // Leave commit id as-is.
        }
      }
      setEditorDirty(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to save");
    } finally {
      setBusy(false);
    }
  };

  const regenerate = async () => {
    if (!draft || busy) return;
    setBusy(true);
    setError(null);
    setStepStates((current) => ({ ...current, [activeTab]: "running" }));
    try {
      const response = await fetch(`/api/wizard/${draft.id}/step`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: activeTab }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Regeneration failed");
      setStepWarnings((current) => ({ ...current, [activeTab]: data.warnings || [] }));
      setStepStates((current) => ({
        ...current,
        [activeTab]: data.artifact === null || (data.warnings || []).length ? "warn" : "done",
      }));
      await refreshDraft(draft.id);
    } catch (regenError) {
      setStepStates((current) => ({ ...current, [activeTab]: "error" }));
      setError(regenError instanceof Error ? regenError.message : "Regeneration failed");
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!draft || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/wizard/${draft.id}/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: commitId.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save the character");
      onCreated(data.id);
    } catch (commitError) {
      setError(commitError instanceof Error ? commitError.message : "Unable to save the character");
    } finally {
      setBusy(false);
    }
  };

  const orderedSteps = steps.length ? steps : Object.keys(STEP_LABELS);

  return (
    <main className="wizard-shell wizard-create">
      <header className="wizard-header">
        <div>
          <p className="eyebrow"><span>New character</span></p>
          <h1>{phase === "input" ? "Summon a figure" : `${character || "…"} — ${book || ""}`}</h1>
        </div>
        <div className="wizard-header-actions">
          <ThemeToggle variant="inline" />
          <button className="close-button" onClick={onClose} aria-label="Close wizard">×</button>
        </div>
      </header>

      {error && <div className="notice wizard-notice" role="alert">{error}</div>}

      {phase === "input" && (
        <section className="wizard-input">
          <p className="wizard-provider-note">{providerNote}</p>
          <div className="sandbox-segments wizard-mode" role="radiogroup" aria-label="What to create">
            <button className={mode === "canon" ? "active" : ""} onClick={() => setMode("canon")}>From a book</button>
            <button className={mode === "native" ? "active" : ""} onClick={() => setMode("native")}>A native of a world</button>
          </div>
          {mode === "canon" ? (
            <>
              <label>
                <span>Book</span>
                <input value={book} onChange={(event) => setBook(event.target.value)} placeholder="e.g. Moby-Dick" />
              </label>
              <label>
                <span>Character</span>
                <input value={character} onChange={(event) => setCharacter(event.target.value)} placeholder="e.g. Ishmael" />
              </label>
            </>
          ) : (
            <>
              <label>
                <span>World</span>
                <select value={worldId} onChange={(event) => setWorldId(event.target.value)}>
                  <option value="">Choose a world…</option>
                  {worlds.map((world) => (
                    <option key={world.id} value={world.id}>{world.name}{world.era ? ` — ${world.era}` : ""}</option>
                  ))}
                </select>
              </label>
              {worlds.length === 0 && <p className="wizard-caveat">No worlds yet — build one from the library first (Worlds → New world): a novel, a stack of pulp stories, a Wikipedia article, or your own synopsis.</p>}
              <label>
                <span>Who they are — role, station, premise</span>
                <textarea rows={3} value={role} onChange={(event) => setRole(event.target.value)} placeholder="e.g. A young pulp writer in Chicago, winter 1934, who has just had a story rejected and cannot stop rewriting it. Not famous. Poor." />
              </label>
              <label>
                <span>Working name (optional — the outline will name them otherwise)</span>
                <input value={character} onChange={(event) => setCharacter(event.target.value)} placeholder="leave blank to let the world name them" />
              </label>
            </>
          )}
          <label>
            <span>Narrative engine (optional) — a shape of concealment and disclosure they carry</span>
            <select value={engineId} onChange={(event) => setEngineId(event.target.value)}>
              <option value="">None — they hide nothing in particular</option>
              {engines.map((engine) => (
                <option key={engine.id} value={engine.id}>{engine.name} — {engine.tagline}</option>
              ))}
            </select>
          </label>
          {engineId && <p className="wizard-caveat">{engines.find((e) => e.id === engineId)?.description}</p>}
          <label>
            <span>Notes for the drafting model (optional)</span>
            <textarea
              rows={3}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Emphases, interpretation, the edition you have in mind…"
            />
          </label>
          <label>
            <span>{mode === "native" ? "Texts about people to draw on (optional, .txt/.md) — one or several; give each its own names below to BLEND them into this one person" : "Source text (optional, .txt/.md — grounds the draft in the actual book; several texts with their own names below blend the people into one)"}</span>
            <input
              type="file"
              accept=".txt,.md,text/plain,text/markdown"
              multiple
              onChange={async (event) => {
                if (!event.target.files?.length) return;
                try {
                  const read = await readFilesAsText(event.target.files);
                  setSources(read);
                  setSourceAliases(read.map(() => ""));
                } catch {
                  setError("Could not read one of the files.");
                }
              }}
            />
          </label>
          {sources.length > 0 && (
            <>
              <p className="wizard-caveat">
                {sources.map((source) => source.name).join(", ")} · {(sources.reduce((sum, source) => sum + source.text.length, 0) / 1000).toFixed(0)}k characters. The outline and psyche will be built from evidence found in the text.
              </p>
              {sources.length > 1 ? (
                <div className="wizard-blend">
                  {sources.map((source, i) => (
                    <label key={source.name + i}>
                      <span>Names of the person in “{source.name}” (comma-separated; blank = the character themselves)</span>
                      <input value={sourceAliases[i] || ""} onChange={(event) => setSourceAliases((cur) => cur.map((v, j) => (j === i ? event.target.value : v)))} placeholder="e.g. Doc Savage, Clark Savage, the Man of Bronze" />
                    </label>
                  ))}
                  <p className="wizard-caveat">Give two or more texts their own names and the wizard blends those people into one — the strongest traits of each, one coherent life.</p>
                </div>
              ) : (
                <label>
                  <span>Aliases in the text (comma-separated)</span>
                  <input value={aliases} onChange={(event) => setAliases(event.target.value)} placeholder="e.g. the monster, the wretch, the dæmon" />
                </label>
              )}
              <label>
                <span>Narrated in the first person by (optional)</span>
                <input value={narrator} onChange={(event) => setNarrator(event.target.value)} placeholder="Leave blank for third-person narration" />
              </label>
            </>
          )}
          <button className="wizard-primary" onClick={() => void start()} disabled={busy || !canStart || !active}>
            {mode === "native" ? "Mint the character" : "Draft the character"}
          </button>
          <p className="wizard-caveat">
            The model drafts from its knowledge of the book — verify the outline against the text before trusting it. Every artifact is editable before anything is saved.
          </p>

          {resumable.length > 0 && (
            <div className="wizard-resume">
              <h3>Unfinished drafts</h3>
              {resumable.map((entry) => (
                <button key={entry.id} className="wizard-resume-item" onClick={() => void resume(entry.id)} disabled={busy}>
                  <strong>{entry.character}</strong> · {entry.book}
                  <span>{entry.completed.length}/{orderedSteps.length} steps</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {phase === "drafting" && (
        <section className="wizard-progress">
          {orderedSteps.map((step, index) => {
            const state = stepStates[step] || "pending";
            return (
              <div key={step} className={`wizard-step ${state}`}>
                <span className="wizard-step-index">{String(index + 1).padStart(2, "0")}</span>
                <span className="wizard-step-label">{STEP_LABELS[step] || step}</span>
                <span className="wizard-step-state">
                  {state === "pending" && "·"}
                  {state === "running" && <i className="wizard-spinner" />}
                  {state === "done" && "✓"}
                  {state === "warn" && "△"}
                  {state === "error" && "✕"}
                </span>
              </div>
            );
          })}
          <p className="wizard-caveat">Drafts save to disk as they complete — closing this page loses nothing.</p>
        </section>
      )}

      {phase === "review" && draft && (
        <section className="wizard-review">
          <nav className="wizard-tabs">
            {orderedSteps.map((step) => {
              const state = stepStates[step] || (draft.completed.includes(step) ? "done" : "pending");
              return (
                <button
                  key={step}
                  className={`${activeTab === step ? "active" : ""} ${state === "warn" || state === "error" ? "flagged" : ""}`}
                  onClick={() => setActiveTab(step)}
                >
                  {STEP_LABELS[step] || step}
                </button>
              );
            })}
          </nav>

          {(stepWarnings[activeTab] || []).length > 0 && (
            <ul className="wizard-warnings">
              {stepWarnings[activeTab].map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          )}

          <textarea
            className="wizard-editor"
            value={editorText}
            spellCheck={false}
            onChange={(event) => {
              setEditorText(event.target.value);
              setEditorDirty(true);
            }}
          />

          <div className="wizard-review-actions">
            <button className="sandbox-mini-button" onClick={() => void saveEdit()} disabled={busy || !editorDirty}>
              Save edits
            </button>
            <button className="sandbox-mini-button" onClick={() => void regenerate()} disabled={busy}>
              Regenerate this artifact
            </button>
            <span className="wizard-commit">
              <label htmlFor="commit-id">characters/</label>
              <input
                id="commit-id"
                value={commitId}
                onChange={(event) => setCommitId(event.target.value)}
                placeholder="character-id"
              />
              <button className="wizard-primary" onClick={() => void commit()} disabled={busy || !commitId.trim()}>
                Save to library
              </button>
            </span>
          </div>
        </section>
      )}
    </main>
  );
}
