import { useEffect, useMemo, useState } from "react";
import type { FigureManifest } from "../types";

interface EvidenceNote {
  type: string;
  note: string;
  quote: string;
  passage: number | null;
}

interface Dossier {
  aliases: string[];
  sources: { name: string; passages: number; referencing: number }[];
  referencingPassages: number;
  counts: Record<string, number>;
  evidence: EvidenceNote[];
  quotes: string[];
  generatedAt: string;
}

interface Progress {
  stage: string;
  done?: number;
  total?: number;
  notes?: number;
  quotes?: number;
  referencing?: number;
  counts?: Record<string, number>;
}

export function readFilesAsText(files: FileList | File[]): Promise<{ name: string; text: string }[]> {
  return Promise.all(
    Array.from(files).map(
      (file) =>
        new Promise<{ name: string; text: string }>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve({ name: file.name, text: String(reader.result || "") });
          reader.onerror = () => reject(reader.error);
          reader.readAsText(file);
        }),
    ),
  );
}

export function SourceScan({ figure, onClose, onSaved }: { figure: FigureManifest; onClose: () => void; onSaved: () => void }) {
  const [files, setFiles] = useState<{ name: string; text: string }[]>([]);
  const [aliases, setAliases] = useState(
    [figure.displayName, figure.shortName].filter((v, i, a) => v && a.indexOf(v) === i).join(", "),
  );
  const [phase, setPhase] = useState<"input" | "running" | "review">("input");
  const [mode, setMode] = useState<"rebuild" | "refine">("rebuild");
  const [narrator, setNarrator] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [dossier, setDossier] = useState<Dossier | null>(null);
  const [existingDossier, setExistingDossier] = useState<Dossier | null>(null);
  const [psycheText, setPsycheText] = useState("");
  const [tab, setTab] = useState<"psyche" | "evidence" | "quotes">("psyche");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`/api/characters/${figure.id}/dossier`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => setExistingDossier(data?.dossier || null))
      .catch(() => undefined);
  }, [figure.id]);

  const totalChars = useMemo(() => files.reduce((sum, file) => sum + file.text.length, 0), [files]);

  const run = async () => {
    if (!files.length || busy) return;
    setBusy(true);
    setError(null);
    setPhase("running");
    setProgress({ stage: "uploading" });
    try {
      const response = await fetch(`/api/characters/${figure.id}/sources/scan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sources: files, aliases: aliases.split(",").map((a) => a.trim()).filter(Boolean), mode, narrator }),
      });
      if (!response.ok || !response.body) {
        let message = "The scan could not run.";
        try {
          const data = await response.json();
          if (data?.error) message = data.error;
        } catch {
          // Non-JSON error.
        }
        throw new Error(message);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;
      while (!finished) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (!line.startsWith("data:")) continue;
          let event: { type: string; [key: string]: unknown };
          try {
            event = JSON.parse(line.slice(5));
          } catch {
            continue;
          }
          if (event.type === "progress") setProgress(event as unknown as Progress);
          else if (event.type === "done") {
            const result = event as unknown as { dossier: Dossier; psyche: unknown };
            setDossier(result.dossier);
            setPsycheText(result.psyche ? JSON.stringify(result.psyche, null, 2) : "");
            setPhase("review");
            setTab(result.psyche ? "psyche" : "evidence");
            finished = true;
          } else if (event.type === "error") {
            throw new Error(String(event.error || "The scan failed."));
          }
        }
      }
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : "The scan failed.");
      setPhase("input");
    } finally {
      setBusy(false);
    }
  };

  const savePsyche = async () => {
    setBusy(true);
    setError(null);
    try {
      let psyche: unknown;
      try {
        psyche = JSON.parse(psycheText);
      } catch {
        throw new Error("The psyche must be valid JSON — fix the syntax and save again.");
      }
      const response = await fetch(`/api/characters/${figure.id}/psyche`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ psyche }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save");
      onSaved();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to save");
    } finally {
      setBusy(false);
    }
  };

  const evidenceByType = useMemo(() => {
    const groups: Record<string, EvidenceNote[]> = {};
    for (const note of dossier?.evidence || []) (groups[note.type] ||= []).push(note);
    return groups;
  }, [dossier]);

  const progressLine = (() => {
    if (!progress) return "";
    switch (progress.stage) {
      case "uploading": return "Sending the text…";
      case "scanned": return `Found ${progress.referencing} passages that mention ${figure.shortName}. Reading them…`;
      case "extracting": return `Extracting evidence — batch ${(progress.done || 0) + 1} of ${progress.total}…`;
      case "extracted": return `Batch ${progress.done} of ${progress.total} done · ${progress.notes} notes, ${progress.quotes} spoken lines so far`;
      case "batch-failed": return `A batch failed (${progress.done} of ${progress.total}); continuing…`;
      case "synthesizing": return "Composing the psyche from the evidence…";
      default: return progress.stage;
    }
  })();

  return (
    <main className="wizard-shell">
      <header className="wizard-header">
        <div>
          <p className="eyebrow"><span>Ground in the text</span></p>
          <h1>{figure.displayName}</h1>
        </div>
        <button className="close-button" onClick={onClose} aria-label="Close">×</button>
      </header>

      {error && <div className="notice wizard-notice" role="alert">{error}</div>}

      {phase === "input" && (
        <section className="wizard-input">
          <p className="wizard-provider-note">
            Give me the book — plain text (.txt or .md; a Project Gutenberg download is ideal). I'll find every passage that mentions {figure.shortName}, extract what the text actually shows about them, collect their own spoken lines, and compose a psyche from the evidence for you to review.
          </p>
          {existingDossier && (
            <p className="wizard-caveat">
              A dossier already exists from {new Date(existingDossier.generatedAt).toLocaleDateString()} — {existingDossier.evidence?.length} notes, {existingDossier.quotes?.length} spoken lines. Scanning again replaces it.
            </p>
          )}
          <label>
            <span>Text files</span>
            <input
              type="file"
              accept=".txt,.md,text/plain,text/markdown"
              multiple
              onChange={async (event) => {
                if (!event.target.files?.length) return;
                try {
                  setFiles(await readFilesAsText(event.target.files));
                } catch {
                  setError("Could not read one of the files.");
                }
              }}
            />
          </label>
          {files.length > 0 && (
            <p className="wizard-caveat">
              {files.map((file) => file.name).join(", ")} · {(totalChars / 1000).toFixed(0)}k characters
            </p>
          )}
          <label>
            <span>Names and aliases (comma-separated)</span>
            <input value={aliases} onChange={(event) => setAliases(event.target.value)} placeholder="e.g. the creature, the monster, the wretch, the dæmon" />
          </label>
          <p className="wizard-caveat">
            Novels rarely use one name. Add every way the text refers to them — epithets, surname, nicknames — so no passage is missed. Case doesn't matter.
          </p>
          <label>
            <span>Narrated in the first person by (optional)</span>
            <input value={narrator} onChange={(event) => setNarrator(event.target.value)} placeholder="e.g. Victor Frankenstein — leave blank for third-person narration" />
          </label>
          <p className="wizard-caveat">
            If the book is told in the first person by someone other than {figure.shortName}, name them — otherwise the narrator's "I" gets mistaken for {figure.shortName}. Spoken lines are checked for being verbatim, inside dialogue, and actually {figure.shortName}'s.
          </p>
          <label>
            <span>Psyche</span>
            <div className="sandbox-segments" role="radiogroup" aria-label="Psyche mode">
              <button type="button" className={mode === "rebuild" ? "active" : ""} onClick={() => setMode("rebuild")}>Rebuild from evidence only</button>
              <button type="button" className={mode === "refine" ? "active" : ""} onClick={() => setMode("refine")}>Refine the current psyche</button>
            </div>
          </label>
          <p className="wizard-caveat">
            {mode === "rebuild"
              ? "The psyche is composed strictly from what the text shows; anything the text is silent on is inferred conservatively and marked \"(inferred)\". Best for characters drafted from the model's memory."
              : `Starts from ${figure.shortName}'s current psyche, keeps what the evidence confirms, corrects what it contradicts, and enriches the rest. Best for hand-written psyches you already like.`}
          </p>
          <button className="wizard-primary" onClick={() => void run()} disabled={busy || !files.length || !aliases.trim()}>
            Scan the text
          </button>
          <p className="wizard-caveat">A full novel takes several minutes on a local model (one model call per batch of passages). Nothing is changed until you save.</p>
        </section>
      )}

      {phase === "running" && (
        <section className="wizard-progress">
          <div className="wizard-step running">
            <span className="wizard-step-state"><i className="wizard-spinner" /></span>
            <span className="wizard-step-label">{progressLine}</span>
          </div>
          {progress?.counts && (
            <p className="wizard-caveat">
              Mentions: {Object.entries(progress.counts).map(([alias, n]) => `${alias} ×${n}`).join(" · ")}
            </p>
          )}
        </section>
      )}

      {phase === "review" && dossier && (
        <section className="wizard-review">
          <p className="wizard-provider-note">
            {dossier.referencingPassages} passages · {dossier.evidence.length} evidence notes · {dossier.quotes.length} spoken lines. The dossier is saved to <code>characters/{figure.id}/dossier.json</code>; the spoken lines now feed {figure.shortName}'s voice. Review the psyche below and save it to replace the current one (the old one is kept as <code>psyche.prev.json</code>).
          </p>
          <nav className="wizard-tabs">
            <button className={tab === "psyche" ? "active" : ""} onClick={() => setTab("psyche")}>Psyche (from evidence)</button>
            <button className={tab === "evidence" ? "active" : ""} onClick={() => setTab("evidence")}>Evidence · {dossier.evidence.length}</button>
            <button className={tab === "quotes" ? "active" : ""} onClick={() => setTab("quotes")}>Own words · {dossier.quotes.length}</button>
          </nav>

          {tab === "psyche" && (
            <>
              {psycheText ? (
                <textarea className="wizard-editor" value={psycheText} spellCheck={false} onChange={(event) => setPsycheText(event.target.value)} />
              ) : (
                <p className="wizard-caveat">No psyche could be composed — the scan found too little evidence. Check the aliases and try again.</p>
              )}
              <div className="wizard-review-actions">
                <button className="wizard-primary" onClick={() => void savePsyche()} disabled={busy || !psycheText.trim()}>
                  Save as {figure.shortName}'s psyche
                </button>
                <button className="sandbox-mini-button" onClick={onClose}>Keep the old psyche</button>
              </div>
            </>
          )}

          {tab === "evidence" && (
            <div className="scan-evidence">
              {Object.entries(evidenceByType).map(([type, notes]) => (
                <section key={type}>
                  <h3>{type} · {notes.length}</h3>
                  <ul>
                    {notes.map((note, index) => (
                      <li key={`${type}-${index}`}>
                        {note.note}
                        {note.quote && <q>{note.quote}</q>}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}

          {tab === "quotes" && (
            <ul className="scan-quotes">
              {dossier.quotes.map((quote, index) => <li key={index}>“{quote}”</li>)}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
