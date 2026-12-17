// Source attribution in the transcript: marks on a twin's reply showing which
// parts trace to genuine source passages, a citation on hover or focus, and the
// evidence passage in a side panel on click / Enter / tap. Nothing here calls a
// model; the server computes the marks (server/lib/attribution.js).
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Attribution,
  AttributionSpan,
  AttributionStatus,
  NO_SOURCES_NOTE,
  PassageResponse,
  TIER_LABEL,
  TIER_NOTE,
  UNMARKED_NOTE,
  attributionFits,
  chipText,
  passageUrl,
  textHash,
  tierLine,
} from "../lib/attribution";
import "../attribution.css";

const SHOW_KEY = "thespis-show-sources";
// The static demo has no server: the feature is hidden there entirely.
const AVAILABLE = import.meta.env.VITE_DEMO !== "1";
// A reply that arrives final without marks waits this long for the stream's
// attribution event before fetching its own.
const LAZY_DELAY_MS = 4500;

/** *Stage business* in italics; everything else as text. */
export function renderStage(text: string, keyPrefix = "s"): ReactNode {
  const parts = text.split(/(\*[^*\n]+\*)/g);
  if (parts.length === 1) return text;
  return parts.map((part, index) =>
    part.startsWith("*") && part.endsWith("*") && part.length > 2 ? (
      <em key={`${keyPrefix}${index}`} className="action-beat">{part.slice(1, -1)}</em>
    ) : (
      <span key={`${keyPrefix}${index}`}>{part}</span>
    ),
  );
}

interface DrawerState {
  characterId: string;
  text: string;
  span: AttributionSpan;
  opener: HTMLElement | null;
}
interface PopoverState {
  span: AttributionSpan;
  rect: DOMRect;
}

interface AttributionContextValue {
  available: boolean;
  show: boolean;
  setShow: (next: boolean) => void;
  status: (characterId: string) => AttributionStatus | null;
  ensureStatus: (characterId: string) => void;
  request: (characterId: string, text: string) => Promise<Attribution | null>;
  openDrawer: (state: DrawerState) => void;
  showPopover: (state: PopoverState | null) => void;
  popoverId: string;
}

const AttributionContext = createContext<AttributionContextValue | null>(null);

export function useAttribution() {
  return useContext(AttributionContext);
}

export function AttributionProvider({ children }: { children: ReactNode }) {
  const [show, setShowState] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SHOW_KEY) !== "off";
    } catch {
      return true;
    }
  });
  const setShow = useCallback((next: boolean) => {
    setShowState(next);
    try {
      window.localStorage.setItem(SHOW_KEY, next ? "on" : "off");
    } catch {
      // ignore
    }
  }, []);
  const [statuses, setStatuses] = useState<Record<string, AttributionStatus | "loading" | "error">>({});
  const statusesRef = useRef(statuses);
  statusesRef.current = statuses;
  const fetchStatus = useCallback((characterId: string) => {
    setStatuses((current) => ({ ...current, [characterId]: current[characterId] && current[characterId] !== "error" ? current[characterId] : "loading" }));
    fetch(`/api/characters/${encodeURIComponent(characterId)}/attribution`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: AttributionStatus | null) => setStatuses((current) => ({ ...current, [characterId]: data && typeof data.hasSources === "boolean" ? data : "error" })))
      .catch(() => setStatuses((current) => ({ ...current, [characterId]: "error" })));
  }, []);
  const status = useCallback(
    (characterId: string) => {
      const s = statuses[characterId];
      return s && s !== "loading" && s !== "error" ? s : null;
    },
    [statuses],
  );
  // Fetched once per character, on first need (and again while building).
  const ensureStatus = useCallback(
    (characterId: string) => {
      if (AVAILABLE && statusesRef.current[characterId] === undefined) fetchStatus(characterId);
    },
    [fetchStatus],
  );
  // While a passage index is building, look again now and then.
  useEffect(() => {
    const building = Object.entries(statuses).filter(([, s]) => typeof s === "object" && s.semantic === "building").map(([id]) => id);
    if (!building.length) return;
    const timer = window.setTimeout(() => building.forEach(fetchStatus), 15000);
    return () => window.clearTimeout(timer);
  }, [statuses, fetchStatus]);

  // Lazy attribution for replies that have none: one request at a time.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const inflight = useRef(new Map<string, Promise<Attribution | null>>());
  const failed = useRef(new Set<string>());
  const request = useCallback((characterId: string, text: string) => {
    const key = `${characterId}|${textHash(text)}`;
    if (failed.current.has(key)) return Promise.resolve(null);
    const existing = inflight.current.get(key);
    if (existing) return existing;
    const job = queue.current.then(async () => {
      try {
        const response = await fetch(`/api/characters/${encodeURIComponent(characterId)}/attribution`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.attribution) throw new Error("no attribution");
        return data.attribution as Attribution;
      } catch {
        failed.current.add(key);
        return null;
      } finally {
        inflight.current.delete(key);
      }
    });
    queue.current = job.catch(() => undefined);
    inflight.current.set(key, job);
    return job;
  }, []);

  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const popoverId = "attribution-popover";
  const openDrawer = useCallback((state: DrawerState) => {
    setPopover(null);
    setDrawer(state);
  }, []);

  const value = useMemo<AttributionContextValue>(
    () => ({ available: AVAILABLE, show, setShow, status, ensureStatus, request, openDrawer, showPopover: setPopover, popoverId }),
    [show, setShow, status, ensureStatus, request, openDrawer],
  );

  return (
    <AttributionContext.Provider value={value}>
      {children}
      {popover && <CitationPopover id={popoverId} state={popover} />}
      {drawer && (
        <EvidenceDrawer
          state={drawer}
          onClose={() => {
            const opener = drawer.opener;
            setDrawer(null);
            if (opener && document.contains(opener)) opener.focus();
          }}
        />
      )}
    </AttributionContext.Provider>
  );
}

// ---------------------------------------------------------------- the reply
interface AttributedReplyProps {
  characterId: string;
  messageId: string;
  text: string;
  final: boolean;
  attribution?: Attribution;
  onAttribution?: (messageId: string, attribution: Attribution) => void;
}

/** A twin's reply with its source marks, the stream caret, and the trace chip. */
export function AttributedReply({ characterId, messageId, text, final, attribution, onAttribution }: AttributedReplyProps) {
  const ctx = useAttribution();
  const [hidden, setHidden] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const active = Boolean(ctx?.available && ctx.show);
  const status = active && ctx ? ctx.status(characterId) : null;
  const fits = attributionFits(attribution, text);
  const ensureStatus = ctx?.ensureStatus;
  useEffect(() => {
    if (active && ensureStatus) ensureStatus(characterId);
  }, [active, ensureStatus, characterId]);

  // Old sessions, voice-mode replies, a stale hash, or marks computed while the
  // index was still building: fetch (again) lazily.
  const stale = !fits || (attribution?.semantic === "building" && status?.semantic === "ready");
  useEffect(() => {
    if (!active || !ctx || !final || !text.trim() || !status?.hasSources || !stale) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      ctx.request(characterId, text).then((result) => {
        if (!cancelled && result && onAttribution) onAttribution(messageId, result);
      });
    }, fits ? 0 : LAZY_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, ctx, final, text, status?.hasSources, stale, fits, characterId, messageId, onAttribution]);

  // A character with no source texts on file has nothing to trace: no marks, no chip.
  const marks = active && fits && !hidden && final && attribution && !attribution.noSources ? attribution.spans : [];
  const showChip = active && final && fits && attribution && status?.hasSources !== false && !attribution.noSources && attribution.summary.speech > 0;

  return (
    <>
      <p>
        {marks.length ? <MarkedText characterId={characterId} text={text} spans={marks} /> : renderStage(text)}
        <span className={!final ? "stream-caret" : ""} />
      </p>
      {showChip && attribution && (
        <div className="attr-chip-row">
          <button
            type="button"
            className={`attr-chip${hidden ? " off" : ""}`}
            aria-pressed={!hidden}
            aria-expanded={legendOpen}
            onClick={() => {
              setHidden((current) => !current);
              setLegendOpen(true);
            }}
            title={hidden ? "Show the source marks for this reply" : "Hide the source marks for this reply"}
          >
            {chipText(attribution)}
          </button>
          {legendOpen && (
            <button type="button" className="attr-legend-close" onClick={() => setLegendOpen(false)} aria-label="Close the legend">×</button>
          )}
          {legendOpen && <AttributionLegend />}
        </div>
      )}
    </>
  );
}

export function AttributionLegend({ noSources = false, inline = false }: { noSources?: boolean; inline?: boolean }) {
  if (noSources) return <span className="attr-legend attr-legend-none">{NO_SOURCES_NOTE}</span>;
  if (inline) {
    // Phrasing content only: this sits inside the composer's note paragraph.
    return (
      <span className="attr-legend attr-legend-inline" role="note" aria-label="What the marks mean">
        <span><span className="attr-swatch attr-own" aria-hidden="true">abc</span> <strong>{TIER_LABEL.own}.</strong> {TIER_NOTE.own}</span>
        <span><span className="attr-swatch attr-near" aria-hidden="true">abc</span> <strong>{TIER_LABEL.near}.</strong> {TIER_NOTE.near}</span>
        <span><span className="attr-swatch attr-profile" aria-hidden="true">abc</span> <strong>{TIER_LABEL.profile}.</strong> {TIER_NOTE.profile}</span>
        <span><span className="attr-swatch" aria-hidden="true">abc</span> {UNMARKED_NOTE}</span>
      </span>
    );
  }
  return (
    <ul className="attr-legend" aria-label="What the marks mean">
      <li><span className="attr-swatch attr-own" aria-hidden="true">abc</span> <strong>{TIER_LABEL.own}.</strong> {TIER_NOTE.own}</li>
      <li><span className="attr-swatch attr-near" aria-hidden="true">abc</span> <strong>{TIER_LABEL.near}.</strong> {TIER_NOTE.near}</li>
      <li><span className="attr-swatch attr-profile" aria-hidden="true">abc</span> <strong>{TIER_LABEL.profile}.</strong> {TIER_NOTE.profile}</li>
      <li><span className="attr-swatch" aria-hidden="true">abc</span> {UNMARKED_NOTE}</li>
    </ul>
  );
}

/** The global "Show sources" switch (for the composer line), plus the no-sources note. */
export function SourcesToggle({ characterId }: { characterId: string }) {
  const ctx = useAttribution();
  const [legend, setLegend] = useState(false);
  const ensureStatus = ctx?.ensureStatus;
  const show = Boolean(ctx?.show);
  useEffect(() => {
    if (show && ensureStatus) ensureStatus(characterId);
  }, [show, ensureStatus, characterId]);
  if (!ctx?.available) return null;
  const status = ctx.show ? ctx.status(characterId) : null;
  return (
    <>
      {" · "}
      <button type="button" className="notes-inline" onClick={() => ctx.setShow(!ctx.show)} aria-pressed={ctx.show} title="Mark which parts of each reply trace to source passages">
        {ctx.show ? "hide sources" : "show sources"}
      </button>
      {ctx.show && status && !status.hasSources && <span className="attr-none-inline"> · {NO_SOURCES_NOTE}</span>}
      {ctx.show && status?.hasSources && (
        <>
          {" · "}
          <button type="button" className="notes-inline" onClick={() => setLegend((v) => !v)} aria-expanded={legend}>
            {legend ? "hide key" : "what the marks mean"}
          </button>
          {legend && <AttributionLegend inline />}
        </>
      )}
    </>
  );
}

const hoverCapable = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(hover: hover)").matches : true);

function MarkedText({ characterId, text, spans }: { characterId: string; text: string; spans: AttributionSpan[] }) {
  const ctx = useAttribution();
  const out: ReactNode[] = [];
  let cursor = 0;
  spans.forEach((span, i) => {
    if (span.start < cursor || span.end > text.length || span.end <= span.start) return;
    if (span.start > cursor) out.push(<span key={`t${i}`}>{renderStage(text.slice(cursor, span.start), `t${i}-`)}</span>);
    out.push(
      <mark
        key={`m${i}`}
        className={`attr attr-${span.tier}`}
        role="button"
        tabIndex={0}
        aria-describedby={ctx?.popoverId}
        aria-label={`${TIER_LABEL[span.tier]}: ${span.sources[0]?.label || "source"}. Open the evidence.`}
        onMouseEnter={(event) => {
          if (hoverCapable()) ctx?.showPopover({ span, rect: event.currentTarget.getBoundingClientRect() });
        }}
        onMouseLeave={() => ctx?.showPopover(null)}
        onFocus={(event) => ctx?.showPopover({ span, rect: event.currentTarget.getBoundingClientRect() })}
        onBlur={() => ctx?.showPopover(null)}
        onClick={(event) => ctx?.openDrawer({ characterId, text, span, opener: event.currentTarget })}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            ctx?.openDrawer({ characterId, text, span, opener: event.currentTarget });
          } else if (event.key === "Escape") {
            ctx?.showPopover(null);
          }
        }}
      >
        {text.slice(span.start, span.end)}
      </mark>,
    );
    cursor = span.end;
  });
  if (cursor < text.length) out.push(<span key="tail">{renderStage(text.slice(cursor), "tail-")}</span>);
  return <>{out}</>;
}

// ---------------------------------------------------------------- popover
function CitationPopover({ id, state }: { id: string; state: PopoverState }) {
  const { span, rect } = state;
  const first = span.sources[0];
  const extra = Math.max(0, span.sources.length - 1) + (span.more || 0);
  const below = rect.top < 160;
  const style: React.CSSProperties = {
    left: Math.max(8, Math.min(rect.left, window.innerWidth - 336)),
    ...(below ? { top: rect.bottom + 8 } : { bottom: window.innerHeight - rect.top + 8 }),
  };
  return (
    <div id={id} role="tooltip" className={`attr-popover attr-popover-${span.tier}`} style={style}>
      {first && (
        <>
          <strong className="attr-pop-label">{first.label}</strong>
          {first.title && <span className="attr-pop-title">{first.title}</span>}
          {(first.date || first.page) && <span className="attr-pop-meta">{[first.date, first.page].filter(Boolean).join(" · ")}</span>}
        </>
      )}
      <span className="attr-pop-tier">{tierLine(span)}{extra > 0 ? ` · +${extra} more` : ""}</span>
      {span.tier !== "own" && <span className="attr-pop-note">{TIER_NOTE[span.tier]}</span>}
      <span className="attr-pop-hint">Click or press Enter to open the evidence</span>
    </div>
  );
}

// ---------------------------------------------------------------- drawer
function EvidenceDrawer({ state, onClose }: { state: DrawerState; onClose: () => void }) {
  const { characterId, text, span } = state;
  const [active, setActive] = useState(0);
  const [passage, setPassage] = useState<PassageResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const highlightRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const source = span.sources[active] || span.sources[0];

  useEffect(() => {
    setActive(0);
  }, [span]);

  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    setPassage(null);
    setError(null);
    if (!source || source.kind === "spec") return;
    let cancelled = false;
    setLoading(true);
    fetch(passageUrl(characterId, source))
      .then(async (r) => {
        const data = await r.json().catch(() => null);
        if (!r.ok) throw new Error(data?.error || "The passage could not be loaded.");
        return data as PassageResponse;
      })
      .then((data) => {
        if (!cancelled) setPassage(data);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "The passage could not be loaded.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [characterId, source]);

  useEffect(() => {
    highlightRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [passage]);

  const sentence = span.sentence || { start: span.start, end: span.end };
  const citation = passage?.citation;
  return (
    <aside ref={panelRef} className="evidence-drawer" role="dialog" aria-label="Evidence for the marked words" tabIndex={-1}>
      <header className="evidence-head">
        <div>
          <span className={`attr-tier-tag attr-${span.tier}`}>{TIER_LABEL[span.tier]}</span>
          <h3>{source ? source.label : "Evidence"}</h3>
          {source?.title && <p className="evidence-sub">{source.title}</p>}
        </div>
        <button type="button" className="close-button" onClick={onClose} aria-label="Close the evidence panel">×</button>
      </header>

      <blockquote className="evidence-reply">
        {text.slice(sentence.start, span.start)}
        <mark className={`attr attr-${span.tier}`}>{text.slice(span.start, span.end)}</mark>
        {text.slice(span.end, sentence.end)}
      </blockquote>
      <p className="evidence-tierline">
        {tierLine(span)} — {TIER_NOTE[span.tier]}
      </p>
      {source?.inPrompt && <p className="evidence-note evidence-inprompt">This passage was in front of the speaker this turn.</p>}

      {span.sources.length > 1 && (
        <ol className="evidence-sources">
          {span.sources.map((s, i) => (
            <li key={s.key}>
              <button type="button" className={i === active ? "active" : ""} aria-pressed={i === active} onClick={() => setActive(i)}>
                <span>{s.label}</span>
                {s.title && <small>{s.title}</small>}
                <small>{s.kind === "spec" ? "profile" : span.tier === "own" ? `${Math.round(s.score * (span.words || 0))} words` : s.score.toFixed(2)}</small>
              </button>
            </li>
          ))}
          {span.more ? <li className="evidence-more">+{span.more} more not listed</li> : null}
        </ol>
      )}

      {source?.kind === "spec" ? (
        <div className="evidence-passage">
          <p className="evidence-note">
            From the written profile: <code>{source.location || source.key.replace(/^spec:/, "")}</code>. {TIER_NOTE.profile} There is no source passage to open.
          </p>
        </div>
      ) : (
        <div className="evidence-passage">
          {citation && (
            <dl className="evidence-citation">
              {citation.date && (<><dt>Date</dt><dd>{citation.date}</dd></>)}
              {citation.page && (<><dt>Page</dt><dd>{citation.page}</dd></>)}
              {citation.sourceId && (<><dt>Source</dt><dd>{citation.sourceId}</dd></>)}
              {citation.register && (<><dt>Register</dt><dd>{citation.register}</dd></>)}
              {citation.locator && (
                <>
                  <dt>Where</dt>
                  <dd className="evidence-locator">
                    {citation.locator.file}
                    {citation.locator.from !== null && citation.locator.to !== null ? ` · characters ${citation.locator.from}–${citation.locator.to}` : ""}
                  </dd>
                </>
              )}
            </dl>
          )}
          {passage?.mode === "excerpt" && <p className="evidence-note">Only an excerpt is shown because this text is in copyright.</p>}
          {loading && <p className="evidence-note">Loading the passage…</p>}
          {error && <p className="evidence-note" role="alert">{error}</p>}
          {passage && (
            <div className="evidence-text">
              {passage.highlight ? (
                <>
                  {passage.text.slice(0, passage.highlight.start)}
                  <mark ref={highlightRef} className={`attr-match attr-${span.tier}`}>{passage.text.slice(passage.highlight.start, passage.highlight.end)}</mark>
                  {passage.text.slice(passage.highlight.end)}
                  {passage.truncated ? "…" : ""}
                </>
              ) : (
                passage.text
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
