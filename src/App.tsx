import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { figureFallbacks } from "./data/figures";
import { CassExperience } from "./experiences/cass/CassExperience";
import { useRealtime } from "./hooks/useRealtime";
import type {
  ConversationMode,
  FigureManifest,
  RealtimeStatus,
  TranscriptMessage,
} from "./types";

function statusCopy(status: RealtimeStatus, name: string) {
  const copy: Record<RealtimeStatus, string> = {
    idle: "Voice off",
    connecting: "Opening the channel…",
    listening: `${name} is listening`,
    hearing: `${name} can hear you`,
    speaking: `${name} is speaking`,
    error: "Voice unavailable",
  };
  return copy[status];
}

function App() {
  const [figures, setFigures] = useState<FigureManifest[]>(figureFallbacks);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sessionStarted, setSessionStarted] = useState(false);
  const [mode, setMode] = useState<ConversationMode | null>(null);
  const [messages, setMessages] = useState<TranscriptMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    fetch("/api/figures")
      .then(async (response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then((data: { figures?: FigureManifest[] }) => {
        if (data.figures?.length) {
          const liveIds = new Set(data.figures.map((figure) => figure.id));
          setFigures([
            ...data.figures,
            ...figureFallbacks.filter((figure) => !liveIds.has(figure.id)),
          ]);
        }
      })
      .catch(() => undefined);
  }, []);

  const selectedFigure = useMemo(
    () => figures.find((figure) => figure.id === selectedId) || null,
    [figures, selectedId],
  );

  const handleRealtimeMessage = useCallback(
    (update: { id: string; role: "user" | "assistant"; text: string; final: boolean; append?: boolean; previousId?: string | null }) => {
      setMessages((current) => {
        const index = current.findIndex((message) => message.id === update.id);
        if (index === -1) {
          const { previousId, append: _append, ...message } = update;
          if (!previousId) return [...current, message];
          const previousIndex = current.findIndex((entry) => entry.id === previousId);
          if (previousIndex === -1) return [...current, message];
          const next = [...current];
          next.splice(previousIndex + 1, 0, message);
          return next;
        }
        const next = [...current];
        const existing = next[index];
        next[index] = {
          ...existing,
          text: update.append ? `${existing.text}${update.text}` : update.text,
          final: update.final,
        };
        return next;
      });
    },
    [],
  );

  const realtime = useRealtime({
    onMessage: handleRealtimeMessage,
    onError: setNotice,
  });

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading, realtime.voicePresentationActive, realtime.revealedVoiceMessageId]);

  const requestTextReply = useCallback(
    async (history: TranscriptMessage[]) => {
      if (!selectedFigure) return;
      setLoading(true);
      setNotice(null);
      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            figureId: selectedFigure.id,
            messages: history.filter((message) => message.final).map(({ role, text }) => ({ role, text })),
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "The figure could not answer just now.");
        setMessages((current) => [
          ...current,
          { id: crypto.randomUUID(), role: "assistant", text: data.message.text, final: true },
        ]);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "The figure could not answer just now.");
      } finally {
        setLoading(false);
      }
    },
    [selectedFigure],
  );

  const chooseFigure = (figure: FigureManifest) => {
    if (figure.availability !== "available") return;
    setSelectedId(figure.id);
    setSessionStarted(false);
    setMode(null);
    setMessages([]);
    setNotice(null);
  };

  const startConversation = async (nextMode: ConversationMode) => {
    if (!selectedFigure) return;
    setSessionStarted(true);
    setMode(nextMode);
    setNotice(null);
    if (nextMode === "voice") {
      await realtime.connect(selectedFigure.id, selectedFigure.shortName, messages).catch(() => undefined);
    } else if (!messages.length) {
      await requestTextReply([]);
    }
  };

  const switchMode = async (nextMode: ConversationMode) => {
    if (!selectedFigure || nextMode === mode) return;
    setNotice(null);
    if (nextMode === "text") {
      realtime.disconnect();
      setMode("text");
      return;
    }
    setMode("voice");
    await realtime.connect(selectedFigure.id, selectedFigure.shortName, messages).catch(() => undefined);
  };

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || loading || !mode) return;

    if (mode === "voice") {
      if (realtime.sendText(text)) setDraft("");
      return;
    }

    setDraft("");
    const userMessage: TranscriptMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text,
      final: true,
    };
    const history = [...messages, userMessage];
    setMessages(history);
    await requestTextReply(history);
  };

  const leaveConversation = () => {
    realtime.disconnect();
    setSelectedId(null);
    setSessionStarted(false);
    setMode(null);
    setMessages([]);
    setNotice(null);
  };

  const exportTranscript = () => {
    if (!selectedFigure || !messages.length) return;
    const lines = [
      `FIGURES — ${selectedFigure.displayName}`,
      selectedFigure.source,
      new Date().toLocaleString(),
      "",
      ...messages.filter((message) => message.final).flatMap((message) => [
        `${message.role === "assistant" ? selectedFigure.shortName : "Visitor"}`,
        message.text,
        "",
      ]),
      "This transcript was generated during an AI literary performance.",
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `figures-${selectedFigure.id}-${new Date().toISOString().slice(0, 10)}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (selectedFigure) {
    const encounterProps = {
      figure: selectedFigure,
      figureNumber: String(figures.findIndex((figure) => figure.id === selectedFigure.id) + 1).padStart(2, "0"),
      sessionStarted,
      mode,
      messages,
      draft,
      loading,
      notice,
      realtimeStatus: realtime.status,
      inputMode: realtime.inputMode,
      inputModeReady: realtime.inputModeReady,
      voicePresentationActive: realtime.voicePresentationActive,
      voicePresentationMessageId: realtime.voicePresentationMessageId,
      revealedVoiceMessageId: realtime.revealedVoiceMessageId,
      transcriptEndRef,
      onDraftChange: setDraft,
      onStart: startConversation,
      onSwitchMode: switchMode,
      onSubmit: sendMessage,
      onLeave: leaveConversation,
      onExport: exportTranscript,
      onInputModeChange: realtime.setInputMode,
      onHoldStart: realtime.beginHold,
      onHoldEnd: realtime.endHold,
    };

    return selectedFigure.experienceType === "narrative"
      ? <CassExperience {...encounterProps} />
      : <Encounter {...encounterProps} />;
  }

  return <Library figures={figures} onChoose={chooseFigure} />;
}

function Brand() {
  return (
    <a className="brand" href="#top" aria-label="Figures home">
      <span className="brand-mark" aria-hidden="true">
        <i />
        <i />
      </span>
      <span>
        <strong>FIGURES</strong>
        <small>conversations beyond the page</small>
      </span>
    </a>
  );
}

function Library({
  figures,
  onChoose,
}: {
  figures: FigureManifest[];
  onChoose: (figure: FigureManifest) => void;
}) {
  return (
    <main className="library" id="top">
      <header className="site-header">
        <Brand />
        <span className="edition">Research prototype · 01</span>
      </header>

      <section className="hero">
        <p className="eyebrow"><span>Interrogable figures</span> · literature, history, theory</p>
        <h1>Conversation as<br />a form of <em>reading.</em></h1>
        <p className="hero-copy">
          Meet a voice held inside the text. Listen as testimony becomes performance.
        </p>
        <div className="hero-rule">
          <span>Choose an encounter</span>
          <span aria-hidden="true">↓</span>
        </div>
      </section>

      <section className="figure-grid" aria-label="Available and forthcoming figures">
        {figures.map((figure, index) => (
          <button
            key={figure.id}
            className={`figure-card accent-${figure.accent} ${figure.availability}`}
            disabled={figure.availability !== "available"}
            onClick={() => onChoose(figure)}
          >
            <span className="card-index">{String(index + 1).padStart(2, "0")}</span>
            <span className="card-status">
              {figure.availability === "available" ? "Enter encounter" : "In development"}
            </span>
            <span className="card-spacer" />
            <span className="card-kind">{figure.kind} figure</span>
            <strong>{figure.displayName}</strong>
            <span className="card-source">{figure.source} · {figure.sourceYear}</span>
            <span className="card-description">{figure.description}</span>
            <span className="card-footer">
              <span>{figure.duration}</span>
              <span className="card-arrow" aria-hidden="true">↗</span>
            </span>
          </button>
        ))}
      </section>

      <footer className="library-footer">
        <p>Each encounter is generated live from a constrained literary score.</p>
        <p>AI voices are synthetic. Transcripts remain in your browser unless you export them.</p>
      </footer>
    </main>
  );
}

interface EncounterProps {
  figure: FigureManifest;
  figureNumber: string;
  sessionStarted: boolean;
  mode: ConversationMode | null;
  messages: TranscriptMessage[];
  draft: string;
  loading: boolean;
  notice: string | null;
  realtimeStatus: RealtimeStatus;
  inputMode: "natural" | "hold";
  inputModeReady: boolean;
  voicePresentationActive: boolean;
  voicePresentationMessageId: string | null;
  revealedVoiceMessageId: string | null;
  transcriptEndRef: React.RefObject<HTMLDivElement | null>;
  onDraftChange: (value: string) => void;
  onStart: (mode: ConversationMode) => void;
  onSwitchMode: (mode: ConversationMode) => void;
  onSubmit: (event: FormEvent) => void;
  onLeave: () => void;
  onExport: () => void;
  onInputModeChange: (mode: "natural" | "hold") => void;
  onHoldStart: () => void;
  onHoldEnd: () => void;
}

function Encounter(props: EncounterProps) {
  const {
    figure,
    figureNumber,
    sessionStarted,
    mode,
    messages,
    draft,
    loading,
    notice,
    realtimeStatus,
    inputMode,
    inputModeReady,
    voicePresentationActive,
    voicePresentationMessageId,
    revealedVoiceMessageId,
    transcriptEndRef,
    onDraftChange,
    onStart,
    onSwitchMode,
    onSubmit,
    onLeave,
    onExport,
    onInputModeChange,
    onHoldStart,
    onHoldEnd,
  } = props;

  return (
    <main className="encounter-shell">
      <header className="encounter-header">
        <Brand />
        <div className="header-actions">
          {sessionStarted && (
            <button className="text-button" onClick={onExport} disabled={!messages.length}>Export transcript</button>
          )}
          <button className="close-button" onClick={onLeave} aria-label="Leave encounter">×</button>
        </div>
      </header>

      <aside className={`figure-panel accent-${figure.accent}`}>
        <div className="panel-number">{figureNumber}</div>
        <div className="figure-sigil" aria-hidden="true">
          <span>{figure.symbol || figure.displayName.charAt(0)}</span>
          <i />
        </div>
        <p className="panel-kind">{figure.kind} figure</p>
        <h1>{figure.displayName}</h1>
        <p className="panel-source">{figure.source}<br />{figure.sourceYear}</p>
        <div className="panel-context">
          <span>Your role</span>
          <p>{figure.interactionRole}</p>
          <span>Setting</span>
          <p>{figure.setting}</p>
        </div>
        <blockquote>“{figure.invitation}”</blockquote>
        <p className="ai-disclosure">This is an AI-generated literary performance. The voice is synthetic.</p>
      </aside>

      <section className="conversation-panel">
        {!sessionStarted ? (
          <Prelude figure={figure} onStart={onStart} />
        ) : (
          <>
            <div className="conversation-toolbar">
              <div className="mode-switch" aria-label="Conversation mode">
                <button className={mode === "voice" ? "active" : ""} onClick={() => onSwitchMode("voice")}>Speak</button>
                <button className={mode === "text" ? "active" : ""} onClick={() => onSwitchMode("text")}>Write</button>
              </div>
              <div className={`live-status status-${realtimeStatus}`}>
                <span /> {mode === "voice" ? statusCopy(realtimeStatus, figure.shortName) : loading ? `${figure.shortName} is considering…` : "Written dialogue"}
              </div>
            </div>

            <div className="transcript" aria-live="polite" aria-label="Conversation transcript">
              {!messages.length && realtimeStatus === "connecting" && (
                <div className="opening-wait">
                  <span className="voice-ripple" />
                  <p>The encounter is opening.</p>
                </div>
              )}
              {messages.map((message) => {
                const isHiddenVoiceResponse =
                  mode === "voice" &&
                  voicePresentationActive &&
                  message.role === "assistant" &&
                  message.id === voicePresentationMessageId;
                if (isHiddenVoiceResponse) return null;

                const revealClass =
                  mode === "voice" && message.id === revealedVoiceMessageId
                    ? "voice-response-reveal"
                    : "";
                return (
                  <article key={message.id} className={`message ${message.role} ${revealClass}`}>
                    <header>{message.role === "assistant" ? figure.shortName : "You"}</header>
                    <p>{message.text}<span className={!message.final ? "stream-caret" : ""} /></p>
                  </article>
                );
              })}
              {mode === "voice" && voicePresentationActive && (
                <article className="message assistant voice-performing" role="status">
                  <header>{figure.shortName}</header>
                  <div className="voice-performing-body">
                    <span className="voice-spinner" aria-hidden="true" />
                    <span>Speaking…</span>
                  </div>
                </article>
              )}
              {loading && (
                <article className="message assistant thinking">
                  <header>{figure.shortName}</header>
                  <p><i /><i /><i /></p>
                </article>
              )}
              <div ref={transcriptEndRef} />
            </div>

            <div className="composer-wrap">
              {notice && <div className="notice" role="alert">{notice}</div>}
              {mode === "voice" && (
                <VoiceControls
                  status={realtimeStatus}
                  inputMode={inputMode}
                  inputModeReady={inputModeReady}
                  onModeChange={onInputModeChange}
                  onHoldStart={onHoldStart}
                  onHoldEnd={onHoldEnd}
                />
              )}
              <form className="composer" onSubmit={onSubmit}>
                <textarea
                  value={draft}
                  onChange={(event) => onDraftChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  rows={1}
                  maxLength={4000}
                  placeholder={mode === "voice" ? "Or type into the conversation…" : `Ask ${figure.shortName}…`}
                  aria-label="Your message"
                />
                <button
                  type="submit"
                  disabled={
                    !draft.trim() ||
                    loading ||
                    (mode === "voice" && realtimeStatus !== "listening")
                  }
                  aria-label="Send message"
                >↑</button>
              </form>
              <p className="composer-note">Enter to send · Shift + Enter for a new line</p>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

function Prelude({ figure, onStart }: { figure: FigureManifest; onStart: (mode: ConversationMode) => void }) {
  return (
    <div className="prelude">
      <p className="eyebrow">Before you enter</p>
      <h2>The listener's seat<br />is waiting.</h2>
      <p className="prelude-copy">
        {figure.description} There is no winning path and no correct sequence of questions. The shape of the account depends on how you listen.
      </p>
      <div className="prelude-details">
        <div><span>01</span><p>{figure.shortName} speaks first.</p></div>
        <div><span>02</span><p>You may interrupt, press, sympathize, or remain silent.</p></div>
        <div><span>03</span><p>Later disclosures must be earned.</p></div>
      </div>
      <div className="start-options">
        <button className="primary-start" onClick={() => onStart("voice")}>
          <span className="start-icon">◉</span>
          <span><strong>Begin with voice</strong><small>Natural speech and interruption</small></span>
          <b>↗</b>
        </button>
        <button className="secondary-start" onClick={() => onStart("text")}>
          <span className="start-icon">Aa</span>
          <span><strong>Begin with text</strong><small>Type and read at your own pace</small></span>
          <b>↗</b>
        </button>
      </div>
      <p className="permission-note">Voice mode will ask for microphone permission. You can switch modes at any time.</p>
    </div>
  );
}

function VoiceControls({
  status,
  inputMode,
  inputModeReady,
  onModeChange,
  onHoldStart,
  onHoldEnd,
}: {
  status: RealtimeStatus;
  inputMode: "natural" | "hold";
  inputModeReady: boolean;
  onModeChange: (mode: "natural" | "hold") => void;
  onHoldStart: () => void;
  onHoldEnd: () => void;
}) {
  return (
    <div className="voice-controls">
      <div className="voice-mode-tabs">
        <button disabled={!inputModeReady} className={inputMode === "natural" ? "active" : ""} onClick={() => onModeChange("natural")}>Natural</button>
        <button disabled={!inputModeReady} className={inputMode === "hold" ? "active" : ""} onClick={() => onModeChange("hold")}>Hold to speak</button>
      </div>
      {inputMode === "natural" ? (
        <div className={`natural-indicator ${status}`}>
          <span className="mic-dot">●</span>
          <p>{
            !inputModeReady
              ? "Changing input mode…"
              : status === "speaking"
                ? "Listening resumes when the reply ends"
                : "Speak when you are ready"
          }</p>
          <i /><i /><i /><i /><i />
        </div>
      ) : (
        <button
          className={`hold-button ${status === "hearing" ? "holding" : ""}`}
          disabled={!inputModeReady || status === "connecting" || status === "error"}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            onHoldStart();
          }}
          onPointerUp={onHoldEnd}
          onPointerCancel={onHoldEnd}
        >
          <span>●</span> {status === "hearing" ? "Release to send" : "Hold while speaking"}
        </button>
      )}
    </div>
  );
}

export default App;
