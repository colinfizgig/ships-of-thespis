import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { apiError } from "./http.js";
import { getWorldOrNull, worldEntriesFor } from "./worlds.js";

const CHARACTERS_ROOT = path.join(process.cwd(), "characters");
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

// Directory scanning replaced the old hardcoded allowlist, which doubled as a
// path-traversal guard — so id validation + containment checks are mandatory.
export function assertValidCharacterId(id) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) {
    throw apiError("Unknown figure", 404);
  }
  const resolved = path.resolve(CHARACTERS_ROOT, id);
  if (!resolved.startsWith(CHARACTERS_ROOT + path.sep)) {
    throw apiError("Unknown figure", 404);
  }
  return resolved;
}

function figurePath(id, fileName) {
  return path.join(assertValidCharacterId(id), fileName);
}

async function readText(id, fileName) {
  try {
    return await readFile(figurePath(id, fileName), "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") throw apiError("Unknown figure", 404);
    throw error;
  }
}

async function readOptionalText(id, fileName) {
  try {
    return await readFile(figurePath(id, fileName), "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return "";
    throw error;
  }
}

async function readOptionalJson(id, fileName) {
  const text = await readOptionalText(id, fileName);
  if (!text.trim()) return null;
  return JSON.parse(text);
}

export async function listCharacterIds() {
  let entries;
  try {
    entries = await readdir(CHARACTERS_ROOT, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }

  const ids = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue;
    try {
      await readFile(path.join(CHARACTERS_ROOT, entry.name, "manifest.json"), "utf8");
      ids.push(entry.name);
    } catch {
      // Not a character package; skip.
    }
  }
  return ids.sort();
}

export async function getFigure(id) {
  const [manifestText, prompt, anchorText, story, ownWorld, variables, psyche, dossier, engine, register] = await Promise.all([
    readText(id, "manifest.json"),
    readText(id, "prompt.md"),
    readText(id, "anchor.json"),
    readOptionalText(id, "story.md"),
    readOptionalJson(id, "world.json"),
    readOptionalJson(id, "variables.json"),
    readOptionalJson(id, "psyche.json"),
    readOptionalJson(id, "dossier.json"),
    readOptionalJson(id, "engine.json"),
    // Register samples (docs/experiments/shakespeare-register-donors.md):
    // the grain of the subject's written English and the sound of their
    // circle — compiled as labelled sections, never as own words.
    readOptionalJson(id, "register.json"),
  ]);
  const manifest = JSON.parse(manifestText);

  // A native of a shared world inherits its bible and lorebook; the
  // character's own world.json (personal lore) layers on top.
  let world = ownWorld;
  let sharedWorld = null;
  if (typeof manifest.worldId === "string" && manifest.worldId) {
    sharedWorld = await getWorldOrNull(manifest.worldId);
    if (sharedWorld) {
      const inherited = worldEntriesFor(sharedWorld);
      world = { formatVersion: 2, tokenBudget: Math.max(ownWorld?.tokenBudget || 0, sharedWorld.tokenBudget || 1400), entries: [...inherited, ...(ownWorld?.entries || [])] };
    }
  }

  return {
    id,
    manifest,
    prompt,
    anchor: JSON.parse(anchorText),
    story,
    world,
    sharedWorld: sharedWorld ? { id: sharedWorld.id, name: sharedWorld.name, bible: sharedWorld.bible } : null,
    variables,
    psyche,
    engine,
    // Voice samples compile into every prompt; evidence notes are retrieved by
    // meaning per turn (see lib/retrieval.js).
    voiceSamples: Array.isArray(dossier?.quotes) ? dossier.quotes : [],
    register: register && Array.isArray(register.sections) ? register : null,
    evidence: Array.isArray(dossier?.evidence) ? dossier.evidence : [],
  };
}

export async function listPublicFigures() {
  const ids = await listCharacterIds();
  const figures = await Promise.all(
    ids.map(async (id) => {
      try {
        const manifest = JSON.parse(await readText(id, "manifest.json"));
        const { prompt: _prompt, anchor: _anchor, evaluation: _evaluation, ...publicManifest } = manifest;
        return { ...publicManifest, id };
      } catch (error) {
        console.error(`Skipping character "${id}": ${error.message}`);
        return null;
      }
    }),
  );

  const valid = figures.filter(Boolean);
  // Stable, curated-first ordering: manifests may carry a sortOrder; others follow alphabetically.
  valid.sort((a, b) => (a.sortOrder ?? 1000) - (b.sortOrder ?? 1000) || a.id.localeCompare(b.id));
  return valid;
}
