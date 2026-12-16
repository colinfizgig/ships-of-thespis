// The demo's company, bundled at build time. Mirrors server/lib/characters.js
// getFigure(): manifest + prompt + anchor + world (shared world merged in) +
// variables + psyche + engine + register + dossier-derived voice samples.
//
// Every committed character package ships EXCEPT the exclusions below, and
// only the files the runtime reads: journals, witness piles, claims registers,
// and spec backups never enter the bundle. Living twins never ship — the
// negative patterns name the known one, and vite.config.ts fails the build if
// any package whose consent is not "historical" reaches the bundle anyway.
// The McLuhan twins (in-copyright corpus, local only) never ship either: the
// same guard fails the build on any package whose consent marks its corpus
// in copyright or local-only.
// marcus-v2 is left out so the library shows one Marcus twin, not two.
// (import.meta.glob needs its patterns as literals, so the exclusions are
// repeated in each glob rather than shared.)
import { worldEntriesFor } from "../../server/lib/worlds.js";

const rawFiles = {
  ...import.meta.glob(
    [
      "../../characters/*/{manifest,anchor,psyche,world,variables,engine,register}.json",
      "../../characters/*/{prompt,story}.md",
      "../../characters/*/scenarios/*.json",
      "!../../characters/colin/**",
      "!../../characters/colin-gemma/**",
      "!../../characters/marcus-v2/**",
      "!../../characters/mcluhan-*/**",
    ],
    { query: "?raw", import: "default", eager: true },
  ),
  ...import.meta.glob("../../worlds/{the-world-of-weird-tales,dublin-ireland-1904}/world.json", { query: "?raw", import: "default", eager: true }),
} as Record<string, string>;

// Dossiers are large (the evidence notes); the demo only compiles the quotes,
// so import that one key and let the rest stay out of the bundle.
const dossierQuotes = import.meta.glob(
  ["../../characters/*/dossier.json", "!../../characters/colin/**", "!../../characters/colin-gemma/**", "!../../characters/marcus-v2/**", "!../../characters/mcluhan-*/**"],
  { import: "quotes", eager: true },
) as Record<string, unknown>;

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
  "dublin-ireland-1904": json("worlds/dublin-ireland-1904/world.json"),
};

// The company is whatever packages carry a readable manifest.
export const DEMO_CHARACTER_IDS = Object.keys(rawFiles)
  .map((k) => k.match(/characters\/([a-z0-9-]+)\/manifest\.json$/)?.[1])
  .filter((id): id is string => Boolean(id) && Boolean(json(`characters/${id}/manifest.json`)))
  .sort();

// A twin here is voiced by whatever model the visitor picks in the demo bar,
// not the local model its fidelity was measured on; the card says so.
const TWIN_DEMO_NOTE = "In this demo the twin is voiced by whichever model you pick in the demo bar, not the local model his fidelity was measured on.";

export function loadFigure(id: string) {
  if (!DEMO_CHARACTER_IDS.includes(id)) throw Object.assign(new Error("Unknown figure"), { statusCode: 404 });
  const manifest = json(`characters/${id}/manifest.json`);
  const prompt = file(`characters/${id}/prompt.md`) || "";
  const anchor = json(`characters/${id}/anchor.json`);
  const story = file(`characters/${id}/story.md`) || "";
  const ownWorld = json(`characters/${id}/world.json`);
  const variables = json(`characters/${id}/variables.json`);
  const psyche = json(`characters/${id}/psyche.json`);
  const engine = json(`characters/${id}/engine.json`);
  const register = json(`characters/${id}/register.json`);
  const quotesKey = Object.keys(dossierQuotes).find((k) => k.endsWith(`characters/${id}/dossier.json`));
  const quotes = quotesKey ? dossierQuotes[quotesKey] : null;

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
    voiceSamples: Array.isArray(quotes) ? quotes : [],
    register: register && Array.isArray(register.sections) ? register : null,
    evidence: [],
  };
}

export function listFigures() {
  return DEMO_CHARACTER_IDS.map((id) => {
    const manifest = json(`characters/${id}/manifest.json`) || {};
    const { prompt: _p, anchor: _a, evaluation: _e, ...publicManifest } = manifest;
    const description = manifest.kind === "twin" ? `${manifest.description || ""} ${TWIN_DEMO_NOTE}`.trim() : manifest.description;
    return { ...publicManifest, description, id };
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
