import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValidCharacterId, getFigure } from "../lib/characters.js";
import { allVariables } from "../lib/compile.js";
import { getFigureLive } from "../lib/drift.js";
import { draftBrief, normalizeBrief } from "../lib/brief.js";
import { displayName } from "../lib/cast.js";
import { resolveActive } from "../lib/providers.js";
import { getSettings } from "../lib/settings.js";

// POST /api/characters/:id/brief/draft — expand a prose premise into a brief.
export async function handleDraftBrief(req, res) {
  noStore(res);
  try {
    const primary = req.params.id;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const premise = typeof body.premise === "string" ? body.premise.trim().slice(0, 2000) : "";
    if (!premise) throw apiError("Describe the premise first", 400);
    const castIds = [primary, ...(Array.isArray(body.cast) ? body.cast.filter((v) => typeof v === "string" && SLUG_PATTERN.test(v) && v !== primary).slice(0, 3) : [])];
    const cast = await Promise.all(castIds.map((id) => getFigureLive(id)));
    const playAs = typeof body.playAs === "string" && castIds.includes(body.playAs) ? body.playAs : null;
    const visitor = body.visitor && typeof body.visitor === "object" && typeof body.visitor.name === "string" && body.visitor.name.trim() ? { name: body.visitor.name.trim().slice(0, 60), description: typeof body.visitor.description === "string" ? body.visitor.description.slice(0, 300) : "" } : null;
    const nameOf = (id) => displayName(cast.find((f) => f.id === id) || { id });
    const settings = await getSettings();
    const provider = await resolveActive(settings, "utility");
    const brief = await draftBrief({ provider, premise, cast, playAs, visitor, nameOf });
    res.status(200).json({ brief });
  } catch (error) {
    sendApiError(res, error, "Unable to draft the scene");
  }
}
import { apiError, noStore, sendApiError } from "../lib/http.js";

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function scenariosDir(characterId) {
  return path.join(assertValidCharacterId(characterId), "scenarios");
}

function slugify(name) {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "scenario"
  );
}

export async function handleGetPsyche(req, res) {
  noStore(res);
  try {
    const figure = await getFigure(req.params.id);
    res.status(200).json({ psyche: figure.psyche || null, name: figure.manifest.displayName, shortName: figure.manifest.shortName });
  } catch (error) {
    sendApiError(res, error, "Unable to load psyche");
  }
}

export async function handleGetVariables(req, res) {
  noStore(res);
  try {
    const figure = await getFigureLive(req.params.id);
    res.status(200).json({ variables: allVariables(figure) });
  } catch (error) {
    sendApiError(res, error, "Unable to load variables");
  }
}

export async function handleListScenarios(req, res) {
  noStore(res);
  try {
    const dir = scenariosDir(req.params.id);
    let files = [];
    try {
      files = (await readdir(dir)).filter((name) => name.endsWith(".json"));
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const scenarios = [];
    for (const file of files) {
      try {
        scenarios.push(JSON.parse(await readFile(path.join(dir, file), "utf8")));
      } catch {
        console.error(`Skipping unreadable scenario ${file}`);
      }
    }
    scenarios.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    res.status(200).json({ scenarios });
  } catch (error) {
    sendApiError(res, error, "Unable to load scenarios");
  }
}

export async function handleSaveScenario(req, res) {
  noStore(res);
  try {
    const characterId = req.params.id;
    assertValidCharacterId(characterId);
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) throw apiError("A scenario needs a name", 400);

    const id = typeof body.id === "string" && SLUG_PATTERN.test(body.id) ? body.id : slugify(name);
    const now = new Date().toISOString();
    // v3: the whole stage — reality, mode, cast, who you play, who you are,
    // director, and the scene brief — so a scene can be set once and re-entered.
    const scenario = {
      formatVersion: 3,
      id,
      name,
      description: typeof body.description === "string" ? body.description : "",
      values: body.values && typeof body.values === "object" ? body.values : {},
      sceneNote: typeof body.sceneNote === "string" ? body.sceneNote : "",
      openingBeat: typeof body.openingBeat === "string" ? body.openingBeat : "",
      encounterMode: body.encounterMode === "scene" ? "scene" : "testimony",
      cast: Array.isArray(body.cast) ? body.cast.filter((v) => typeof v === "string" && SLUG_PATTERN.test(v)).slice(0, 3) : [],
      playAs: typeof body.playAs === "string" && SLUG_PATTERN.test(body.playAs) ? body.playAs : null,
      visitor: body.visitor && typeof body.visitor === "object" && typeof body.visitor.name === "string" ? { name: body.visitor.name.slice(0, 60), description: typeof body.visitor.description === "string" ? body.visitor.description.slice(0, 300) : "" } : null,
      director: body.director && typeof body.director === "object" ? { direction: typeof body.director.direction === "string" ? body.director.direction.slice(0, 1200) : "", secrets: body.director.secrets && typeof body.director.secrets === "object" ? body.director.secrets : {}, review: body.director.review !== false } : { direction: "", secrets: {}, review: true },
      brief: normalizeBrief(body.brief),
      innerEnabled: body.innerEnabled !== false,
      createdAt: typeof body.createdAt === "string" ? body.createdAt : now,
      updatedAt: now,
    };

    const dir = scenariosDir(characterId);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${id}.json`), JSON.stringify(scenario, null, 2) + "\n", "utf8");
    res.status(200).json({ scenario });
  } catch (error) {
    sendApiError(res, error, "Unable to save scenario");
  }
}

export async function handleDeleteScenario(req, res) {
  noStore(res);
  try {
    const { id, scenarioId } = req.params;
    const dir = scenariosDir(id);
    if (!SLUG_PATTERN.test(scenarioId || "")) throw apiError("Unknown scenario", 404);
    await rm(path.join(dir, `${scenarioId}.json`), { force: true });
    res.status(200).json({ ok: true });
  } catch (error) {
    sendApiError(res, error, "Unable to delete scenario");
  }
}
