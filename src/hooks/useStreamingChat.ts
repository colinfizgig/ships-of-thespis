import type { Attribution } from "../lib/attribution";

export interface ScenarioPayload {
  values: Record<string, unknown>;
  sceneNote?: string;
  openingBeat?: string;
  encounterMode?: "testimony" | "scene";
  sceneLedger?: SceneLedger | null;
  cast?: string[];
  playAs?: string | null;
  director?: DirectorConfig;
  visitor?: VisitorIdentity | null;
  /** Per-character inner life (mood, relationships, intention), carried round to round. */
  inner?: Record<string, InnerState>;
  innerEnabled?: boolean;
  /** The scene brief — the situation as the scene opens. */
  brief?: SceneBrief | null;
  /** A beat passes: the visitor is silent; characters may act on their intentions. */
  beat?: boolean;
}

export interface BriefCharacter {
  where: string;
  doing: string;
  knows: string;
  wants: string;
  feels: string;
  secret: string;
  toward: Record<string, string>;
}

export interface SceneBrief {
  premise: string;
  moment: string;
  stakes: string;
  opening: { kind: "character" | "stage" | "visitor"; speaker: string; text: string };
  characters: Record<string, BriefCharacter>;
}

export const EMPTY_BRIEF_CHARACTER: BriefCharacter = { where: "", doing: "", knows: "", wants: "", feels: "", secret: "", toward: {} };

export function briefIsEmpty(brief: SceneBrief | null | undefined): boolean {
  if (!brief) return true;
  if (brief.premise.trim() || brief.moment.trim() || brief.stakes.trim()) return false;
  return !Object.values(brief.characters).some((c) => c.where || c.doing || c.knows || c.wants || c.feels || c.secret || Object.keys(c.toward).length);
}

export type MoodAxis = "anger" | "fear" | "sorrow" | "joy" | "shame" | "desire";
export type RelationAxis = "trust" | "affection" | "fear" | "resentment";

export interface InnerRelation extends Record<RelationAxis, number> {
  updatedAt?: string | null;
  lastDelta?: Partial<Record<RelationAxis, number>>;
}

export interface InnerState {
  mood: Record<MoodAxis, number>;
  lastMoodDelta?: Partial<Record<MoodAxis, number>>;
  relationships: Record<string, InnerRelation>;
  intention: string;
  tactic: string;
  belief?: string;
  /** A fast stock, 0–100: how much more of this they will take. */
  patience?: number;
  lastPatienceDelta?: number;
  updatedAt?: string | null;
}

export interface RecalledItem {
  kind: "world" | "story" | "evidence" | "memory";
  id: string;
  score: number;
  text: string;
}

export interface VisitorIdentity {
  name: string;
  description: string;
}

export interface DirectorConfig {
  direction: string;
  secrets: Record<string, string>;
  review: boolean;
  /** After the round, trim/interleave the lines (never rewrite). Undefined = on for multi-character scenes. */
  finalCut?: boolean;
}

export interface FinalCutLine {
  role: "assistant" | "system";
  kind?: "stage";
  text: string;
  speaker?: string;
  name?: string;
  interrupted?: boolean;
  cutBy?: string;
}

export interface SceneLedger {
  location?: string;
  characterState?: string;
  visitorState?: string;
  events?: string[];
  learned?: string[];
  feelingTowardVisitor?: string;
  openThreads?: string[];
  multi?: boolean;
}

export interface SpokenLine {
  speaker: string;
  name: string;
  text: string;
  /** Index of this speaking turn within the round (a speaker may take two). */
  turn?: number;
  interrupted?: boolean;
  cutBy?: string;
}

export interface StreamChatOptions {
  figureId: string;
  /** Correlation id for the server-side data flywheel. */
  sessionId?: string;
  messages: { role: string; text: string; speaker?: string; kind?: string; interrupted?: boolean; cutBy?: string }[];
  scenario?: ScenarioPayload;
  /** Fires per token; `speaker` identifies who is speaking. */
  onDelta: (text: string, speaker: string, turn?: number) => void;
  /** Fires when a speaker begins (before any delta) — for multi-character scenes. */
  onSpeakerStart?: (speaker: string, name: string, turn?: number) => void;
  /** The stage: a narrator's line about the room, heard by everyone. */
  onStage?: (text: string) => void;
  /** The director's final cut of the round: replaces this round's lines. */
  onFinalCut?: (why: string, lines: FinalCutLine[]) => void;
  /** Fires when a speaker's full line is complete. */
  onSpeakerDone?: (line: SpokenLine) => void;
  onLedger?: (ledger: SceneLedger) => void;
  /** Every AI character's inner state after this round's appraisal. */
  onInner?: (states: Record<string, InnerState>) => void;
  /** What retrieval-by-meaning surfaced for a speaker this round. */
  onRecalled?: (speaker: string, items: RecalledItem[]) => void;
  /** Source marks for a settled line (sent after review and the final cut, before done). */
  onAttribution?: (speaker: string, textHash: string, attribution: Attribution) => void;
  /** A beat passed and no one chose to act. */
  onSilence?: (why: string) => void;
  /** Non-fatal per-speaker errors. */
  onSpeakerError?: (speaker: string | undefined, error: string) => void;
  /** The director's private note to a speaker (shown to the operator). */
  onDirector?: (speaker: string, name: string, note: string, turn?: number) => void;
  /** A speaker's streamed line was retracted for a retake. */
  onSpeakerRetract?: (speaker: string, reason: string, turn?: number) => void;
  signal?: AbortSignal;
}

export interface StreamChatResult {
  /** All lines spoken this round, in order. */
  lines: SpokenLine[];
  /** Back-compat: the last line's text. */
  text: string;
  provider?: { kind: string; model: string };
}

// POSTs to /api/chat and consumes the SSE response via fetch streaming
// (EventSource cannot POST). Resolves with the final assistant text.
export async function streamChat({
  figureId,
  sessionId,
  messages,
  scenario,
  onDelta,
  onSpeakerStart,
  onSpeakerDone,
  onLedger,
  onInner,
  onRecalled,
  onAttribution,
  onSilence,
  onSpeakerError,
  onDirector,
  onSpeakerRetract,
  onStage,
  onFinalCut,
  signal,
}: StreamChatOptions): Promise<StreamChatResult> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ figureId,
      sessionId, messages, scenario }),
    signal,
  });

  const contentType = response.headers.get("Content-Type") || "";
  if (!response.ok || !contentType.includes("text/event-stream")) {
    let message = "The figure could not answer just now.";
    try {
      const data = await response.json();
      if (data?.error) message = data.error;
    } catch {
      // Non-JSON error body.
    }
    throw new Error(message);
  }

  if (!response.body) throw new Error("The figure could not answer just now.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let provider: StreamChatResult["provider"];
  let sawDone = false;
  let fatalError: string | null = null;
  const lines: SpokenLine[] = [];
  let currentSpeaker = figureId;
  let currentTurn = 0;
  let currentText = "";

  const handleLine = (line: string) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload) return;
    let event: {
      type?: string;
      text?: string;
      speaker?: string;
      name?: string;
      messages?: { text: string; speaker: string; name: string }[];
      message?: { text: string } | null;
      provider?: { kind: string; model: string };
      ledger?: SceneLedger;
      states?: Record<string, InnerState>;
      items?: RecalledItem[];
      why?: string;
      error?: string;
      note?: string;
      reason?: string;
      turn?: number;
      interrupted?: boolean;
      cutBy?: string;
      lines?: FinalCutLine[];
      textHash?: string;
      attribution?: Attribution;
    };
    try {
      event = JSON.parse(payload);
    } catch {
      return;
    }
    switch (event.type) {
      case "speaker_start":
        currentSpeaker = event.speaker || figureId;
        currentTurn = event.turn ?? 0;
        currentText = "";
        onSpeakerStart?.(currentSpeaker, event.name || currentSpeaker, currentTurn);
        break;
      case "delta":
        if (event.text) {
          currentText += event.text;
          onDelta(event.text, event.speaker || currentSpeaker, event.turn ?? currentTurn);
        }
        break;
      case "stage":
        if (event.text) onStage?.(event.text);
        break;
      case "final_cut":
        if (Array.isArray(event.lines)) onFinalCut?.(event.why || "", event.lines);
        break;
      case "speaker_done": {
        const spoken: SpokenLine = { speaker: event.speaker || currentSpeaker, name: event.name || currentSpeaker, text: event.text || currentText, turn: event.turn ?? currentTurn, interrupted: event.interrupted || undefined, cutBy: event.cutBy || undefined };
        lines.push(spoken);
        onSpeakerDone?.(spoken);
        currentText = "";
        break;
      }
      case "done":
        provider = event.provider;
        sawDone = true;
        break;
      case "ledger":
        if (event.ledger) onLedger?.(event.ledger);
        break;
      case "inner":
        if (event.states) onInner?.(event.states);
        break;
      case "recalled":
        if (event.speaker && event.items) onRecalled?.(event.speaker, event.items);
        break;
      case "attribution":
        if (event.speaker && event.textHash && event.attribution) onAttribution?.(event.speaker, event.textHash, event.attribution);
        break;
      case "silence":
        onSilence?.(event.why || "");
        break;
      case "director":
        if (event.speaker && event.note) onDirector?.(event.speaker, event.name || event.speaker, event.note, event.turn);
        break;
      case "speaker_retract":
        if (event.speaker) {
          currentText = "";
          onSpeakerRetract?.(event.speaker, event.reason || "", event.turn);
        }
        break;
      case "error":
        if (event.speaker) {
          onSpeakerError?.(event.speaker, event.error || "A character could not answer.");
        } else {
          fatalError = event.error || "The figure could not answer just now.";
        }
        break;
      default:
        break;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIndex;
    while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      handleLine(line);
    }
  }

  if (fatalError) throw new Error(fatalError);
  if (!sawDone && !lines.length && !scenario?.beat) {
    throw new Error("The figure could not answer just now.");
  }

  return { lines, text: lines.length ? lines[lines.length - 1].text : "", provider };
}
