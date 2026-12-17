// The synthetic-voice client and player. Plain JS with injected browser pieces
// (fetch, an audio element, object URLs) so `node --test` can drive it with
// stubs; src/components/Speech.tsx wires it to the real window.
//
// Server interface (server side owns it):
//   GET  /api/characters/:id/speech[?warm=1] -> 200 {available:false, reason}
//        or {available:true, engine, label, notice, state, maxChars}; anything
//        else (404 on an older server) means no voice.
//   POST /api/characters/:id/speech {text}   -> 200 audio/wav, 204 = nothing
//        speakable in this chunk, 4xx/5xx {error}.
//
// One player per app: starting a reply stops whatever was playing.

import { chunkReply, DEFAULT_MAX_CHARS } from "./speech-chunks.js";

export const VOICE_UNAVAILABLE = "Voice unavailable";

/**
 * @param {string} characterId
 * @param {{ fetch: typeof fetch, warm?: boolean, signal?: AbortSignal }} options
 * @returns {Promise<import("./speech-player").SpeechStatus>}
 */
export async function fetchSpeechStatus(characterId, { fetch: doFetch, warm = false, signal } = /** @type {any} */ ({})) {
  try {
    const response = await doFetch(`/api/characters/${encodeURIComponent(characterId)}/speech${warm ? "?warm=1" : ""}`, signal ? { signal } : undefined);
    if (response.status !== 200) return { available: false, reason: `http-${response.status}` };
    const data = await response.json().catch(() => null);
    if (!data || data.available !== true) {
      return { available: false, reason: typeof data?.reason === "string" ? data.reason : "unavailable", ...(typeof data?.detail === "string" ? { detail: data.detail } : {}) };
    }
    const maxChars = typeof data.maxChars === "number" && data.maxChars >= 20 ? Math.floor(data.maxChars) : DEFAULT_MAX_CHARS;
    return {
      available: true,
      engine: String(data.engine || ""),
      // The voice is machine-made and always marked as such, whatever the server says.
      label: "Synthetic voice",
      notice: typeof data.notice === "string" && data.notice.trim() ? data.notice.trim() : "This voice is machine-generated; it is not a recording of the speaker.",
      state: ["stopped", "starting", "ready", "failed"].includes(data.state) ? data.state : "stopped",
      maxChars,
    };
  } catch {
    return { available: false, reason: "network" };
  }
}

/**
 * Which reply, if any, "Speak replies" should speak after a transcript update.
 * `before` maps message id -> final as of the previous update (null on first
 * sight, which is history, not news). A reply is new when it was seen
 * streaming and is now final, or arrived already final in an update that kept
 * the rest of the transcript; a transcript replaced wholesale (a resumed
 * session) speaks nothing. Of several new replies, the last one wins.
 * @template {{ id: string, role: string, text: string, final: boolean }} M
 * @param {Map<string, boolean> | null} before
 * @param {M[]} messages
 * @returns {M | null}
 */
export function pickAutoplayReply(before, messages) {
  if (!before) return null;
  const kept = messages.some((message) => before.has(message.id));
  const fresh = messages.filter((message) => message.role === "assistant" && message.final && message.text.trim() && before.get(message.id) !== true);
  const arrived = fresh.filter((message) => !before.has(message.id));
  const wholesale = before.size > 0 ? !kept : arrived.length > 1;
  const pick = fresh.filter((message) => before.has(message.id) || !wholesale);
  return pick.length ? pick[pick.length - 1] : null;
}

/** @param {{ id: string, final: boolean }[]} messages */
export function finalMap(messages) {
  return new Map(messages.map((message) => [message.id, message.final]));
}

const IDLE = Object.freeze({ key: null, characterId: null, phase: "idle", note: null, noteKey: null });

/**
 * @param {{
 *   fetch: typeof fetch,
 *   createAudio: () => import("./speech-player").AudioLike,
 *   createObjectURL: (blob: Blob) => string,
 *   revokeObjectURL: (url: string) => void,
 * }} env
 */
export function createSpeechPlayer(env) {
  /** @type {import("./speech-player").PlayerState} */
  let state = IDLE;
  const listeners = new Set();
  /** @type {import("./speech-player").AudioLike | null} */
  let audio = null;
  /** @type {AbortController | null} */
  let controller = null;
  let run = 0;
  /** @type {Set<string>} */
  const liveUrls = new Set();
  /** @type {(() => void) | null} */
  let endPlayback = null;

  const set = (next) => {
    state = Object.freeze({ ...state, ...next });
    for (const listener of [...listeners]) {
      try {
        listener(state);
      } catch {
        // a listener's failure is not the player's
      }
    }
  };

  const revoke = (url) => {
    if (!liveUrls.delete(url)) return;
    try {
      env.revokeObjectURL(url);
    } catch {
      // ignore
    }
  };

  const halt = () => {
    run += 1;
    if (controller) controller.abort();
    controller = null;
    if (endPlayback) endPlayback();
    endPlayback = null;
    if (audio) {
      try {
        audio.pause();
        // Drop the source without assigning "" (which some browsers try to load).
        audio.removeAttribute?.("src");
        audio.load?.();
      } catch {
        // ignore
      }
    }
    for (const url of [...liveUrls]) revoke(url);
  };

  /** @returns {Promise<string | null>} a blob URL, or null for a 204 chunk */
  const fetchChunk = async (characterId, text, signal) => {
    const response = await env.fetch(`/api/characters/${encodeURIComponent(characterId)}/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal,
    });
    if (response.status === 204) return null;
    if (response.status !== 200) {
      const data = await response.json().catch(() => null);
      const error = new Error(typeof data?.error === "string" ? data.error : `speech ${response.status}`);
      /** @type {any} */ (error).status = response.status;
      throw error;
    }
    const blob = await response.blob();
    if (signal.aborted) throw new DOMException("aborted", "AbortError");
    const url = env.createObjectURL(blob);
    liveUrls.add(url);
    return url;
  };

  const play = (url, signal) =>
    new Promise((resolve, reject) => {
      if (!audio) audio = env.createAudio();
      const el = audio;
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        el.onended = null;
        el.onerror = null;
        endPlayback = null;
        if (error) reject(error);
        else resolve(undefined);
      };
      if (signal.aborted) return finish(new DOMException("aborted", "AbortError"));
      endPlayback = () => finish(new DOMException("aborted", "AbortError"));
      el.onended = () => finish();
      el.onerror = () => finish(new Error("audio playback failed"));
      el.src = url;
      try {
        const started = el.play();
        if (started && typeof started.then === "function") started.then(undefined, (error) => finish(error instanceof Error ? error : new Error("audio playback failed")));
      } catch (error) {
        finish(error instanceof Error ? error : new Error("audio playback failed"));
      }
    });

  /**
   * Speak one reply. Resolves when it has finished, been stopped or failed;
   * never rejects.
   * @param {{ key: string, characterId: string, text: string, maxChars?: number }} request
   */
  const speak = async ({ key, characterId, text, maxChars }) => {
    halt();
    const mine = run;
    const chunks = chunkReply(text, { maxChars: maxChars || DEFAULT_MAX_CHARS });
    if (!chunks.length) {
      set({ key: null, characterId: null, phase: "idle", note: "Nothing to speak", noteKey: key });
      return;
    }
    const ctl = new AbortController();
    controller = ctl;
    const { signal } = ctl;
    set({ key, characterId, phase: "preparing", note: null, noteKey: null });
    // Each fetch gets a no-op catch so a prefetch abandoned by stop() never
    // surfaces as an unhandled rejection; the real promise is still awaited.
    let nextReady = false;
    const start = (index) => {
      nextReady = false;
      const job = fetchChunk(characterId, chunks[index], signal);
      job.then(
        () => {
          nextReady = true;
        },
        () => undefined,
      );
      return job;
    };
    let pending = start(0);
    try {
      for (let index = 0; index < chunks.length; index += 1) {
        const url = await pending;
        if (mine !== run) return;
        // One chunk ahead: the next is generated while this one plays.
        pending = index + 1 < chunks.length ? start(index + 1) : null;
        if (!url) continue; // 204: nothing speakable in this chunk
        set({ phase: "playing" });
        try {
          await play(url, signal);
        } finally {
          revoke(url);
        }
        if (mine !== run) return;
        // The next chunk may still be generating: say so rather than show "Stop" over silence.
        if (pending && !nextReady) set({ phase: "preparing" });
      }
      if (mine === run) {
        controller = null;
        set({ key: null, characterId: null, phase: "idle", note: null, noteKey: null });
      }
    } catch (error) {
      if (mine !== run || signal.aborted) return; // stopped: not an error
      halt();
      const blocked = error && typeof error === "object" && /** @type {any} */ (error).name === "NotAllowedError";
      set({ key: null, characterId: null, phase: "idle", note: blocked ? "Playback blocked by the browser" : VOICE_UNAVAILABLE, noteKey: key });
    }
  };

  return {
    getState: () => state,
    /** @param {(state: import("./speech-player").PlayerState) => void} listener */
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    speak,
    /** Stop fetching and playing; the control returns to idle. */
    stop() {
      const wasActive = state.phase !== "idle";
      halt();
      if (wasActive || state.note) set({ key: null, characterId: null, phase: "idle", note: null, noteKey: null });
    },
  };
}
