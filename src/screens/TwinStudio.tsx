import { useCallback, useEffect, useMemo, useState } from "react";
import { Recorder } from "../components/Recorder";
import { ThemeToggle } from "../components/ThemeToggle";
import type { ProviderStatus } from "../types";

// ---------------------------------------------------------------------------
// Twin Studio: consent → guided journal → held-out items → mint.
// Everything here runs against the local server; the server keeps twin data
// local unless the consent record opts in, and never tees it to the flywheel.
// ---------------------------------------------------------------------------

interface TwinSummary {
  id: string;
  subject: string;
  relation: string;
  cloudOptIn: boolean;
  entries: number;
  coverage: Record<string, { answered: number; target: number; coreAnswered: number; coreTarget: number }>;
  minted: boolean;
  mintedAt: string | null;
  specVersion: string | null;
  world: boolean;
  updatedAt: string | null;
}

interface Question {
  id: string;
  text: string;
  core?: boolean;
  answerType: "free" | "likert5" | "choice" | "scenario";
  followups?: string[];
  sayAloud?: boolean;
  options?: string[];
  heldOutEligible?: boolean;
}
interface QuestionSet { id: string; title: string; area: string; description: string; questions: Question[] }
interface Consent { subject: string; authorizedBy: string; relation: string; noGo: { topic: string; rule: string }[]; cloudOptIn: boolean }
interface IndexRow { id: string; at: string; promptId: string; setId: string; modality: string; chars: number; scanned: boolean }
interface JournalIndex { entries: IndexRow[]; coverage: TwinSummary["coverage"]; updatedAt: string | null }
interface Entry { id: string; at: string; promptId: string; setId: string; question: string; modality: string; transcript: string; audio?: string | null }
interface Waves { total: number; wave1: { answered: number; complete: boolean }; wave2: { answered: number; complete: boolean; opensAt: string | null } }
interface Item { id: string; setId: string; setTitle: string; text: string; answerType: string; options: string[] | null }

const LIKERT = ["Very inaccurate", "Somewhat inaccurate", "Neither", "Somewhat accurate", "Very accurate"];
const LIKERT_AGREE = ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"];

const STEP_LABELS: Record<string, string> = {
  evidence: "Reading the journal",
  outline: "Life outline",
  manifest: "Identity card",
  persona: "Persona",
  psyche: "Psyche",
  anchor: "Anchor (facts & no-go)",
  world: "Personal lore",
  variables: "Counterfactuals",
  scenarios: "Scenario suggestions",
};

async function api<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetch(input, init ? { headers: { "Content-Type": "application/json" }, ...init } : undefined);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || `Request failed (${response.status})`);
  return data as T;
}

function slugOf(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

/** Store a voice take server-side; returns the path the entry records. */
async function uploadAudio(id: string, blob: Blob): Promise<string> {
  const response = await fetch(`/api/twins/${id}/audio`, {
    method: "POST",
    headers: { "Content-Type": blob.type || "audio/webm" },
    body: blob,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || "Audio upload failed");
  return (data as { path: string }).path;
}

/** Playback URL for an entry's stored audio path. */
function audioUrl(id: string, audioPath: string) {
  const file = audioPath.split("/").pop() || "";
  return `/api/twins/${id}/audio/${file}`;
}

interface Props { providerStatus: ProviderStatus | null; onClose: () => void; onMinted: (id: string) => void }

export function TwinStudio({ providerStatus, onClose, onMinted }: Props) {
  const [twins, setTwins] = useState<TwinSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const data = await api<{ twins: TwinSummary[] }>("/api/twins");
      setTwins(data.twins);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to list twins");
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const local = providerStatus?.active && providerStatus.active.kind !== "openai" && providerStatus.active.kind !== "anthropic";

  return (
    <main className="wizard-shell twin-studio">
      <header className="wizard-header">
        <div>
          <p className="eyebrow"><span>Virtual twin</span></p>
          <h1>{selected ? twins.find((t) => t.id === selected)?.subject || selected : "Twin Studio"}</h1>
        </div>
        <div className="wizard-header-actions">
          {selected && <button className="text-button" onClick={() => { setSelected(null); void reload(); }}>All twins</button>}
          <ThemeToggle variant="inline" />
          <button className="close-button" onClick={onClose} aria-label="Close twin studio">×</button>
        </div>
      </header>
      {error && <div className="notice wizard-notice" role="alert">{error}</div>}
      {!local && (
        <div className="notice wizard-notice">Twin data stays on this machine: the active provider is {providerStatus?.active ? providerStatus.active.kind : "offline"}. Choose a local model (Ollama) before scanning or minting, or opt the twin in to cloud processing in its consent settings.</div>
      )}
      {selected ? (
        <Studio id={selected} onError={setError} onMinted={onMinted} onDeleted={() => { setSelected(null); void reload(); }} />
      ) : (
        <TwinList twins={twins} onOpen={setSelected} onCreated={(id) => { void reload(); setSelected(id); }} onError={setError} />
      )}
    </main>
  );
}

// ---------------------------------------------------------------------------

function TwinList({ twins, onOpen, onCreated, onError }: { twins: TwinSummary[]; onOpen: (id: string) => void; onCreated: (id: string) => void; onError: (e: string | null) => void }) {
  const [subject, setSubject] = useState("");
  const [id, setId] = useState("");
  const [noGo, setNoGo] = useState("");
  const [cloud, setCloud] = useState(false);
  const [relation, setRelation] = useState<"self" | "historical">("self");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    onError(null);
    try {
      const body = { id: id || slugOf(subject), subject, cloudOptIn: cloud, relation, noGo: noGo.split("\n").map((s) => s.trim()).filter(Boolean) };
      const data = await api<{ twin: TwinSummary }>("/api/twins", { method: "POST", body: JSON.stringify(body) });
      onCreated(data.twin.id);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Unable to create the twin");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="wizard-input twin-list">
      {twins.length > 0 && (
        <div className="twin-cards">
          {twins.map((t) => {
            const areas = Object.values(t.coverage || {});
            const answered = areas.reduce((n, c) => n + c.coreAnswered, 0);
            const target = areas.reduce((n, c) => n + c.coreTarget, 0);
            return (
              <button key={t.id} className="figure-card twin-card" onClick={() => onOpen(t.id)}>
                <span className={`card-status ${t.relation === "historical" ? "kind-twin-historical" : "kind-twin-living"}`}>{t.relation === "historical" ? "historical · " : ""}{t.minted ? `minted${t.specVersion ? ` · spec ${t.specVersion}` : ""}` : "journal in progress"}</span>
                <strong>{t.subject}</strong>
                <span className="card-description">{t.entries} entr{t.entries === 1 ? "y" : "ies"} · core coverage {target ? Math.round((100 * answered) / target) : 0}% · {t.world ? "life-world built" : "no life-world yet"}{t.cloudOptIn ? " · cloud opt-in" : " · local only"}</span>
                <span className="card-footer"><span>{t.id}</span><span className="card-arrow" aria-hidden="true">↗</span></span>
              </button>
            );
          })}
        </div>
      )}
      <h2>Start a twin</h2>
      <p className="wizard-caveat">A twin begins with consent: who is being captured, who authorized it, and what must never be discussed. The journal, the scan, and the minted character all stay on this machine unless you opt in below.</p>
      <label>
        <span>Subject's name</span>
        <input value={subject} onChange={(e) => { setSubject(e.target.value); if (!id || id === slugOf(subject)) setId(slugOf(e.target.value)); }} placeholder="e.g. Colin" />
      </label>
      <label>
        <span>Twin id (folder name)</span>
        <input value={id} onChange={(e) => setId(slugOf(e.target.value))} placeholder="colin" />
      </label>
      <div className="sandbox-segments" role="radiogroup" aria-label="Subject type">
        <button className={relation === "self" ? "active" : ""} onClick={() => setRelation("self")}>Living subject (yourself)</button>
        <button className={relation === "historical" ? "active" : ""} onClick={() => setRelation("historical")}>Historical (deceased, public-domain writings)</button>
      </div>
      {relation === "historical" && (
        <p className="wizard-caveat">A historical twin is built from the subject's own surviving writings (imported, not journaled) and carries no privacy envelope: its scenes are ordinary, trainable data.</p>
      )}
      <label>
        <span>No-go topics — one per line (the twin deflects these and never discloses them)</span>
        <textarea rows={3} value={noGo} onChange={(e) => setNoGo(e.target.value)} placeholder={"e.g. my finances\nmy sister's illness"} />
      </label>
      <label className="twin-check">
        <input type="checkbox" checked={cloud} onChange={(e) => setCloud(e.target.checked)} />
        <span>Allow cloud processing of distilled notes for this twin (off = strictly local)</span>
      </label>
      <div className="wizard-actions">
        <button className="wizard-primary" disabled={!subject.trim() || busy} onClick={() => void create()}>{busy ? "Creating…" : "Create twin & consent record"}</button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------

function Studio({ id, onError, onMinted, onDeleted }: { id: string; onError: (e: string | null) => void; onMinted: (id: string) => void; onDeleted: () => void }) {
  const [tab, setTab] = useState<"journal" | "interview" | "items" | "mint">("journal");
  const [consent, setConsent] = useState<Consent | null>(null);
  const [index, setIndex] = useState<JournalIndex | null>(null);
  const [bank, setBank] = useState<QuestionSet[]>([]);
  const [waves, setWaves] = useState<Waves | null>(null);
  const [summary, setSummary] = useState<TwinSummary | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ twin: TwinSummary; consent: Consent; index: JournalIndex; bank: { sets: QuestionSet[] }; waves: Waves }>(`/api/twins/${id}`);
      setConsent(data.consent);
      setIndex(data.index);
      setBank(data.bank.sets);
      setWaves(data.waves);
      setSummary(data.twin);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Unable to load the twin");
    }
  }, [id, onError]);
  useEffect(() => { void load(); }, [load]);

  if (!consent || !index) return <section className="wizard-input"><p className="wizard-caveat">Loading…</p></section>;

  return (
    <section className="twin-studio-body">
      <nav className="wizard-tabs twin-tabs">
        <button className={tab === "journal" ? "active" : ""} onClick={() => setTab("journal")}>Journal</button>
        <button className={tab === "interview" ? "active" : ""} onClick={() => setTab("interview")}>Interviewer</button>
        <button className={tab === "items" ? "active" : ""} onClick={() => setTab("items")}>Held-out test {waves ? `· ${waves.wave1.answered}/${waves.total}` : ""}</button>
        <button className={tab === "mint" ? "active" : ""} onClick={() => setTab("mint")}>Mint {summary?.minted ? "· minted" : ""}</button>
      </nav>
      {tab === "journal" && <Journal id={id} bank={bank} index={index} onChange={load} onError={onError} />}
      {tab === "interview" && <Interviewer id={id} onChange={load} onError={onError} />}
      {tab === "items" && <HeldOut id={id} onError={onError} onSaved={load} />}
      {tab === "mint" && <Mint id={id} consent={consent} summary={summary} index={index} onError={onError} onMinted={onMinted} onChange={load} onDeleted={onDeleted} />}
    </section>
  );
}

// ---------------------------------------------------------------------------

function Journal({ id, bank, index, onChange, onError }: { id: string; bank: QuestionSet[]; index: JournalIndex; onChange: () => Promise<void>; onError: (e: string | null) => void }) {
  const corpusSets = useMemo(() => bank.filter((s) => s.questions.some((q) => q.answerType === "free")).map((s) => ({ ...s, questions: s.questions.filter((q) => q.answerType === "free") })), [bank]);
  const answered = useMemo(() => new Set(index.entries.map((e) => e.promptId)), [index]);
  const ordered = useMemo(() => {
    const core: { set: QuestionSet; q: Question }[] = [];
    const rest: { set: QuestionSet; q: Question }[] = [];
    for (const set of corpusSets) for (const q of set.questions) (q.core ? core : rest).push({ set, q });
    return [...core, ...rest];
  }, [corpusSets]);
  const firstUnanswered = ordered.findIndex((x) => !answered.has(x.q.id));
  const [cursor, setCursor] = useState<number>(firstUnanswered >= 0 ? firstUnanswered : 0);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [showEntries, setShowEntries] = useState(false);
  const [voiceTake, setVoiceTake] = useState<{ blob: Blob; asrModel: string } | null>(null);

  const current = ordered[cursor];
  const coreTotal = ordered.filter((x) => x.q.core).length;
  const coreDone = ordered.filter((x) => x.q.core && answered.has(x.q.id)).length;

  const save = async () => {
    if (!current || !text.trim()) return;
    setBusy(true);
    onError(null);
    try {
      const audio = voiceTake ? await uploadAudio(id, voiceTake.blob) : null;
      await api(`/api/twins/${id}/entries`, {
        method: "POST",
        body: JSON.stringify({
          promptId: current.q.id,
          question: current.q.text,
          transcript: text,
          modality: voiceTake ? "voice" : "typed",
          audio,
          asrModel: voiceTake?.asrModel || null,
        }),
      });
      setText("");
      setVoiceTake(null);
      await onChange();
      const next = ordered.findIndex((x, i) => i > cursor && !answered.has(x.q.id) && x.q.id !== current.q.id);
      setCursor(next >= 0 ? next : Math.min(cursor + 1, ordered.length - 1));
    } catch (e) {
      onError(e instanceof Error ? e.message : "Unable to save");
    } finally {
      setBusy(false);
    }
  };

  const loadEntries = async () => {
    const data = await api<{ entries: Entry[] }>(`/api/twins/${id}/entries`);
    setEntries(data.entries.slice().reverse());
    setShowEntries(true);
  };
  const remove = async (entryId: string) => {
    if (!window.confirm("Delete this entry? The answer is lost.")) return;
    await api(`/api/twins/${id}/entries/${entryId}`, { method: "DELETE" });
    await onChange();
    await loadEntries();
  };

  return (
    <div className="twin-journal">
      <aside className="twin-sets">
        <p className="twin-progress"><b>Core</b> {coreDone}/{coreTotal} answered</p>
        {corpusSets.map((set) => {
          const done = set.questions.filter((q) => answered.has(q.id)).length;
          return (
            <div key={set.id} className="twin-set">
              <div className="twin-set-head"><strong>{set.title}</strong><span>{done}/{set.questions.length}</span></div>
              <div className="twin-bar"><i style={{ width: `${set.questions.length ? (100 * done) / set.questions.length : 0}%` }} /></div>
              <ul>
                {set.questions.map((q) => {
                  const i = ordered.findIndex((x) => x.q.id === q.id);
                  return (
                    <li key={q.id}>
                      <button className={`${i === cursor ? "active" : ""} ${answered.has(q.id) ? "done" : ""}`} onClick={() => { setCursor(i); setText(""); setVoiceTake(null); }}>
                        {answered.has(q.id) ? "✓ " : q.core ? "• " : "· "}{q.text.slice(0, 52)}{q.text.length > 52 ? "…" : ""}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        <button className="sandbox-mini-button" onClick={() => (showEntries ? setShowEntries(false) : void loadEntries())}>{showEntries ? "Hide entries" : `Show ${index.entries.length} entries`}</button>
      </aside>
      <div className="twin-question">
        {current ? (
          <>
            <p className="eyebrow"><span>{current.set.title}{current.q.core ? " · core" : ""}{answered.has(current.q.id) ? " · answered — saving adds another take" : ""}</span></p>
            <h2>{current.q.text}</h2>
            {current.q.sayAloud && <p className="wizard-caveat">Hit Record and say it the way you would tell a friend — your actual words, fillers and all. The transcript stays editable before you save; the audio never leaves this machine.</p>}
            {current.q.followups && current.q.followups.length > 0 && (
              <p className="twin-followups">If you run dry: {current.q.followups.join(" · ")}</p>
            )}
            <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder="Your answer, in your own words — typed, or hit Record and speak it…" />
            {voiceTake && <p className="twin-voice-note">🎙 voice take attached — fix any mangled names in the transcript above, then save</p>}
            <div className="wizard-actions">
              <button className="wizard-primary" disabled={!text.trim() || busy} onClick={() => void save()}>{busy ? "Saving…" : "Save & next"}</button>
              <Recorder
                disabled={busy}
                onTranscript={(spoken, blob, asrModel) => {
                  setText((t) => (t.trim() ? `${t.trim()}\n\n${spoken}` : spoken));
                  setVoiceTake({ blob, asrModel });
                }}
              />
              <button className="text-button" onClick={() => { setText(""); setVoiceTake(null); setCursor(Math.min(cursor + 1, ordered.length - 1)); }}>Skip for now</button>
            </div>
          </>
        ) : (
          <p className="wizard-caveat">No questions available.</p>
        )}
        {showEntries && entries && (
          <div className="twin-entries">
            <h3>Entries</h3>
            {entries.length === 0 && <p className="wizard-caveat">Nothing yet.</p>}
            {entries.map((e) => (
              <article key={e.id} className="twin-entry">
                <header><span>{new Date(e.at).toLocaleString()}</span><span>{e.modality}</span><button className="text-button" onClick={() => void remove(e.id)}>delete</button></header>
                <p className="twin-entry-q">{e.question}</p>
                <p>{e.transcript}</p>
                {e.audio && <audio controls preload="none" src={audioUrl(id, e.audio)} />}
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function HeldOut({ id, onError, onSaved }: { id: string; onError: (e: string | null) => void; onSaved: () => Promise<void> }) {
  const [items, setItems] = useState<Item[]>([]);
  const [waves, setWaves] = useState<Waves | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | number>>({});
  const [wave, setWave] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api<{ items: Item[]; waves: Waves; answers: Record<string, Record<string, string | number>> }>(`/api/twins/${id}/items`);
      setItems(data.items);
      setWaves(data.waves);
      const w: 1 | 2 = data.waves.wave1.complete && !data.waves.wave2.complete ? 2 : 1;
      setWave(w);
      setAnswers(data.answers[w] || {});
    } catch (e) {
      onError(e instanceof Error ? e.message : "Unable to load items");
    }
  }, [id, onError]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    setBusy(true);
    onError(null);
    try {
      await api(`/api/twins/${id}/items/${wave}`, { method: "PUT", body: JSON.stringify({ answers }) });
      await load();
      await onSaved();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Unable to save");
    } finally {
      setBusy(false);
    }
  };

  const wave2Locked = wave === 2 && waves?.wave2.opensAt && new Date(waves.wave2.opensAt).getTime() > Date.now();
  const done = items.filter((i) => answers[i.id] !== undefined).length;

  return (
    <div className="twin-heldout">
      <p className="wizard-caveat">
        These {items.length} items are <b>held out</b>: your answers are stored under <code>data/twins/{id}/items/</code> and never reach the model. Answer them now (wave 1) and again two weeks later (wave 2); the twin's accuracy is scored against how consistent <i>you</i> are — the same test-retest method the Stanford and Columbia twin studies use.
      </p>
      {waves && (
        <p className="twin-progress">
          Wave 1: {waves.wave1.answered}/{waves.total}{waves.wave1.complete ? " ✓" : ""} · Wave 2: {waves.wave2.answered}/{waves.total}{waves.wave2.complete ? " ✓" : waves.wave2.opensAt ? ` (opens ${new Date(waves.wave2.opensAt).toLocaleDateString()})` : " (after wave 1)"}
          {" · "}<span>editing wave {wave}</span>
        </p>
      )}
      {wave2Locked && <div className="notice wizard-notice">Wave 2 opens {new Date(waves!.wave2.opensAt!).toLocaleDateString()} — the gap is the test-retest baseline.</div>}
      <ol className="twin-items">
        {items.map((item) => {
          const labels = item.answerType === "likert5" ? (item.setId === "bigfive" ? LIKERT : LIKERT_AGREE) : item.options || [];
          return (
            <li key={item.id}>
              <p className="twin-item-set">{item.setTitle}</p>
              <p className="twin-item-text">{item.text}</p>
              <div className="twin-item-options">
                {labels.map((label, i) => {
                  const value = item.answerType === "likert5" ? i + 1 : label;
                  const on = answers[item.id] === value;
                  return (
                    <button key={label} className={on ? "active" : ""} disabled={Boolean(wave2Locked)} onClick={() => setAnswers((a) => ({ ...a, [item.id]: value }))}>{label}</button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="wizard-actions">
        <button className="wizard-primary" disabled={busy || !done || Boolean(wave2Locked)} onClick={() => void save()}>{busy ? "Saving…" : `Save wave ${wave} (${done}/${items.length})`}</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

type StepState = "pending" | "running" | "done" | "warn" | "error";

function Mint({ id, consent, summary, index, onError, onMinted, onChange, onDeleted }: { id: string; consent: Consent; summary: TwinSummary | null; index: JournalIndex; onError: (e: string | null) => void; onMinted: (id: string) => void; onChange: () => Promise<void>; onDeleted: () => void }) {
  const [worldLog, setWorldLog] = useState<string>("");
  const [worldBusy, setWorldBusy] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const [stepStates, setStepStates] = useState<Record<string, StepState>>({});
  const [stepWarnings, setStepWarnings] = useState<Record<string, string[]>>({});
  const [minting, setMinting] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [cloud, setCloud] = useState(consent.cloudOptIn);

  const coreDone = Object.values(index.coverage || {}).reduce((n, c) => n + c.coreAnswered, 0);
  const coreTarget = Object.values(index.coverage || {}).reduce((n, c) => n + c.coreTarget, 0);

  const buildWorld = async () => {
    setWorldBusy(true);
    setWorldLog("Building the world of your life from the journal…");
    onError(null);
    try {
      const response = await fetch(`/api/twins/${id}/world`, { method: "POST" });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        throw new Error((data as { error?: string }).error || "Unable to build the world");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf("\n\n")) !== -1) {
          const chunk = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 2);
          if (!chunk.startsWith("data:")) continue;
          const event = JSON.parse(chunk.slice(5)) as { type: string; stage?: string; done?: number; total?: number; notes?: number; error?: string; world?: { name: string; entries: number } };
          if (event.type === "progress") setWorldLog(`${event.stage}${event.total ? ` ${event.done}/${event.total}` : ""}${event.notes ? ` · ${event.notes} notes` : ""}`);
          if (event.type === "error") throw new Error(event.error);
          if (event.type === "done") setWorldLog(`Built “${event.world?.name}” with ${event.world?.entries} lore entries.`);
        }
      }
      await onChange();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Unable to build the world");
      setWorldLog("");
    } finally {
      setWorldBusy(false);
    }
  };

  const mint = async () => {
    setMinting(true);
    onError(null);
    setStepStates({});
    setStepWarnings({});
    try {
      const start = await api<{ draft: { id: string }; steps: string[] }>("/api/wizard", { method: "POST", body: JSON.stringify({ mode: "twin", twinId: id }) });
      setSteps(start.steps);
      for (const step of start.steps) {
        setStepStates((s) => ({ ...s, [step]: "running" }));
        const data = await api<{ artifact: unknown; warnings: string[] }>(`/api/wizard/${start.draft.id}/step`, { method: "POST", body: JSON.stringify({ step }) });
        setStepWarnings((w) => ({ ...w, [step]: data.warnings || [] }));
        setStepStates((s) => ({ ...s, [step]: data.artifact === null ? "error" : data.warnings?.length ? "warn" : "done" }));
        if (data.artifact === null) throw new Error(`${STEP_LABELS[step] || step} could not be parsed — try minting again`);
      }
      const committed = await api<{ id: string }>(`/api/wizard/${start.draft.id}/commit`, { method: "POST", body: JSON.stringify({}) });
      await onChange();
      onMinted(committed.id);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Minting failed");
    } finally {
      setMinting(false);
    }
  };

  const saveCloud = async (value: boolean) => {
    setCloud(value);
    try {
      await api(`/api/twins/${id}/consent`, { method: "PUT", body: JSON.stringify({ cloudOptIn: value }) });
      await onChange();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Unable to update consent");
    }
  };

  const deleteEverything = async () => {
    try {
      await api(`/api/twins/${id}/everything`, { method: "DELETE", body: JSON.stringify({ confirm }) });
      onDeleted();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Unable to delete");
    }
  };

  return (
    <div className="twin-mint">
      <section>
        <h2>1 · The world of your life</h2>
        <p className="wizard-caveat">Built from your chapters, scenes, and people: your era, your place, the real people in your life as the twin's "world bible". Optional but recommended — the twin is minted native to it. Needs a few narrative answers first.</p>
        <div className="wizard-actions">
          <button className="wizard-primary" disabled={worldBusy} onClick={() => void buildWorld()}>{summary?.world ? "Rebuild life-world" : "Build life-world"}</button>
          {worldLog && <span className="twin-progress">{worldLog}</span>}
        </div>
      </section>
      <section>
        <h2>2 · Mint the twin</h2>
        <p className="wizard-caveat">Core coverage {coreDone}/{coreTarget}. The wizard reads the whole journal as your own words (no quotation-mark gate: every sentence is yours), drafts the outline, persona, psyche, anchor, personal lore, and counterfactuals on the local model, and saves the character into <code>characters/{id}/</code>. {summary?.minted ? "Re-minting replaces the spec files; the journal is untouched." : ""}</p>
        {steps.length > 0 && (
          <div className="wizard-progress twin-steps">
            {steps.map((step, i) => {
              const state = stepStates[step] || "pending";
              return (
                <div key={step} className={`wizard-step ${state}`}>
                  <span className="wizard-step-index">{String(i + 1).padStart(2, "0")}</span>
                  <span className="wizard-step-label">{STEP_LABELS[step] || step}{stepWarnings[step]?.length ? ` — ${stepWarnings[step].join("; ")}` : ""}</span>
                  <span className="wizard-step-state">{state === "pending" && "·"}{state === "running" && <i className="wizard-spinner" />}{state === "done" && "✓"}{state === "warn" && "△"}{state === "error" && "✕"}</span>
                </div>
              );
            })}
          </div>
        )}
        <div className="wizard-actions">
          <button className="wizard-primary" disabled={minting || index.entries.length === 0} onClick={() => void mint()}>{minting ? "Minting…" : summary?.minted ? "Re-mint twin" : "Mint twin"}</button>
          {index.entries.length === 0 && <span className="wizard-caveat">Answer some questions first.</span>}
        </div>
      </section>
      <section>
        <h2>Consent & privacy</h2>
        <p className="wizard-caveat">Subject: <b>{consent.subject}</b> · authorized by {consent.authorizedBy} · {consent.noGo.length} no-go topic{consent.noGo.length === 1 ? "" : "s"}{consent.noGo.length ? ` (${consent.noGo.map((n) => n.topic).join(", ")})` : ""}. Nothing this twin says or is told is ever logged to the training flywheel.</p>
        <label className="twin-check">
          <input type="checkbox" checked={cloud} onChange={(e) => void saveCloud(e.target.checked)} />
          <span>Allow cloud processing for this twin (frontier spec pass on distilled notes, voice mode). Off = strictly local.</span>
        </label>
        <div className="twin-danger">
          <input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={`type "${id}" to delete everything`} />
          <button className="text-button" disabled={confirm !== id} onClick={() => void deleteEverything()}>Delete this twin and all its data</button>
        </div>
      </section>
    </div>
  );
}


// ---------------------------------------------------------------------------

interface Lens { id: string; label: string; areas: string[] }
interface ChatMsg { role: "interviewer" | "subject"; text: string }
interface SessionSummary { id: string; lens: string; startedAt: string; endedAt: string | null; entries: number; lastAt: string }

function Interviewer({ id, onChange, onError }: { id: string; onChange: () => Promise<void>; onError: (e: string | null) => void }) {
  const [lenses, setLenses] = useState<Lens[]>([]);
  const [lens, setLens] = useState("biographer");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [entries, setEntries] = useState(0);
  const [voiceTake, setVoiceTake] = useState<{ blob: Blob; asrModel: string } | null>(null);

  const [resumable, setResumable] = useState<SessionSummary | null>(null);

  useEffect(() => {
    void api<{ lenses: Lens[] }>("/api/twins/lenses").then((d) => setLenses(d.lenses)).catch(() => {});
    void api<{ sessions: SessionSummary[] }>(`/api/twins/${id}/interview/sessions`)
      .then((d) => setResumable(d.sessions.find((s) => !s.endedAt) || null))
      .catch(() => {});
  }, [id]);

  const resume = async (summary: SessionSummary) => {
    setBusy(true);
    onError(null);
    try {
      const d = await api<{ session: { id: string; lens: string; entries: number; messages: ChatMsg[] } }>(`/api/twins/${id}/interview/${summary.id}`);
      setLens(d.session.lens);
      setSessionId(d.session.id);
      setMessages(d.session.messages);
      setEntries(d.session.entries);
      setResumable(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Unable to resume");
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setBusy(true);
    onError(null);
    try {
      const d = await api<{ sessionId: string; say: string }>(`/api/twins/${id}/interview`, { method: "POST", body: JSON.stringify({ lens }) });
      setSessionId(d.sessionId);
      setMessages([{ role: "interviewer", text: d.say }]);
      setEntries(0);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Unable to start");
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (!sessionId || !text.trim() || busy) return;
    const said = text.trim();
    const take = voiceTake;
    setText("");
    setVoiceTake(null);
    setMessages((m) => [...m, { role: "subject", text: said }]);
    setBusy(true);
    onError(null);
    try {
      const audio = take ? await uploadAudio(id, take.blob) : null;
      const d = await api<{ say: string; entries: number }>(`/api/twins/${id}/interview/${sessionId}/turn`, { method: "POST", body: JSON.stringify({ text: said, audio, asrModel: take?.asrModel || null }) });
      setMessages((m) => [...m, { role: "interviewer", text: d.say }]);
      setEntries(d.entries);
      await onChange();
    } catch (e) {
      onError(e instanceof Error ? e.message : "The interviewer stumbled");
    } finally {
      setBusy(false);
    }
  };

  const end = async () => {
    if (!sessionId) return;
    try {
      await api(`/api/twins/${id}/interview/${sessionId}/end`, { method: "POST", body: JSON.stringify({}) });
    } catch {
      // session already closed is fine
    }
    setSessionId(null);
    setMessages([]);
    setEntries(0);
    await onChange();
  };

  return (
    <div className="twin-interview">
      {!sessionId ? (
        <div className="twin-interview-start">
          {resumable && (
            <div className="notice twin-resume-notice">
              You left a {resumable.lens} session open on {new Date(resumable.lastAt).toLocaleString()} ({resumable.entries} answer{resumable.entries === 1 ? "" : "s"} captured — all safely in the journal).
              {" "}
              <button className="text-button" disabled={busy} onClick={() => void resume(resumable)}>Continue it</button>
              {" or start fresh below."}
            </div>
          )}
          <p className="wizard-caveat">A conversation instead of a form: the interviewer works toward whatever the journal is thinnest on, one question at a time, chasing specific scenes in your own words. Every answer becomes a normal journal entry. Answer as long or as short as feels natural — short answers are information too.</p>
          <div className="sandbox-segments" role="radiogroup" aria-label="Interviewer lens">
            {lenses.map((l) => (
              <button key={l.id} className={lens === l.id ? "active" : ""} onClick={() => setLens(l.id)}>{l.label}</button>
            ))}
          </div>
          <div className="wizard-actions">
            <button className="wizard-primary" disabled={busy} onClick={() => void start()}>{busy ? "Starting…" : "Start a session"}</button>
          </div>
        </div>
      ) : (
        <div className="twin-interview-chat">
          <p className="twin-progress">{entries} answer{entries === 1 ? "" : "s"} captured this session · lens: {lenses.find((l) => l.id === lens)?.label || lens}</p>
          <div className="twin-chat-log">
            {messages.map((m, i) => (
              <p key={i} className={m.role === "interviewer" ? "twin-chat-q" : "twin-chat-a"}>{m.text}</p>
            ))}
            {busy && <p className="twin-chat-q twin-chat-busy">…</p>}
          </div>
          <textarea
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
            placeholder="Answer in your own words — typed or spoken. Enter to send, Shift+Enter for a new line"
          />
          {voiceTake && <p className="twin-voice-note">🎙 voice take attached — fix any mangled names above, then send</p>}
          <div className="wizard-actions">
            <button className="wizard-primary" disabled={busy || !text.trim()} onClick={() => void send()}>Send</button>
            <Recorder
              disabled={busy}
              onTranscript={(spoken, blob, asrModel) => {
                setText((t) => (t.trim() ? `${t.trim()}\n\n${spoken}` : spoken));
                setVoiceTake({ blob, asrModel });
              }}
            />
            <button className="text-button" onClick={() => void end()}>End session</button>
          </div>
        </div>
      )}
    </div>
  );
}
