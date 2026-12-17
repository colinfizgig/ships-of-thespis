// Source attribution — the payload shapes (server/lib/attribution.js) and the
// client helpers that read them. Nothing here calls a model.

export type AttributionTier = "own" | "near" | "profile";

export interface AttributionSource {
  kind: "journal" | "quote" | "evidence" | "spec";
  key: string;
  label: string;
  title?: string;
  date?: string;
  page?: string;
  sourceId?: string;
  /** Profile sources: where in the written profile (e.g. "anchor.chronology"). */
  location?: string;
  score: number;
  /** Offsets of the shared run (own) or the closest passage unit (near) in the passage text. */
  match?: { start: number; end: number };
  /** Server ticket for this match (lets an excerpt-only server serve exactly it). */
  t?: string;
  /** This passage was in front of the model this turn (recalled, or always-compiled quotes). */
  inPrompt?: boolean;
}

export interface AttributionSpan {
  start: number;
  end: number;
  tier: AttributionTier;
  score: number;
  words?: number;
  /** The reply sentence(s) this span sits in. */
  sentence?: { start: number; end: number };
  sources: AttributionSource[];
  /** Further distinct sources beyond those listed. */
  more?: number;
}

export interface AttributionSummary {
  speech: number;
  own: number;
  near: number;
  profile: number;
  none: number;
  stage: number;
  sourcedShare: number;
}

export interface Attribution {
  v: 1;
  textHash: string;
  embedder: string | null;
  semantic: "ready" | "building" | "unavailable";
  semanticNote?: string;
  thresholds: { ngram: number; near: number; profile: number };
  summary: AttributionSummary;
  spans: AttributionSpan[];
  noSources?: boolean;
  /** Sentences with an own or near mark, and how many of them traced to text that was in the prompt this turn. */
  promptTrace?: { marked: number; inPrompt: number; passages: number; quotes: number };
}

export interface AttributionStatus {
  enabled: boolean;
  hasSources: boolean;
  semantic: "ready" | "building" | "unavailable";
  embedder: string | null;
  units: number | null;
  counts?: { journal: number; quote: number; evidence: number; spec: number };
}

export interface PassageResponse {
  key: string;
  kind: string;
  mode: "full" | "excerpt";
  text: string;
  highlight: { start: number; end: number } | null;
  truncated?: boolean;
  citation: {
    label: string;
    title: string | null;
    date: string | null;
    page: string | null;
    sourceId: string | null;
    register: string | null;
    locator?: { file: string; from: number | null; to: number | null; page: string | null };
  };
}

/** Same function as server/lib/attribution.js textHash: FNV-1a 32 over UTF-16 units, plus length. */
export function textHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${text.length.toString(36)}-${h.toString(16).padStart(8, "0")}`;
}

/** An attribution is usable only for the exact text it was computed on. */
export function attributionFits(attribution: Attribution | undefined | null, text: string): attribution is Attribution {
  return Boolean(attribution && attribution.v === 1 && attribution.textHash === textHash(text) && Array.isArray(attribution.spans));
}

export const TIER_LABEL: Record<AttributionTier, string> = {
  own: "Own words",
  near: "Close to a passage — open it to judge",
  profile: "From the written profile",
};

export const TIER_NOTE: Record<AttributionTier, string> = {
  own: "Shares a run of words with a source passage.",
  near: "Says something near what a source passage says; it may not say the same thing.",
  profile: "Drawn from a summary written while building this character, not from recorded words.",
};

export const UNMARKED_NOTE = "Unmarked text is the model's own wording for this character. It may be right or wrong; no passage was found that says it.";
export const NO_SOURCES_NOTE = "This character has no source texts on file, so nothing can be traced.";

/** "Own words · 12 words", "Close · 0.83", "Profile · 0.86". */
export function tierLine(span: AttributionSpan): string {
  if (span.tier === "own") return `Own words · ${span.words ?? "?"} words`;
  if (span.tier === "near") return `Close · ${span.score.toFixed(2)}`;
  return span.words ? `Profile · ${span.words} words` : `Profile · ${span.score.toFixed(2)}`;
}

export function chipText(a: Attribution): string {
  const traced = a.summary.own + a.summary.near;
  const base = `${traced} of ${a.summary.speech} sentence${a.summary.speech === 1 ? "" : "s"} traced to sources`;
  if (a.semantic === "ready") return base;
  const why = a.semantic === "building" ? "passage index is building" : a.semanticNote === "timed out" ? "passage matching timed out" : "no local embedder";
  return `${base} · own-words matching only — ${why}`;
}

export function passageUrl(characterId: string, source: AttributionSource): string {
  const q = new URLSearchParams({ key: source.key });
  if (source.match) {
    q.set("start", String(source.match.start));
    q.set("end", String(source.match.end));
  }
  if (source.t) q.set("t", source.t);
  return `/api/characters/${encodeURIComponent(characterId)}/passage?${q.toString()}`;
}
