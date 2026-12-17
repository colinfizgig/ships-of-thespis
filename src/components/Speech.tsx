// "Speak this reply": a local synthetic voice for a character's replies.
// Status is fetched once per character and cached; one player serves the whole
// app, so starting a reply stops whatever was playing. The voice is machine-made
// and every control that offers it says so ("Synthetic voice" + the server's
// notice). The static demo has no server: everything here renders nothing and
// fetches nothing there.
import { useCallback, useEffect, useId, useRef, useSyncExternalStore } from "react";
import { createSpeechPlayer, fetchSpeechStatus, finalMap, pickAutoplayReply, type AudioLike, type PlayerState, type SpeechPlayer, type SpeechStatus, type SpeechStatusAvailable } from "../lib/speech-player.js";
import type { ConversationMode, TranscriptMessage } from "../types";
import "../speech.css";

const AVAILABLE = import.meta.env.VITE_DEMO !== "1";
const LABEL = "Synthetic voice";
const TOGGLE_KEY = (figureId: string) => `thespis-speak-replies:${figureId}`;

// ---------------------------------------------------------------- status cache
const statuses = new Map<string, SpeechStatus | "loading">();
const statusJobs = new Map<string, Promise<SpeechStatus>>();
const warmed = new Set<string>();
const statusListeners = new Set<() => void>();
let statusVersion = 0;
const emitStatus = () => {
  statusVersion += 1;
  for (const listener of [...statusListeners]) listener();
};
const subscribeStatus = (listener: () => void) => {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
};

/** The character's voice status: fetched once and cached; `warm` also asks the server to load the model. */
function loadStatus(characterId: string, warm = false): Promise<SpeechStatus> {
  if (!AVAILABLE) return Promise.resolve({ available: false, reason: "demo" });
  const cached = statusJobs.get(characterId);
  if (cached && !warm) return cached;
  if (!statuses.has(characterId)) {
    statuses.set(characterId, "loading");
    emitStatus();
  }
  const job = fetchSpeechStatus(characterId, { fetch: (input, init) => window.fetch(input, init), warm }).then((status) => {
    // A warm call that cannot reach the server leaves a known voice in place.
    const known = statuses.get(characterId);
    if (!(warm && !status.available && status.reason === "network" && typeof known === "object" && known.available)) {
      statuses.set(characterId, status);
      emitStatus();
    }
    return status;
  });
  if (!cached) statusJobs.set(characterId, job);
  return job;
}

function warmOnce(characterId: string) {
  if (warmed.has(characterId)) return;
  warmed.add(characterId);
  void loadStatus(characterId, true);
}

function voiceOf(characterId: string): SpeechStatusAvailable | null {
  const status = statuses.get(characterId);
  return status && status !== "loading" && status.available ? status : null;
}

function useVoice(characterId: string, enabled = true): SpeechStatusAvailable | null {
  useSyncExternalStore(subscribeStatus, () => statusVersion);
  useEffect(() => {
    if (enabled && AVAILABLE) void loadStatus(characterId);
  }, [characterId, enabled]);
  return AVAILABLE ? voiceOf(characterId) : null;
}

// ---------------------------------------------------------------- the player
let player: SpeechPlayer | null = null;
function getPlayer(): SpeechPlayer {
  if (!player) {
    player = createSpeechPlayer({
      fetch: (input, init) => window.fetch(input, init),
      createAudio: () => {
        const audio = new Audio();
        audio.preload = "auto";
        return audio as unknown as AudioLike;
      },
      createObjectURL: (blob) => URL.createObjectURL(blob),
      revokeObjectURL: (url) => URL.revokeObjectURL(url),
    });
  }
  return player;
}
const IDLE_STATE: PlayerState = { key: null, characterId: null, phase: "idle", note: null, noteKey: null };
const subscribePlayer = (listener: () => void) => (AVAILABLE ? getPlayer().subscribe(listener) : () => undefined);
const playerSnapshot = () => (player ? player.getState() : IDLE_STATE);

function usePlayerState(): PlayerState {
  return useSyncExternalStore(subscribePlayer, playerSnapshot);
}

// ---------------------------------------------------------------- "speak replies" switch
const toggleListeners = new Set<() => void>();
const subscribeToggle = (listener: () => void) => {
  toggleListeners.add(listener);
  return () => {
    toggleListeners.delete(listener);
  };
};
function readToggle(figureId: string): boolean {
  try {
    return window.localStorage.getItem(TOGGLE_KEY(figureId)) === "on";
  } catch {
    return false;
  }
}
function writeToggle(figureId: string, on: boolean) {
  try {
    window.localStorage.setItem(TOGGLE_KEY(figureId), on ? "on" : "off");
  } catch {
    // ignore
  }
  for (const listener of [...toggleListeners]) listener();
}
function useSpeakReplies(figureId: string): boolean {
  return useSyncExternalStore(subscribeToggle, () => AVAILABLE && readToggle(figureId));
}

// ---------------------------------------------------------------- per-reply control
interface SpeakButtonProps {
  characterId: string;
  messageId: string;
  text: string;
  final: boolean;
}

/** The small "Speak" control under a final reply of a voiced character. */
export function SpeakButton({ characterId, messageId, text, final }: SpeakButtonProps) {
  const voice = useVoice(characterId, final);
  const state = usePlayerState();
  const noticeId = useId();
  if (!AVAILABLE || !final || !voice || !text.trim()) return null;
  const mine = state.key === messageId;
  const phase = mine ? state.phase : "idle";
  const note = !mine && state.noteKey === messageId ? state.note : null;
  const onClick = () => {
    const p = getPlayer();
    if (phase !== "idle") {
      p.stop();
      return;
    }
    warmOnce(characterId);
    void p.speak({ key: messageId, characterId, text, maxChars: voice.maxChars });
  };
  const label = phase === "preparing" ? "Preparing…" : phase === "playing" ? "Stop" : "Speak";
  const ariaLabel =
    phase === "preparing"
      ? "Preparing the synthetic voice; press to cancel"
      : phase === "playing"
        ? "Stop the synthetic voice"
        : "Speak this reply in a synthetic voice";
  return (
    <div className="speech-row" title={voice.notice}>
      <button
        type="button"
        className={`speech-button speech-${phase}`}
        onClick={onClick}
        aria-label={ariaLabel}
        aria-describedby={noticeId}
        aria-busy={phase === "preparing" || undefined}
      >
        <span className="speech-glyph" aria-hidden="true" />
        {label}
      </button>
      <span className="speech-label">{LABEL}</span>
      <span id={noticeId} className="speech-sr">{voice.notice}</span>
      {note && (
        <span className="speech-note" role="status">
          {note}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- encounter switch
/**
 * "Speak replies" for the composer line: off by default, remembered per
 * character. Shown only when someone in the encounter has a voice.
 */
export function SpeakRepliesToggle({ figureId, messages }: { figureId: string; messages: TranscriptMessage[] }) {
  useSyncExternalStore(subscribeStatus, () => statusVersion);
  const on = useSpeakReplies(figureId);
  // The figure and everyone who has spoken in this encounter.
  const characterIds = [...new Set([figureId, ...messages.filter((m) => m.role === "assistant" && m.speaker).map((m) => m.speaker as string)])];
  const idsKey = characterIds.join("|");
  useEffect(() => {
    if (AVAILABLE) idsKey.split("|").filter(Boolean).forEach((id) => void loadStatus(id));
  }, [idsKey]);
  const voiced = AVAILABLE ? characterIds.map((id) => voiceOf(id)).filter((v): v is SpeechStatusAvailable => Boolean(v)) : [];
  const toggle = useCallback(() => {
    const next = !readToggle(figureId);
    writeToggle(figureId, next);
    if (next) {
      // Start loading the model now, so the first reply is not a minute late.
      idsKey.split("|").filter(Boolean).forEach((id) => {
        if (voiceOf(id)) void loadStatus(id, true);
      });
    } else if (player) {
      player.stop();
    }
  }, [figureId, idsKey]);
  if (!voiced.length) return null;
  const notice = voiced[0].notice;
  return (
    <>
      {" · "}
      <span className="speech-toggle-wrap" title={notice}>
        <button type="button" className={`notes-inline speech-toggle${on ? " on" : ""}`} onClick={toggle} aria-pressed={on} aria-label="Speak replies automatically in a synthetic voice">
          {on ? "speak replies: on" : "speak replies: off"}
        </button>{" "}
        <span className="speech-toggle-label">({LABEL.toLowerCase()})</span>
      </span>
    </>
  );
}

// ---------------------------------------------------------------- autoplay
/**
 * Speaks each NEW final reply while "Speak replies" is on, replacing whatever
 * was playing; stops playback when the encounter closes. A reply counts as new
 * when it was seen streaming, or arrived finished in an update that kept the
 * rest of the transcript (not a whole transcript loaded at once, as a resumed
 * session is). Renders nothing.
 */
export function SpeechAutoplay({ figureId, messages, mode }: { figureId: string; messages: TranscriptMessage[]; mode: ConversationMode | null }) {
  const on = useSpeakReplies(figureId);
  const seen = useRef<Map<string, boolean> | null>(null);
  const token = useRef(0);

  useEffect(
    () => () => {
      token.current += 1;
      if (player) player.stop();
    },
    [],
  );

  useEffect(() => {
    const before = seen.current;
    seen.current = finalMap(messages);
    // The realtime voice mode speaks for itself; first sight is history, not news.
    if (!on || !AVAILABLE || mode === "voice") return;
    const target = pickAutoplayReply(before, messages);
    if (!target) return;
    const mine = ++token.current;
    const characterId = target.speaker || figureId;
    void loadStatus(characterId).then((status) => {
      if (mine !== token.current || !status.available || !readToggle(figureId)) return;
      void getPlayer().speak({ key: target.id, characterId, text: target.text, maxChars: status.maxChars });
    });
  }, [messages, on, mode, figureId]);

  return null;
}
