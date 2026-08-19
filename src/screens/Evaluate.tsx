import { useEffect, useState } from "react";
import { ThemeToggle } from "../components/ThemeToggle";
import type { FigureManifest, ScenarioValues } from "../types";

type ProbeTurn = string | { stage: string } | { beat: true };

interface ProbeInfo {
  id: string;
  title: string;
  encounterMode?: "scene" | "testimony";
  turns: ProbeTurn[];
  rubric: string[];
  own: boolean;
  note?: string;
  direction?: string;
  secret?: string;
}

interface Metrics {
  replies: number;
  avgWords: number;
  maxWords: number;
  avgBeats: number;
  narrationShare: number;
  thirdPersonSlips: number;
  generalizing: number;
  endsWithQuestion?: number;
  shapeBands?: number;
  repetition: number;
}

function turnText(turn: ProbeTurn): string {
  if (typeof turn === "string") return turn;
  if ("stage" in turn) return `(stage: ${turn.stage})`;
  return "(a beat passes)";
}

interface Score {
  item: string;
  score: number | null;
  reason: string;
}

interface ProbeResult {
  id: string;
  title: string;
  transcript: { role: string; text: string; notes?: string[]; silence?: boolean; speaker?: string }[];
  scores: Score[];
  note: string;
  average: number | null;
  previousAverage: number | null;
  delta: number | null;
  metrics?: Metrics | null;
  inner?: { mood: Record<string, number>; intention: string; belief?: string } | null;
  error?: string;
}

interface RunSummary {
  id: string;
  at: string;
  label: string;
  overall: number | null;
  values: ScenarioValues;
  provider: { kind: string; model: string };
  judge: { kind: string; model: string };
  probes: { id: string; title: string; average: number | null; error: string | null }[];
}

interface Run extends Omit<RunSummary, "probes"> {
  previousOverall: number | null;
  delta: number | null;
  probes: ProbeResult[];
}

function fmt(n: number | null | undefined) {
  return n == null ? "—" : n.toFixed(2);
}

function delta(n: number | null | undefined) {
  if (n == null) return "";
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}`;
}

export function Evaluate({ figure, values, onClose }: { figure: FigureManifest; values: ScenarioValues; onClose: () => void }) {
  const [probes, setProbes] = useState<ProbeInfo[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [label, setLabel] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Record<string, "pending" | "playing" | "judging" | "done" | "error">>({});
  const [live, setLive] = useState<Record<string, ProbeResult>>({});
  const [current, setCurrent] = useState<Run | null>(null);
  const [openProbe, setOpenProbe] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [drafted, setDrafted] = useState<ProbeInfo[] | null>(null);
  const [probesOpen, setProbesOpen] = useState(false);

  const load = () => {
    fetch(`/api/characters/${figure.id}/eval`)
      .then((r) => (r.ok ? r.json() : { runs: [], probes: [] }))
      .then((data: { runs: RunSummary[]; probes: ProbeInfo[] }) => {
        setProbes(data.probes || []);
        setSelected((cur) => (cur.length ? cur : (data.probes || []).map((p) => p.id)));
        setRuns(data.runs || []);
      })
      .catch(() => undefined);
  };
  useEffect(load, [figure.id]);

  const ownProbes = probes.filter((p) => p.own);

  const draftOwn = async () => {
    setDrafting(true);
    setError(null);
    try {
      const response = await fetch(`/api/characters/${figure.id}/probes/draft`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ count: 6 }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to draft probes");
      setDrafted(data.probes || []);
      setProbesOpen(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to draft probes");
    } finally {
      setDrafting(false);
    }
  };

  const saveOwn = async (next: ProbeInfo[]) => {
    const response = await fetch(`/api/characters/${figure.id}/probes`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ probes: next }) });
    if (response.ok) {
      setDrafted(null);
      load();
    } else {
      setError("Unable to save probes");
    }
  };

  const viewRun = async (id: string) => {
    const data = await fetch(`/api/characters/${figure.id}/eval/${id}`).then((r) => (r.ok ? r.json() : null));
    if (data?.run) {
      setCurrent(data.run);
      setLive({});
      setOpenProbe(null);
    }
  };

  const run = async () => {
    setRunning(true);
    setError(null);
    setCurrent(null);
    setLive({});
    setProgress(Object.fromEntries(selected.map((id) => [id, "pending" as const])));
    try {
      const response = await fetch(`/api/characters/${figure.id}/eval`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ values, probeIds: selected, label }),
      });
      if (!response.ok || !response.body) throw new Error("Could not start the evaluation");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line.startsWith("data:")) continue;
          let event: { type?: string; probe?: string; result?: ProbeResult; run?: Run; error?: string };
          try {
            event = JSON.parse(line.slice(5));
          } catch {
            continue;
          }
          if (event.type === "probe_start" && event.probe) setProgress((p) => ({ ...p, [event.probe!]: "playing" }));
          if (event.type === "probe_played" && event.probe) setProgress((p) => ({ ...p, [event.probe!]: "judging" }));
          if (event.type === "probe_done" && event.probe && event.result) {
            setProgress((p) => ({ ...p, [event.probe!]: event.result!.error ? "error" : "done" }));
            setLive((l) => ({ ...l, [event.probe!]: event.result! }));
          }
          if (event.type === "done" && event.run) {
            setCurrent(event.run);
            load();
          }
          if (event.type === "error") setError(event.error || "Evaluation failed");
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Evaluation failed");
    } finally {
      setRunning(false);
    }
  };

  const changedValues = Object.entries(values);
  const shownProbes: ProbeResult[] = current ? current.probes : Object.values(live);

  return (
    <main className="wizard-shell">
      <header className="wizard-header">
        <div>
          <p className="eyebrow"><span>Evaluate</span></p>
          <h1>{figure.displayName}</h1>
        </div>
        <div className="wizard-header-actions">
          <ThemeToggle variant="inline" />
          <button className="close-button" onClick={onClose} aria-label="Close">×</button>
        </div>
      </header>

      {error && <div className="notice wizard-notice" role="alert">{error}</div>}

      <section className="wizard-input eval-setup">
        <p className="wizard-provider-note">
          Each probe is a short scripted exchange — a touch, a blow, an unfamiliar object, an accusation, a question about their past, a kindness, a direction to follow, a boundary to hold. The character plays it through the real chat path (inner life, retrieval, director, review), and a judge scores every rubric item 1–5 with a reason. Runs are kept in <code>data/eval/{figure.id}/</code>, and each is compared with the one before, so you can change a dial or a psyche line and see what actually moved.
        </p>
        <div className="eval-controls">
          <div className="eval-own">
            <button className="sandbox-forget-all" disabled={drafting} onClick={() => void draftOwn()}>
              {drafting ? "Drafting…" : `Draft probes only ${figure.shortName} can fail`}
            </button>
            {ownProbes.length > 0 && (
              <button className="sandbox-link" onClick={() => setProbesOpen((c) => !c)}>{probesOpen ? "hide" : "show"} {ownProbes.length} own probe{ownProbes.length === 1 ? "" : "s"}</button>
            )}
            <button className="sandbox-link" onClick={() => setSelected(probes.map((p) => p.id))}>all</button>
            <button className="sandbox-link" onClick={() => setSelected(probes.filter((p) => p.own).map((p) => p.id))}>own only</button>
            <button className="sandbox-link" onClick={() => setSelected([])}>none</button>
          </div>
          {drafted && (
            <div className="eval-drafted">
              <p className="wizard-caveat">Drafted from the psyche, canon, and evidence — review, then keep what's right. Saving replaces {figure.shortName}'s own probes.</p>
              <ul className="eval-probe-list">
                {drafted.map((p, index) => (
                  <li key={p.id}>
                    <b>{p.title}</b> <small>({p.id})</small>
                    <button className="sandbox-forget" title="Drop this one" onClick={() => setDrafted(drafted.filter((_, i) => i !== index))}>×</button>
                    <div className="eval-probe-turns">{p.turns.map((t, i) => <span key={i}>{turnText(t)}</span>)}</div>
                    <ul>{p.rubric.map((r, i) => <li key={i}>{r}</li>)}</ul>
                    {p.note && <em>{p.note}</em>}
                  </li>
                ))}
              </ul>
              <div className="eval-drafted-actions">
                <button className="primary-start eval-run" disabled={!drafted.length} onClick={() => void saveOwn(drafted)}>Save as {figure.shortName}'s probes</button>
                <button className="sandbox-forget-all" onClick={() => setDrafted(null)}>Discard</button>
              </div>
            </div>
          )}
          {probesOpen && ownProbes.length > 0 && !drafted && (
            <ul className="eval-probe-list">
              {ownProbes.map((p) => (
                <li key={p.id}>
                  <b>{p.title}</b> <small>({p.id})</small>
                  <button className="sandbox-forget" title="Delete this probe" onClick={() => void saveOwn(ownProbes.filter((o) => o.id !== p.id))}>×</button>
                  <div className="eval-probe-turns">{p.turns.map((t, i) => <span key={i}>{turnText(t)}</span>)}</div>
                  <ul>{p.rubric.map((r, i) => <li key={i}>{r}</li>)}</ul>
                  {p.note && <em>{p.note}</em>}
                </li>
              ))}
              <li><small>Stored in characters/{figure.id}/probes.json — edit by hand for finer control.</small></li>
            </ul>
          )}
          <div className="eval-probes">
            {probes.map((probe) => (
              <label key={probe.id} className="eval-probe-pick" title={`${probe.turns.map(turnText).join(" / ")}\n\n${probe.rubric.map((r) => `• ${r}`).join("\n")}`}>
                <input
                  type="checkbox"
                  checked={selected.includes(probe.id)}
                  disabled={running}
                  onChange={() => setSelected((cur) => (cur.includes(probe.id) ? cur.filter((id) => id !== probe.id) : [...cur, probe.id]))}
                />
                {probe.title}
                {probe.own && <small> · own</small>}
                {progress[probe.id] && <em className={`eval-state ${progress[probe.id]}`}>{progress[probe.id]}</em>}
              </label>
            ))}
          </div>
          <label className="eval-label">
            <span>Label for this run</span>
            <input value={label} disabled={running} onChange={(e) => setLabel(e.target.value)} placeholder='e.g. "fear 80" or "after psyche edit"' />
          </label>
          <p className="wizard-caveat">
            {changedValues.length
              ? `Reality in force: ${changedValues.map(([k, v]) => `${k.replace(/^trait_/, "")}=${String(v)}`).join(", ")} (from the Reality panel). Moved temperament dials add a "dial check" rubric item.`
              : "Reality: canon. Adjust dials in the Reality panel first to test them."}
          </p>
          <button className="primary-start eval-run" disabled={running || !selected.length} onClick={() => void run()}>
            {running ? "Running…" : `Run ${selected.length} probe${selected.length === 1 ? "" : "s"}`}
          </button>
        </div>
      </section>

      {(shownProbes.length > 0 || current) && (
        <section className="eval-results">
          <h2>
            {current ? `${new Date(current.at).toLocaleString()}${current.label ? ` — ${current.label}` : ""}` : "This run"}
            {current && (
              <small>
                {" "}· voice {current.provider.model} · judge {current.judge.model} · overall <b>{fmt(current.overall)}</b>
                {current.previousOverall != null && ` (prev ${fmt(current.previousOverall)}, ${delta(current.delta)})`}
              </small>
            )}
          </h2>
          <table className="eval-table">
            <thead>
              <tr><th>Probe</th><th>Score</th><th>Prev</th><th>Δ</th><th>Judge's note</th></tr>
            </thead>
            <tbody>
              {shownProbes.map((p) => (
                <tr key={p.id} className={openProbe === p.id ? "open" : ""} onClick={() => setOpenProbe(openProbe === p.id ? null : p.id)}>
                  <td>{p.title || p.id}</td>
                  <td><b>{p.error ? "error" : fmt(p.average)}</b></td>
                  <td>{fmt(p.previousAverage)}</td>
                  <td className={p.delta != null ? (p.delta > 0 ? "up" : p.delta < 0 ? "down" : "") : ""}>{delta(p.delta)}</td>
                  <td>{p.error || p.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {openProbe && shownProbes.find((p) => p.id === openProbe) && (() => {
            const p = shownProbes.find((x) => x.id === openProbe)!;
            return (
              <div className="eval-detail">
                <div className="eval-transcript">
                  {p.transcript.map((m, i) => (
                    <p key={i} className={m.role}>
                      <strong>{m.role === "user" ? "Visitor" : m.role === "system" ? "Scene" : m.role === "beat" ? "Beat" : m.speaker && m.speaker !== figure.id ? m.speaker : figure.shortName}</strong> {m.silence ? <i>(chooses not to speak or act)</i> : m.text}
                      {m.notes?.length ? <em> [director: {m.notes.join(" · ")}]</em> : null}
                    </p>
                  ))}
                  {p.inner?.belief && <p className="eval-inner"><strong>Believes</strong> {p.inner.belief}</p>}
                  {p.inner?.intention && <p className="eval-inner"><strong>After</strong> {p.inner.intention}</p>}
                </div>
                <div>
                  <ul className="eval-scores">
                    {p.scores.map((s, i) => (
                      <li key={i}><b className={`score-${s.score ?? 0}`}>{s.score ?? "?"}</b> <span>{s.item}</span>{s.reason && <em> — {s.reason}</em>}</li>
                    ))}
                  </ul>
                  {p.metrics && (
                    <p className="eval-metrics">
                      {p.metrics.avgWords} words avg (max {p.metrics.maxWords}) · {p.metrics.avgBeats} action beats · narration {p.metrics.narrationShare}% · repetition {p.metrics.repetition}
                      {p.metrics.generalizing ? <b> · generalizing ×{p.metrics.generalizing}</b> : null}
                      {p.metrics.thirdPersonSlips ? <b> · third-person ×{p.metrics.thirdPersonSlips}</b> : null}
                      {p.metrics.endsWithQuestion ? <b> · ends on a question ×{p.metrics.endsWithQuestion}</b> : null}
                      {p.metrics.shapeBands && p.metrics.replies > 2 && p.metrics.shapeBands === 1 ? <b> · one shape throughout</b> : null}
                    </p>
                  )}
                </div>
              </div>
            );
          })()}
        </section>
      )}

      {runs.length > 0 && (
        <section className="eval-history">
          <h2>Past runs</h2>
          <table className="eval-table">
            <thead><tr><th>When</th><th>Label</th><th>Reality</th><th>Voice</th><th>Overall</th></tr></thead>
            <tbody>
              {[...runs].reverse().map((r) => (
                <tr key={r.id} className={current?.id === r.id ? "open" : ""} onClick={() => void viewRun(r.id)}>
                  <td>{new Date(r.at).toLocaleString()}</td>
                  <td>{r.label}</td>
                  <td>{Object.keys(r.values || {}).length ? Object.entries(r.values).map(([k, v]) => `${k.replace(/^trait_/, "")}=${String(v)}`).join(", ") : "canon"}</td>
                  <td>{r.provider?.model}</td>
                  <td><b>{fmt(r.overall)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}
