// Types for speech-player.js (plain JS so `node --test` can drive it with stubs).

export type SpeechEngineState = "stopped" | "starting" | "ready" | "failed";

export interface SpeechStatusAvailable {
  available: true;
  engine: string;
  /** Always "Synthetic voice": the voice is machine-made and marked as such. */
  label: "Synthetic voice";
  notice: string;
  state: SpeechEngineState;
  maxChars: number;
}
export interface SpeechStatusUnavailable {
  available: false;
  reason: string;
  detail?: string;
}
export type SpeechStatus = SpeechStatusAvailable | SpeechStatusUnavailable;

export type PlayerPhase = "idle" | "preparing" | "playing";

export interface PlayerState {
  /** The reply being spoken (a message id), or null. */
  key: string | null;
  characterId: string | null;
  phase: PlayerPhase;
  /** A short note after a failure ("Voice unavailable"), for the reply in noteKey. */
  note: string | null;
  noteKey: string | null;
}

export interface AudioLike {
  src: string;
  play(): Promise<void> | void;
  pause(): void;
  load?(): void;
  removeAttribute?(name: string): void;
  onended: ((event?: unknown) => void) | null;
  onerror: ((event?: unknown) => void) | null;
}

export interface SpeechEnv {
  fetch: typeof fetch;
  createAudio: () => AudioLike;
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
}

export interface SpeechPlayer {
  getState(): PlayerState;
  subscribe(listener: (state: PlayerState) => void): () => void;
  speak(request: { key: string; characterId: string; text: string; maxChars?: number }): Promise<void>;
  stop(): void;
}

export declare const VOICE_UNAVAILABLE: string;
export declare function pickAutoplayReply<M extends { id: string; role: string; text: string; final: boolean }>(before: Map<string, boolean> | null, messages: M[]): M | null;
export declare function finalMap(messages: { id: string; final: boolean }[]): Map<string, boolean>;
export declare function fetchSpeechStatus(characterId: string, options: { fetch: typeof fetch; warm?: boolean; signal?: AbortSignal }): Promise<SpeechStatus>;
export declare function createSpeechPlayer(env: SpeechEnv): SpeechPlayer;
