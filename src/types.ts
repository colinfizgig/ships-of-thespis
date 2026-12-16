export type MessageRole = "user" | "assistant" | "system";

export interface ProviderStatus {
  local: {
    available: boolean;
    kind?: string;
    baseUrl?: string;
    models: string[];
    all?: { kind: string; baseUrl: string; models: string[] }[];
  };
  cloud: { available: boolean };
  /** Whether the server's environment holds an Anthropic key (never the key itself). */
  anthropic?: { available: boolean };
  provider: string;
  active: { kind: string; model: string; contextTokens: number; baseUrl?: string } | null;
  /** Model routing: where structural calls go (null = same as voice). */
  utility?: { kind: string; model: string; contextTokens: number; baseUrl?: string } | null;
  utilityError?: string | null;
  routing?: boolean;
  /** Models Ollama currently holds in memory. */
  loaded?: { name: string; sizeVram: number; size: number; expiresAt: string | null }[];
  retrieval?: { enabled: boolean; embedder: string | null };
}

export type NarratorMode = "off" | "sparse" | "always";

export interface TranscriptMessage {
  id: string;
  role: MessageRole;
  text: string;
  final: boolean;
  /** Character id for assistant messages in multi-character scenes. */
  speaker?: string;
  /** Display name for the speaker (assistant) or the played character (user). */
  speakerName?: string;
  /** "director" marks an operator-visible director annotation (role system);
   *  "stage" a narrator's line (role system, heard by the characters). */
  kind?: "director" | "stage";
  /** The line was cut off mid-sentence (ends on a dash). */
  interrupted?: boolean;
  /** Who cut it off — a character's name or the visitor's. */
  cutBy?: string;
  /** Source marks for a twin's reply (server/lib/attribution.js); valid only for this exact text. */
  attribution?: import("./lib/attribution").Attribution;
}

export interface FigureManifest {
  id: string;
  displayName: string;
  shortName: string;
  kind: "fictional" | "historical" | "original" | "twin";
  /** Twin metadata: spec version shown in the UI so a rework is visibly loaded.
   * relation "historical" = a dead subject built from public-domain writings
   * (verdigris badge, no privacy envelope); otherwise a living twin (amber). */
  twin?: { subject?: string; relation?: string; specVersion?: string; specUpdatedAt?: string; mintedAt?: string };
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
  formatVersion?: number;
  minContextTokens?: number;
  sortOrder?: number;
}

export type VariableCategory = "world" | "life" | "memory" | "people" | "scene" | "temperament";

export interface VariableOption {
  value: string;
  label: string;
  promptFragment: string | null;
}

export interface RealityVariable {
  id: string;
  label: string;
  description: string;
  category: VariableCategory;
  mutability: "locked" | "live";
  type: "enum" | "toggle" | "slider" | "text" | "era";
  default: unknown;
  options?: VariableOption[];
  onFragment?: string | null;
  offFragment?: string | null;
  min?: number;
  max?: number;
  step?: number;
  bands?: { upTo: number; promptFragment: string | null }[];
  /** Temperament dials: the character's own usual pitch. */
  baseline?: number;
  /** For temperament dials: the authored pitch, when growth has shifted the baseline. */
  authoredBaseline?: number;
  drift?: number;
  placeholder?: string;
  template?: string;
  allowCustomYear?: boolean;
}

export type ScenarioValues = Record<string, unknown>;

export interface Scenario {
  formatVersion?: number;
  id: string;
  name: string;
  description: string;
  values: ScenarioValues;
  sceneNote: string;
  openingBeat: string;
  /** v3: the whole stage. */
  encounterMode?: "testimony" | "scene";
  cast?: string[];
  playAs?: string | null;
  visitor?: { name: string; description: string } | null;
  director?: { direction: string; secrets: Record<string, string>; review: boolean };
  brief?: import("./hooks/useStreamingChat").SceneBrief | null;
  innerEnabled?: boolean;
  /** The stage: a third-person narrator of the room. */
  narrator?: NarratorMode;
  createdAt?: string;
  updatedAt?: string;
}

export interface SessionSummary {
  id: string;
  characterId: string;
  title: string;
  messageCount: number;
  divergences: number;
  createdAt: string;
  updatedAt: string;
}

export type ConversationMode = "text" | "voice";
export type VoiceInputMode = "natural" | "hold";
export type RealtimeStatus = "idle" | "connecting" | "listening" | "hearing" | "speaking" | "error";
