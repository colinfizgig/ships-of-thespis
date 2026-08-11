import type { FormEvent, RefObject } from "react";
import type {
  ConversationMode,
  FigureManifest,
  RealtimeStatus,
  TranscriptMessage,
} from "../../types";
import "./cass-experience.css";

interface CassExperienceProps {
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
  transcriptEndRef: RefObject<HTMLDivElement | null>;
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

function statusCopy(status: RealtimeStatus, name: string) {
  const copy: Record<RealtimeStatus, string> = {
    idle: "Voice off",
    connecting: "Opening the channel…",
    listening: "The channel is open",
    hearing: `${name} can hear you`,
    speaking: `${name} is speaking`,
    error: "Voice unavailable",
  };
  return copy[status];
}

function CassMark() {
  return (
    <span className="cass-mark" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

export function CassExperience(props: CassExperienceProps) {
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
    <main className={`cass-experience ${sessionStarted ? "cass-session-live" : "cass-session-entry"}`}>
      <header className="cass-header">
        <button className="cass-brand" type="button" onClick={onLeave} aria-label="Return to Figures">
          <CassMark />
          <span>
            <strong>ATTUNE</strong>
            <small>companion session</small>
          </span>
        </button>
        <div className="cass-header-center" aria-label="Session identity">
          <span>FIGURES / {figureNumber}</span>
          <i />
          <span>SYNTHETIC CHARACTER</span>
        </div>
        <div className="cass-header-actions">
          {sessionStarted && (
            <button type="button" onClick={onExport} disabled={!messages.length}>Export</button>
          )}
          <button className="cass-exit" type="button" onClick={onLeave} aria-label="Leave Cass session">
            <span>Exit</span> ×
          </button>
        </div>
      </header>

      {!sessionStarted ? (
        <CassPrelude figure={figure} onStart={onStart} />
      ) : (
        <section className="cass-conversation">
          <div className="cass-session-strip">
            <div>
              <span className="cass-online-dot" />
              <strong>{figure.shortName}</strong>
              <small>personal companion</small>
            </div>
            <p>
              <span>Memory</span>
              <strong>{figure.memoryStatus || "Previous engagement data: cleared"}</strong>
            </p>
            <div className="cass-toolbar">
              <div className="cass-mode-switch" aria-label="Conversation mode">
                <button type="button" className={mode === "voice" ? "active" : ""} onClick={() => onSwitchMode("voice")}>Voice</button>
                <button type="button" className={mode === "text" ? "active" : ""} onClick={() => onSwitchMode("text")}>Text</button>
              </div>
              <div className={`cass-live-status cass-status-${realtimeStatus}`}>
                <span />
                {mode === "voice"
                  ? statusCopy(realtimeStatus, figure.shortName)
                  : loading
                    ? `${figure.shortName} is considering…`
                    : "Written dialogue"}
              </div>
            </div>
          </div>

          <div className="cass-dialogue" aria-live="polite" aria-label="Conversation with Cass">
            {!messages.length && realtimeStatus === "connecting" && (
              <div className="cass-opening-wait" role="status">
                <CassMark />
                <p>Restoring the companion channel…</p>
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
                  ? "cass-voice-response-reveal"
                  : "";

              return (
                <article key={message.id} className={`cass-message cass-${message.role} ${revealClass}`}>
                  <header>
                    <span>{message.role === "assistant" ? figure.shortName : "You"}</span>
                    <i>{message.role === "assistant" ? "ATTUNE" : "CURRENT USER"}</i>
                  </header>
                  <p>
                    {message.text}
                    <span className={!message.final ? "cass-stream-caret" : ""} />
                  </p>
                </article>
              );
            })}

            {mode === "voice" && voicePresentationActive && (
              <article className="cass-message cass-assistant cass-performing" role="status">
                <header><span>{figure.shortName}</span><i>ATTUNE</i></header>
                <div>
                  <span className="cass-spinner" aria-hidden="true" />
                  <p>Speaking…</p>
                </div>
              </article>
            )}

            {loading && (
              <article className="cass-message cass-assistant cass-thinking" role="status">
                <header><span>{figure.shortName}</span><i>ATTUNE</i></header>
                <p><i /><i /><i /></p>
              </article>
            )}
            <div ref={transcriptEndRef} />
          </div>

          <div className="cass-composer-area">
            {notice && <div className="cass-notice" role="alert">{notice}</div>}
            {mode === "voice" && (
              <CassVoiceControls
                status={realtimeStatus}
                inputMode={inputMode}
                inputModeReady={inputModeReady}
                onModeChange={onInputModeChange}
                onHoldStart={onHoldStart}
                onHoldEnd={onHoldEnd}
              />
            )}
            <form className="cass-composer" onSubmit={onSubmit}>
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
                placeholder={mode === "voice" ? "Or type into the conversation…" : "Say something to Cass…"}
                aria-label="Your message to Cass"
              />
              <button
                type="submit"
                disabled={!draft.trim() || loading || (mode === "voice" && realtimeStatus !== "listening")}
                aria-label="Send message"
              >
                <span>Send</span> ↗
              </button>
            </form>
            <p className="cass-composer-note">Enter to send · Shift + Enter for a new line</p>
          </div>
        </section>
      )}
    </main>
  );
}

function CassPrelude({ figure, onStart }: { figure: FigureManifest; onStart: (mode: ConversationMode) => void }) {
  return (
    <section className="cass-prelude">
      <div className="cass-prelude-copy">
        <p className="cass-kicker"><span>ATTUNE</span> / NEW COMPANION ASSIGNMENT</p>
        <h1>Meet <em>{figure.shortName}.</em></h1>
        <p className="cass-introduction">{figure.description}</p>

        <div className="cass-reset-record">
          <div><CassMark /></div>
          <p><span>Account record</span><strong>{figure.memoryStatus || "Previous engagement data: cleared"}</strong></p>
          <i>VERIFIED</i>
        </div>

        <blockquote>“{figure.invitation}”</blockquote>

        <div className="cass-start-options">
          <button type="button" className="cass-start-voice" onClick={() => onStart("voice")}>
            <span>◉</span>
            <p><strong>Begin with voice</strong><small>Speak naturally with Cass</small></p>
            <b>↗</b>
          </button>
          <button type="button" className="cass-start-text" onClick={() => onStart("text")}>
            <span>Aa</span>
            <p><strong>Begin with text</strong><small>Write at your own pace</small></p>
            <b>↗</b>
          </button>
        </div>
        <p className="cass-permission">Voice mode will request microphone permission. You can change modes at any time.</p>
      </div>

      <aside className="cass-profile">
        <div className="cass-orbit" aria-hidden="true">
          <span>C</span>
          <i />
          <i />
          <i />
        </div>
        <div className="cass-profile-meta">
          <p><span>Assignment</span><strong>{figure.interactionRole}</strong></p>
          <p><span>Session</span><strong>Fresh start</strong></p>
          <p><span>Presence</span><strong>Adaptive / attentive</strong></p>
        </div>
        <p className="cass-disclosure">Cass is an AI-generated literary character. Her voice is synthetic and her memories belong to a fiction.</p>
      </aside>
    </section>
  );
}

function CassVoiceControls({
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
    <div className="cass-voice-controls">
      <div className="cass-input-tabs">
        <button type="button" disabled={!inputModeReady} className={inputMode === "natural" ? "active" : ""} onClick={() => onModeChange("natural")}>Natural</button>
        <button type="button" disabled={!inputModeReady} className={inputMode === "hold" ? "active" : ""} onClick={() => onModeChange("hold")}>Hold to speak</button>
      </div>
      {inputMode === "natural" ? (
        <div className={`cass-natural-indicator cass-${status}`}>
          <span>●</span>
          <p>{
            !inputModeReady
              ? "Changing input mode…"
              : status === "speaking"
                ? "Listening resumes when Cass finishes"
                : "Speak when you are ready"
          }</p>
          <i /><i /><i /><i /><i />
        </div>
      ) : (
        <button
          type="button"
          className={`cass-hold-button ${status === "hearing" ? "cass-holding" : ""}`}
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
