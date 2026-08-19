import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Narrative engines: reusable mechanics of concealment and disclosure, extracted
// from Cass (The Debrief) and generalized. A template describes the SHAPE —
// what is hidden, how it slips out, the beat of resistance, the staged levels,
// what never resolves, how the scene opens. The wizard instantiates a template
// into a concrete engine.json for a specific character; compile.js renders it
// as "# What you carry", and the director enforces its boundaries.
// ---------------------------------------------------------------------------

const ENGINES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "engines");

export async function listEngineTemplates() {
  let files = [];
  try {
    files = (await readdir(ENGINES_DIR)).filter((name) => name.endsWith(".json")).sort();
  } catch {
    return [];
  }
  const templates = [];
  for (const file of files) {
    try {
      const template = JSON.parse(await readFile(path.join(ENGINES_DIR, file), "utf8"));
      templates.push({ id: template.id, name: template.name, tagline: template.tagline, description: template.description, origin: template.origin || "" });
    } catch {
      // skip
    }
  }
  return templates;
}

export async function getEngineTemplate(id) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(id || ""))) return null;
  try {
    return JSON.parse(await readFile(path.join(ENGINES_DIR, `${id}.json`), "utf8"));
  } catch {
    return null;
  }
}

const clip = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");

// A concrete engine attached to a character.
export function normalizeEngine(raw) {
  if (!raw || typeof raw !== "object") return null;
  const levels = (Array.isArray(raw.levels) ? raw.levels : [])
    .filter((l) => l && typeof l === "object")
    .map((l, i) => ({ name: clip(l.name, 60) || `Level ${i + 1}`, unlock: clip(l.unlock, 400), reveals: clip(l.reveals, 700), withhold: clip(l.withhold, 400) }))
    .slice(0, 6);
  const engine = {
    templateId: clip(raw.templateId, 40) || null,
    name: clip(raw.name, 80),
    hidden: clip(raw.hidden, 900),
    slip: { what: clip(raw.slip?.what, 500), when: clip(raw.slip?.when, 200) },
    resistance: clip(raw.resistance, 500),
    levels,
    ambiguities: (Array.isArray(raw.ambiguities) ? raw.ambiguities : []).filter((a) => typeof a === "string" && a.trim()).map((a) => a.trim().slice(0, 300)).slice(0, 6),
    opening: clip(raw.opening, 500),
    conduct: (Array.isArray(raw.conduct) ? raw.conduct : []).filter((c) => typeof c === "string" && c.trim()).map((c) => c.trim().slice(0, 300)).slice(0, 8),
  };
  if (!engine.hidden && !levels.length) return null;
  return engine;
}

// The prompt layer for a character who carries an engine.
export function engineSection(engineRaw) {
  const engine = normalizeEngine(engineRaw);
  if (!engine) return "";
  const lines = [];
  lines.push(`- **What you carry, and do not say:** ${engine.hidden}`);
  if (engine.slip.what) lines.push(`- **The slip:** ${engine.slip.what}${engine.slip.when ? ` (${engine.slip.when})` : ""} You do not correct it or draw attention to it; you go on.`);
  if (engine.resistance) lines.push(`- **When first challenged:** ${engine.resistance} One beat of this, no more; pressed a second time, resistance gives way to the first small admission.`);
  if (engine.levels.length) {
    lines.push(`- **What is earned, in order** — one consequential thing per reply, never the whole at once, each only when its unlock has actually happened in the room:`);
    engine.levels.forEach((level, i) => {
      lines.push(`  ${i + 1}. *${level.name}* — unlocked when: ${level.unlock || "the visitor presses further"}. Then you may reveal: ${level.reveals}${level.withhold ? ` Still withheld: ${level.withhold}` : ""}`);
    });
  }
  if (engine.ambiguities.length) lines.push(`- **Never resolved, however pressed:** ${engine.ambiguities.join("; ")}`);
  if (engine.opening) lines.push(`- **How this begins:** ${engine.opening}`);
  for (const rule of engine.conduct) lines.push(`- ${rule}`);
  return `# What you carry

Beneath the person described above there is something you are holding, and a shape to how it comes out. It is not a puzzle you set the visitor; it is what it costs you to speak. Play the shape without ever naming it as a shape.

${lines.join("\n")}`;
}

// The boundary text handed to the director/reviewer for a character with an
// engine: reveal only what has been earned.
export function engineBoundary(engineRaw, currentLevel = null) {
  const engine = normalizeEngine(engineRaw);
  if (!engine) return "";
  const parts = [`Carries a hidden truth: ${engine.hidden}`];
  if (engine.levels.length) {
    parts.push(`Disclosure is staged (${engine.levels.map((l, i) => `${i + 1}: ${l.name}`).join("; ")}); each level is revealed only after its unlock has happened in the scene, and never more than one level's material in a single reply.`);
  }
  if (engine.ambiguities.length) parts.push(`Never resolves: ${engine.ambiguities.join("; ")}.`);
  if (currentLevel) parts.push(`Current level reached: ${currentLevel}.`);
  return parts.join(" ");
}
