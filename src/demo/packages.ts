// The demo's company, bundled at build time. Mirrors server/lib/characters.js
// getFigure(): manifest + prompt + anchor + world (shared world merged in) +
// variables + psyche + engine + dossier-derived voice samples.
import { worldEntriesFor } from "../../server/lib/worlds.js";

const rawFiles = {
  ...import.meta.glob("../../characters/victor/**/*.{json,md}", { query: "?raw", import: "default", eager: true }),
  ...import.meta.glob("../../characters/elias-thorne/**/*.{json,md}", { query: "?raw", import: "default", eager: true }),
  ...import.meta.glob("../../characters/prince-hamlet/**/*.{json,md}", { query: "?raw", import: "default", eager: true }),
  ...import.meta.glob("../../worlds/the-world-of-weird-tales/world.json", { query: "?raw", import: "default", eager: true }),
} as Record<string, string>;

export const DEMO_CHARACTER_IDS = ["victor", "elias-thorne", "prince-hamlet"];

function file(pathEnd: string): string | null {
  const key = Object.keys(rawFiles).find((k) => k.endsWith(pathEnd));
  return key ? rawFiles[key] : null;
}

function json(pathEnd: string): any | null {
  const text = file(pathEnd);
  if (!text || !text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const worlds: Record<string, any> = {
  "the-world-of-weird-tales": json("worlds/the-world-of-weird-tales/world.json"),
};

export function loadFigure(id: string) {
  if (!DEMO_CHARACTER_IDS.includes(id)) throw Object.assign(new Error("Unknown figure"), { statusCode: 404 });
  const manifest = json(`characters/${id}/manifest.json`);
  const prompt = file(`characters/${id}/prompt.md`) || "";
  const anchor = json(`characters/${id}/anchor.json`);
  const story = file(`characters/${id}/story.md`) || "";
  const ownWorld = json(`characters/${id}/world.json`);
  const variables = json(`characters/${id}/variables.json`);
  const psyche = json(`characters/${id}/psyche.json`);
  const dossier = json(`characters/${id}/dossier.json`);
  const engine = json(`characters/${id}/engine.json`);

  let world = ownWorld;
  let sharedWorld = null;
  if (typeof manifest?.worldId === "string" && worlds[manifest.worldId]) {
    sharedWorld = worlds[manifest.worldId];
    const inherited = worldEntriesFor(sharedWorld);
    world = {
      formatVersion: 2,
      tokenBudget: Math.max(ownWorld?.tokenBudget || 0, sharedWorld.tokenBudget || 1400),
      entries: [...inherited, ...(ownWorld?.entries || [])],
    };
  }

  return {
    id,
    manifest,
    prompt,
    anchor,
    story,
    world,
    sharedWorld: sharedWorld ? { id: sharedWorld.id, name: sharedWorld.name, bible: sharedWorld.bible } : null,
    variables,
    psyche,
    engine,
    voiceSamples: Array.isArray(dossier?.quotes) ? dossier.quotes : [],
    evidence: [],
  };
}

export function listFigures() {
  return DEMO_CHARACTER_IDS.map((id) => {
    const manifest = json(`characters/${id}/manifest.json`) || {};
    const { prompt: _p, anchor: _a, evaluation: _e, ...publicManifest } = manifest;
    return { ...publicManifest, id };
  });
}

export function listScenarios(id: string) {
  const out: any[] = [];
  for (const key of Object.keys(rawFiles)) {
    const m = key.match(new RegExp(`characters/${id}/scenarios/([a-z0-9-]+)\\.json$`));
    if (!m) continue;
    try {
      out.push(JSON.parse(rawFiles[key]));
    } catch {
      // skip broken scenario
    }
  }
  return out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
