import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { listCharacterIds } from "../lib/characters.js";
import { apiError, noStore, sendApiError } from "../lib/http.js";
import { parseWithRepair } from "../lib/json-repair.js";
import { resolveActive } from "../lib/providers.js";
import { getSettings } from "../lib/settings.js";
import { entryPassages, scanSources } from "../lib/textscan.js";
import { modelCall } from "../lib/mint-call.js";
import { bibleText, getWorldOrNull } from "../lib/worlds.js";
import { getEngineTemplate, listEngineTemplates } from "../lib/engines.js";
import { STEP_ORDER, STEPS, standardVariables, stepsFor } from "../wizard/steps.js";
import { validateAliases, validateSources } from "./sources.js";
import { TWIN_ID_PATTERN, assertSeatAllowed, cloudMintProvider, isLivingTwin, readConsent, twinRequiresLocal } from "../lib/twin/consent.js";
import { journalAsSources, listEntries, markScanned, readIndex } from "../lib/twin/journal.js";
import { runWithTrace } from "../lib/flywheel.js";

const DRAFTS_DIR = path.join(process.cwd(), "data", "drafts");

// Cloud mint only: each extracted scan batch is kept under the git-ignored
// data/eval/<twin>/mint-scan-cache/, keyed by model + subject + the batch's
// exact passages, so an interrupted scan resumes without re-sending (and
// re-paying for) the batches already done. A changed journal changes the keys.
function scanBatchCache(twinId, model, character) {
  const dir = path.join(process.cwd(), "data", "eval", twinId, "mint-scan-cache");
  const keyOf = (batch) => createHash("sha256").update(JSON.stringify([model, character, batch.map((hit) => [hit.index, hit.text])])).digest("hex");
  return {
    async get(_i, batch) {
      try {
        const parsed = JSON.parse(await readFile(path.join(dir, `${keyOf(batch)}.json`), "utf8"));
        return parsed && Array.isArray(parsed.notes) && Array.isArray(parsed.quotes) ? parsed : null;
      } catch { return null; }
    },
    async set(_i, batch, result) {
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, `${keyOf(batch)}.json`), JSON.stringify(result), "utf8");
    },
  };
}
const DRAFT_ID_PATTERN = /^[a-f0-9-]{8,64}$/;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

const ARTIFACT_FILES = {
  evidence: "evidence.json",
  outline: "outline.json",
  manifest: "manifest.json",
  persona: "persona.md",
  psyche: "psyche.json",
  anchor: "anchor.json",
  world: "world.json",
  variables: "variables.json",
  scenarios: "scenarios.json",
  engine: "engine.json",
};

// Attach the world bible (native mode) and engine template to a draft for
// prompt-building; neither is stored in the draft file.
async function enrichDraft(draft) {
  const enriched = { ...draft };
  if (draft.worldId) {
    const world = await getWorldOrNull(draft.worldId);
    if (world) {
      enriched.world = { id: world.id, name: world.name, description: world.description || "", bible: world.bible, entries: (world.entries || []).map((e) => ({ id: e.id, title: e.title })) };
      enriched.worldText = bibleText(world.bible, { maxChars: 3600 });
    }
  }
  if (draft.engineId) enriched.engineTemplate = await getEngineTemplate(draft.engineId);
  return enriched;
}

/**
 * The journal as scan sources. A journal with no provenance-bearing entry
 * (every twin minted before the importers) gets journalAsSources' sources
 * exactly as they are. Otherwise each source also carries precomputed
 * passages split per entry, every passage of a provenance-bearing entry
 * headed by its question line (textscan entryPassages), so each dossier note
 * can be tied to its entry, source, date and register.
 */
export async function journalScanSources(twinId) {
  const { sources, entryIds } = await journalAsSources(twinId);
  const entries = await listEntries(twinId);
  if (!entries.some((entry) => entry && entry.provenance)) return { sources, entryIds };
  const used = new Set(entryIds);
  const bySource = new Map();
  for (const entry of entries) {
    if (!used.has(entry.id)) continue;
    const name = `journal:${entry.setId || "free"}`;
    bySource.set(name, [...(bySource.get(name) || []), entry]);
  }
  return {
    sources: sources.map((source) => {
      const list = bySource.get(source.name) || [];
      return list.some((entry) => entry.provenance) ? { ...source, passages: entryPassages(list) } : source;
    }),
    entryIds,
  };
}

/**
 * A twin's cloud-mint provider for the scan or the wizard steps, or null (then
 * the caller resolves the local provider exactly as before). Only a twin whose
 * consent carries the owner's corpus.cloudMint flag ever gets one.
 */
function cloudMintFor(consent, twinId, role) {
  if (!consent) return null;
  return cloudMintProvider(consent, { twinId, role });
}

function validateAliasesLoose(value, character) {
  try {
    return validateAliases(value, [character]);
  } catch {
    return [character];
  }
}

async function readDraftSources(draftId) {
  const dir = path.join(draftDir(draftId), "sources");
  let names = [];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith(".txt")).sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));
  } catch {
    return [];
  }
  const sources = [];
  for (const name of names) sources.push({ name, text: await readFile(path.join(dir, name), "utf8") });
  return sources;
}

function draftDir(draftId) {
  if (!DRAFT_ID_PATTERN.test(draftId || "")) throw apiError("Unknown draft", 404);
  return path.join(DRAFTS_DIR, draftId);
}

async function readDraft(draftId) {
  const dir = draftDir(draftId);
  let state;
  try {
    state = JSON.parse(await readFile(path.join(dir, "state.json"), "utf8"));
  } catch {
    throw apiError("Unknown draft", 404);
  }
  const artifacts = {};
  const raws = {};
  for (const [step, fileName] of Object.entries(ARTIFACT_FILES)) {
    try {
      const text = await readFile(path.join(dir, fileName), "utf8");
      artifacts[step] = fileName.endsWith(".json") ? JSON.parse(text) : text;
    } catch {
      // Not produced yet, or unparseable — check for a raw fallback.
    }
    try {
      raws[step] = await readFile(path.join(dir, `${step}.raw.txt`), "utf8");
    } catch {
      // No raw saved.
    }
  }
  return { ...state, artifacts, raws };
}

async function writeArtifact(draftId, step, content) {
  const dir = draftDir(draftId);
  const fileName = ARTIFACT_FILES[step];
  const text = fileName.endsWith(".json") ? JSON.stringify(content, null, 2) + "\n" : String(content);
  await writeFile(path.join(dir, fileName), text, "utf8");
}

async function updateState(draftId, patch) {
  const dir = draftDir(draftId);
  const state = JSON.parse(await readFile(path.join(dir, "state.json"), "utf8"));
  const next = { ...state, ...patch, updatedAt: new Date().toISOString() };
  await writeFile(path.join(dir, "state.json"), JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

function validateShape(step, artifact, draft = {}) {
  const warnings = [];
  const expectKeys = (keys) => {
    for (const key of keys) {
      if (artifact == null || artifact[key] === undefined) warnings.push(`Missing "${key}"`);
    }
  };
  switch (step) {
    case "outline":
      expectKeys(
        draft.mode === "twin"
          ? ["name", "role", "setting", "lifeChronology", "relationships", "voiceRegister", "knows", "doesNotKnow", "ambiguities"]
          : draft.mode === "native"
            ? ["name", "role", "setting", "personalHistory", "voiceRegister", "centralWound", "ambiguities"]
            : ["era", "setting", "plotAsExperienced", "relationships", "voiceRegister", "centralWound", "ambiguities"],
      );
      break;
    case "manifest":
      expectKeys(["id", "displayName", "shortName", "source", "description", "invitation", "accent"]);
      if (artifact?.id && !SLUG_PATTERN.test(artifact.id)) warnings.push(`"id" is not a valid slug`);
      break;
    case "psyche":
      expectKeys(["body", "formation", "temperament", "drives", "fears", "levers", "stances"]);
      break;
    case "anchor":
      expectKeys(["narrator", "trueChronologyInvariant", "invariants", "ambiguitiesInviolable"]);
      break;
    case "world":
      if (!Array.isArray(artifact?.entries) || !artifact.entries.length) warnings.push("No world entries");
      break;
    case "variables":
      if (!Array.isArray(artifact?.variables) || !artifact.variables.length) warnings.push("No variables");
      break;
    case "scenarios":
      if (!Array.isArray(artifact?.scenarios)) warnings.push("No scenarios array");
      break;
    default:
      break;
  }
  return warnings;
}

export async function handleStartDraft(req, res) {
  noStore(res);
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    // mode "canon": a character from a book (today's path).
    // mode "native": an ORIGINAL character minted into a shared world.
    // mode "twin": a REAL person, captured from their own journal.
    const mode = body.mode === "native" ? "native" : body.mode === "twin" ? "twin" : "canon";
    let book = typeof body.book === "string" ? body.book.trim() : "";
    let character = typeof body.character === "string" ? body.character.trim() : "";
    let worldId = typeof body.worldId === "string" && /^[a-z0-9][a-z0-9-]*$/.test(body.worldId) ? body.worldId : "";
    const role = typeof body.role === "string" ? body.role.trim().slice(0, 1500) : "";
    let twin = null;
    if (mode === "twin") {
      const twinId = typeof body.twinId === "string" && TWIN_ID_PATTERN.test(body.twinId) ? body.twinId : "";
      if (!twinId) throw apiError("A twin id is required", 400);
      const consent = await readConsent(twinId);
      if (!consent) throw apiError("This twin has no consent record", 400);
      const index = await readIndex(twinId);
      if (!index.entries.length) throw apiError("The journal is empty — answer some questions first", 400);
      // The twin's life-world, when it has been built.
      if (!worldId && (await getWorldOrNull(`${twinId}-life`))) worldId = `${twinId}-life`;
      character = consent.subject;
      book = `${consent.subject}'s own journal`;
      twin = {
        id: twinId,
        relation: consent.relation,
        noGo: consent.noGo,
        uncoveredAreas: Object.entries(index.coverage || {}).filter(([, c]) => !c.answered).map(([area]) => area),
        entries: index.entries.length,
      };
    } else if (mode === "native") {
      if (!worldId) throw apiError("Choose a world for the native character", 400);
      const world = await getWorldOrNull(worldId);
      if (!world) throw apiError("Unknown world", 404);
      book = world.name;
      if (!character) character = role ? role.split(/[.;\n]/)[0].trim().slice(0, 60) || "a native" : "a native";
    } else if (!book || !character) {
      throw apiError("A book and a character are required", 400);
    }
    const engineId = typeof body.engineId === "string" && body.engineId ? body.engineId : "";
    if (engineId && !(await getEngineTemplate(engineId))) throw apiError("Unknown engine", 400);

    const draftId = randomUUID();
    const dir = path.join(DRAFTS_DIR, draftId);
    await mkdir(dir, { recursive: true });
    let sourceNames = [];
    let sourceAliases = [];
    if (Array.isArray(body.sources) && body.sources.length) {
      const sources = validateSources(body.sources);
      await mkdir(path.join(dir, "sources"), { recursive: true });
      for (let i = 0; i < sources.length; i++) {
        await writeFile(path.join(dir, "sources", `${i}.txt`), sources[i].text, "utf8");
      }
      sourceNames = sources.map((source) => source.name);
      // Per-source aliases: each text may describe a DIFFERENT person who is
      // being blended into this one character.
      sourceAliases = sources.map((_, i) => {
        const raw = body.sources[i]?.aliases;
        try {
          return Array.isArray(raw) && raw.length ? validateAliases(raw, []) : [];
        } catch {
          return [];
        }
      });
    }
    const blend = sourceAliases.filter((list) => list.length).length > 1;
    const state = {
      id: draftId,
      mode,
      book,
      character,
      worldId,
      role,
      engineId,
      twin,
      notes: typeof body.notes === "string" ? body.notes.trim() : "",
      aliases: validateAliasesLoose(body.aliases, character),
      sourceAliases,
      blend,
      narrator: typeof body.narrator === "string" ? body.narrator.trim().slice(0, 80) : "",
      sourceNames,
      completed: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await writeFile(path.join(dir, "state.json"), JSON.stringify(state, null, 2) + "\n", "utf8");
    res.status(200).json({ draft: { ...state, artifacts: {}, raws: {} }, steps: stepsFor(state) });
  } catch (error) {
    sendApiError(res, error, "Unable to start the draft");
  }
}

export async function handleListDrafts(req, res) {
  noStore(res);
  try {
    let entries = [];
    try {
      entries = await readdir(DRAFTS_DIR);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const drafts = [];
    for (const entry of entries) {
      try {
        const state = JSON.parse(await readFile(path.join(DRAFTS_DIR, entry, "state.json"), "utf8"));
        drafts.push(state);
      } catch {
        // Skip malformed drafts.
      }
    }
    drafts.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    res.status(200).json({ drafts, steps: STEP_ORDER, engines: await listEngineTemplates() });
  } catch (error) {
    sendApiError(res, error, "Unable to list drafts");
  }
}

export async function handleGetDraft(req, res) {
  noStore(res);
  try {
    const draft = await readDraft(req.params.draftId);
    res.status(200).json({ draft, steps: stepsFor(draft) });
  } catch (error) {
    sendApiError(res, error, "Unable to load the draft");
  }
}

export async function handleRunStep(req, res) {
  noStore(res);
  try {
    const draft = await readDraft(req.params.draftId);
    const step = typeof req.body?.step === "string" ? req.body.step : "";

    if (step === "evidence") {
      const settings = await getSettings();
      let artifact;
      if (draft.mode === "twin") {
        // The journal is the source: every entry is the subject's own words.
        const { sources, entryIds } = await journalScanSources(draft.twin.id);
        if (!sources.length) throw apiError("The journal has no free-text answers to scan yet", 400);
        const scanConsent = await readConsent(draft.twin.id);
        // The evidence scan reads the journal: a scan seat, not the twin's voice.
        // An owner-set cloudMint flag routes it to that one model; otherwise
        // the local provider resolves exactly as before.
        const cloud = cloudMintFor(scanConsent, draft.twin.id, "scan");
        const provider = assertSeatAllowed(scanConsent, "scan", cloud || await resolveActive(settings, "voice", { requireLocal: twinRequiresLocal(scanConsent) }));
        const { dossier } = await runWithTrace({ private: true }, () => scanSources({
          ...(cloud ? { synthesize: false, batchCache: scanBatchCache(draft.twin.id, cloud.model, draft.character) } : {}),
          provider,
          characterName: draft.character,
          book: draft.book,
          aliases: [draft.character, draft.character.split(/\s+/)[0]].filter((a, i, arr) => a && arr.indexOf(a) === i),
          sources,
          existingPsyche: null,
          onProgress: (p) => { if (process.env.DEBUG_PROMPT === "1") console.log("[evidence]", JSON.stringify(p)); },
        }));
        await markScanned(draft.twin.id, entryIds);
        artifact = dossier;
      } else {
        const sources = await readDraftSources(draft.id);
        if (!sources.length) {
          artifact = { skipped: true, evidence: [], quotes: [], sources: [] };
        } else {
          const provider = await resolveActive(settings);
          const { dossier } = await scanSources({
            provider,
            characterName: draft.character,
            book: draft.book,
            aliases: draft.aliases?.length ? draft.aliases : [draft.character],
            narrator: draft.narrator || "",
            // Per-source aliases let several texts about DIFFERENT people blend
            // into one dossier.
            sources: sources.map((source, i) => ({ name: draft.sourceNames?.[i] || source.name, text: source.text, aliases: draft.sourceAliases?.[i]?.length ? draft.sourceAliases[i] : undefined })),
            existingPsyche: null,
            onProgress: (p) => { if (process.env.DEBUG_PROMPT === "1") console.log("[evidence]", JSON.stringify(p)); },
          });
          artifact = dossier;
        }
      }
      await writeArtifact(draft.id, step, artifact);
      const completed = [...new Set([...draft.completed, step])];
      await updateState(draft.id, { completed });
      const warnings = artifact.skipped ? ["No source texts were attached; later steps draft from the model's memory of the book."] : (artifact.evidence.length ? [] : ["The scan found no evidence about this character — check the name/aliases against the text."]);
      res.status(200).json({ step, artifact: { ...artifact, evidence: (artifact.evidence || []).slice(0, 300) }, raw: "", warnings, repaired: false });
      return;
    }

    const definition = STEPS[step];
    if (!definition) throw apiError("Unknown step", 400);
    if (step === "engine" && !draft.engineId) throw apiError("This draft has no engine", 400);

    const settings = await getSettings();
    // A twin's data stays local unless its consent record opts in; and none
    // of its wizard calls are ever teed to the flywheel.
    const twinConsent = draft.mode === "twin" ? await readConsent(draft.twin.id) : null;
    // An owner-set cloudMint flag routes the steps to that one model (and
    // gives them the full evidence digest); otherwise nothing changes.
    const cloud = draft.mode === "twin" ? cloudMintFor(twinConsent, draft.twin.id, "mint") : null;
    const provider = assertSeatAllowed(twinConsent, "mint", cloud || await resolveActive(settings, "voice", draft.mode === "twin" ? { requireLocal: twinRequiresLocal(twinConsent) } : undefined));
    const enriched = await enrichDraft(draft);
    if (cloud) enriched.fullEvidenceDigest = true;
    const { system, user } = definition.prompt(enriched);

    const raw = await runWithTrace({ private: draft.mode === "twin" }, () => modelCall({
      tag: "wizard-step",
      provider,
      system,
      messages: [{ role: "user", content: user }],
      temperature: 0.7,
      maxTokens: definition.maxTokens,
      responseFormat: definition.produces === "json" ? { type: "json_object" } : undefined,
    }, { floor: "step", label: `step ${step}` }));

    const dir = draftDir(draft.id);
    await writeFile(path.join(dir, `${step}.raw.txt`), raw, "utf8");

    let artifact = null;
    let warnings = [];
    let repaired = false;

    if (definition.produces === "json") {
      const result = await parseWithRepair({ raw, provider, label: `step ${step} repair` });
      artifact = result.parsed;
      repaired = result.repaired;
      if (artifact === null) {
        warnings.push("The model's JSON could not be parsed, even after a repair attempt. Edit the raw text by hand.");
      }
    } else {
      artifact = raw.replace(/^```(?:markdown)?\s*\n?/, "").replace(/\n?```\s*$/, "");
    }

    if (artifact !== null) {
      // Post-processing per step.
      // A native character is unnamed until the outline names them.
      if (step === "outline" && draft.mode === "native" && typeof artifact.name === "string" && artifact.name.trim()) {
        await updateState(draft.id, { character: artifact.name.trim().slice(0, 80) });
      }
      if (step === "variables" && Array.isArray(artifact.variables)) {
        const shortName = draft.artifacts.manifest?.shortName || draft.character;
        const generatedIds = new Set(artifact.variables.map((v) => v.id));
        // A real person is neither fictional nor from another era: twins get
        // only the scene variables.
        const standard = standardVariables(shortName).filter((v) => draft.mode !== "twin" || v.category === "scene");
        artifact.variables = [
          ...artifact.variables,
          ...standard.filter((v) => !generatedIds.has(v.id)),
        ];
      }
      warnings = [...warnings, ...validateShape(step, artifact, draft)];
      await writeArtifact(draft.id, step, artifact);
      const completed = [...new Set([...draft.completed, step])];
      await updateState(draft.id, { completed });
    }

    res.status(200).json({ step, artifact, raw, warnings, repaired, provider: { kind: provider.kind, model: provider.model } });
  } catch (error) {
    sendApiError(res, error, "The draft step failed");
  }
}

export async function handleSaveArtifact(req, res) {
  noStore(res);
  try {
    const draft = await readDraft(req.params.draftId);
    const step = typeof req.body?.step === "string" ? req.body.step : "";
    if (!ARTIFACT_FILES[step]) throw apiError("Unknown step", 400);
    const content = req.body?.content;
    if (content === undefined) throw apiError("Missing content", 400);
    await writeArtifact(draft.id, step, content);
    const completed = [...new Set([...draft.completed, step])];
    await updateState(draft.id, { completed });
    res.status(200).json({ ok: true, warnings: validateShape(step, content) });
  } catch (error) {
    sendApiError(res, error, "Unable to save the edit");
  }
}

export async function handleCommitDraft(req, res) {
  noStore(res);
  try {
    const draft = await readDraft(req.params.draftId);
    const { manifest, persona, psyche, anchor, world, variables, scenarios, evidence, engine } = draft.artifacts;
    const missing = ["manifest", "persona", "anchor", "world", "variables"].filter((step) => !draft.artifacts[step]);
    if (missing.length) throw apiError(`The draft is incomplete: missing ${missing.join(", ")}`, 400);

    // A twin commits into its own journal directory, and may be re-minted.
    const requestedId = draft.mode === "twin" ? draft.twin.id : typeof req.body?.id === "string" ? req.body.id : manifest.id;
    if (!SLUG_PATTERN.test(requestedId || "")) throw apiError("The character id must be a lowercase slug", 400);
    const existing = await listCharacterIds();
    if (existing.includes(requestedId) && draft.mode !== "twin") {
      throw apiError(`A character named "${requestedId}" already exists. Choose another id.`, 409);
    }
    const consent = draft.mode === "twin" ? await readConsent(requestedId) : null;
    if (draft.mode === "twin" && !consent) throw apiError("This twin has no consent record; it cannot be minted", 400);

    const targetDir = path.join(process.cwd(), "characters", requestedId);
    if (!path.resolve(targetDir).startsWith(path.join(process.cwd(), "characters") + path.sep)) {
      throw apiError("Invalid character id", 400);
    }

    const finalManifest = {
      ...manifest,
      id: requestedId,
      formatVersion: 2,
      minContextTokens: manifest.minContextTokens || 6000,
      ...(draft.mode === "native" && draft.worldId ? { worldId: draft.worldId, kind: manifest.kind || "original" } : {}),
      ...(draft.mode === "twin"
        ? {
            kind: "twin",
            sourceStatus: "private",
            ...(draft.worldId ? { worldId: draft.worldId } : {}),
            twin: { subject: consent.subject, relation: consent.relation, allowScenes: true, mintedAt: new Date().toISOString(), entries: draft.twin.entries },
          }
        : {}),
      ...(draft.blend ? { blendedFrom: draft.sourceNames } : {}),
    };

    await mkdir(targetDir, { recursive: true });
    const writeJson = (name, value) => writeFile(path.join(targetDir, name), JSON.stringify(value, null, 2) + "\n", "utf8");
    await writeJson("manifest.json", finalManifest);
    await writeFile(path.join(targetDir, "prompt.md"), String(persona).trim() + "\n", "utf8");
    await writeJson("anchor.json", anchor);
    if (psyche) await writeJson("psyche.json", psyche);
    if (evidence && !evidence.skipped && Array.isArray(evidence.evidence) && evidence.evidence.length) {
      await writeJson("dossier.json", { formatVersion: 1, character: manifest.displayName, ...evidence });
    }
    await writeJson("world.json", world);
    await writeJson("variables.json", variables);
    if (engine && typeof engine === "object") await writeJson("engine.json", { formatVersion: 1, templateId: draft.engineId || null, ...engine });

    if (Array.isArray(scenarios?.scenarios) && scenarios.scenarios.length) {
      await mkdir(path.join(targetDir, "scenarios"), { recursive: true });
      const now = new Date().toISOString();
      for (const scenario of scenarios.scenarios) {
        const slug = SLUG_PATTERN.test(scenario.id || "") ? scenario.id : null;
        if (!slug) continue;
        await writeFile(
          path.join(targetDir, "scenarios", `${slug}.json`),
          JSON.stringify({ formatVersion: 2, createdAt: now, updatedAt: now, sceneNote: "", openingBeat: "", description: "", ...scenario }, null, 2) + "\n",
          "utf8",
        );
      }
    }

    await rm(draftDir(draft.id), { recursive: true, force: true });
    res.status(200).json({ id: requestedId });
  } catch (error) {
    sendApiError(res, error, "Unable to save the character");
  }
}

export async function handleDeleteDraft(req, res) {
  noStore(res);
  try {
    await rm(draftDir(req.params.draftId), { recursive: true, force: true });
    res.status(200).json({ ok: true });
  } catch (error) {
    sendApiError(res, error, "Unable to delete the draft");
  }
}
