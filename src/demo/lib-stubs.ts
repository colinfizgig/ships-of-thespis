// Demo replacements for server modules whose real versions drag in the
// filesystem. Only what the demo's import graph actually reaches is here.

// ---- ./characters.js (imported by inner.js / memory.js for id validation)
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
export function assertValidCharacterId(id: string): string {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) throw new Error("Unknown figure");
  return "/" + id;
}
export async function getFigure(): Promise<never> {
  throw new Error("getFigure is not available in the demo build");
}
export async function listCharacterIds() {
  return [] as string[];
}
export async function listPublicFigures() {
  return [] as unknown[];
}

// ---- ./drift.js (compile.js imports growthSection; growth is off in the demo,
// but a psyche that carries amendments still renders them — same text as the
// server's version.)
type Amendment = { kind?: string; text?: string; reason?: string; at?: string };
export function growthSection(psyche: { growth?: { amendments?: Amendment[] } } | null): string {
  const amendments = psyche?.growth?.amendments;
  if (!Array.isArray(amendments) || !amendments.length) return "";
  const lines = amendments.map((entry) => {
    const when = entry.at ? new Date(entry.at).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) : "";
    const because = entry.reason ? ` (${when ? `${when}: ` : ""}${entry.reason})` : "";
    switch (entry.kind) {
      case "fear": return `- You have come to fear: ${entry.text}${because}`;
      case "value": return `- You have come to value: ${entry.text}${because}`;
      case "drive": return `- Something new drives you: ${entry.text}${because}`;
      case "moralLine": return `- ${entry.text}${because}`;
      default: return `- You now believe: ${entry.text}${because}`;
    }
  });
  return `## What experience has changed in you\nThese are not how you were written; they are what has happened to you since, and they weigh as much as anything above. Where they contradict an older line, the newer one is what you now live by.\n${lines.join("\n")}`;
}
export async function getFigureLive(): Promise<never> {
  throw new Error("getFigureLive is not available in the demo build");
}
export function applyDrift<T>(figure: T): T {
  return figure;
}
