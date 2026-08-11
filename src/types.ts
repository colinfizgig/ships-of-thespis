export type MessageRole = "user" | "assistant";

export interface TranscriptMessage {
  id: string;
  role: MessageRole;
  text: string;
  final: boolean;
}

export interface FigureManifest {
  id: string;
  displayName: string;
  shortName: string;
  kind: "fictional" | "historical";
  source: string;
  sourceYear: string;
  sourceStatus?: string;
  interactionRole: string;
  setting: string;
  description: string;
  invitation: string;
  duration: string;
  availability: "available" | "forthcoming";
  accent: string;
  symbol?: string;
  voice?: string;
  voiceSpeed?: number;
  experienceType?: "classic" | "narrative";
  memoryStatus?: string;
}

export type ConversationMode = "text" | "voice";
export type VoiceInputMode = "natural" | "hold";
export type RealtimeStatus = "idle" | "connecting" | "listening" | "hearing" | "speaking" | "error";
