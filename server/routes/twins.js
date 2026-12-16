// Twin routes: consent, the journal, held-out items, the life-world, and the
// delete-everything switch. Every model call here runs local-only unless the
// twin's consent record opts in, and inside a private trace so the flywheel
// never tees it.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { apiError, noStore, sendApiError } from "../lib/http.js";
import { resolveActive } from "../lib/providers.js";
import { getSettings } from "../lib/settings.js";
import { runWithTrace } from "../lib/flywheel.js";
import { buildWorld, getWorldOrNull, saveWorld } from "../lib/worlds.js";
import { TWIN_ID_PATTERN, assertSeatAllowed, normalizeConsent, readConsent, requireConsent, twinDir, twinRequiresLocal, writeConsent } from "../lib/twin/consent.js";
import { addEntry, deleteEntry, editEntry, ensureJournal, listEntries, readIndex, recomputeCoverage } from "../lib/twin/journal.js";
import { bankForJournal, heldOutEligible } from "../lib/twin/bank.js";
import { ensureSplit, heldOutIds, readSplit, readWave, waveStatus, writeWave } from "../lib/twin/split.js";
import { LENSES, endInterview, getInterviewSession, interviewTurn, listInterviewSessions, startInterview } from "../lib/twin/interviewer.js";
import { readSpeechstyle, refreshSpeechstyle } from "../lib/twin/speechstyle.js";

const CHARACTERS_ROOT = path.join(process.cwd(), "characters");

async function mintedManifest(id) {
  try {
    return JSON.parse(await readFile(path.join(twinDir(id), "manifest.json"), "utf8"));
  } catch {
    return null;
  }
}

async function summary(id) {
  const consent = await readConsent(id);
  if (!consent) return null;
  const index = await readIndex(id);
  const manifest = await mintedManifest(id);
  return {
    id,
    subject: consent.subject,
    relation: consent.relation,
    cloudOptIn: consent.cloudOptIn,
    entries: index.entries.length,
    coverage: index.coverage || {},
    minted: Boolean(manifest),
    mintedAt: manifest?.twin?.mintedAt || null,
    specVersion: manifest?.twin?.specVersion || null,
    world: Boolean(await getWorldOrNull(`${id}-life`)),
    updatedAt: index.updatedAt || consent.updatedAt,
  };
}

/** Every twin = a characters/<id>/ directory with a consent record. */
export async function listTwinIds() {
  let names = [];
  try {
    names = await readdir(CHARACTERS_ROOT, { withFileTypes: true });
  } catch {
    return [];
  }
  const ids = [];
  for (const entry of names) {
    if (!entry.isDirectory() || !TWIN_ID_PATTERN.test(entry.name)) continue;
    if (await readConsent(entry.name)) ids.push(entry.name);
  }
  return ids.sort();
}

export async function handleListTwins(req, res) {
  noStore(res);
  try {
    const ids = await listTwinIds();
    const twins = (await Promise.all(ids.map(summary))).filter(Boolean);
    res.status(200).json({ twins });
  } catch (error) {
    sendApiError(res, error, "Unable to list twins");
  }
}

// POST /api/twins { id, subject, noGo[], cloudOptIn, relation }
export async function handleCreateTwin(req, res) {
  noStore(res);
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const id = typeof body.id === "string" ? body.id.trim().toLowerCase() : "";
    if (!TWIN_ID_PATTERN.test(id)) throw apiError("The twin id must be a short lowercase slug (letters, digits, dashes)", 400);
    if (await readConsent(id)) throw apiError(`A twin "${id}" already exists`, 409);
    if (await mintedManifest(id)) throw apiError(`A character "${id}" already exists. Choose another id.`, 409);
    const consent = normalizeConsent(body);
    await mkdir(twinDir(id), { recursive: true });
    await writeConsent(id, consent);
    await ensureJournal(id);
    // The held-out split is drawn once, now, before any answer exists.
    await ensureSplit(id);
    res.status(200).json({ twin: await summary(id) });
  } catch (error) {
    sendApiError(res, error, "Unable to create the twin");
  }
}

export async function handleGetTwin(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    const consent = await requireConsent(id);
    const held = await heldOutIds(id);
    const index = await readIndex(id);
    const split = await readSplit(id);
    const [w1, w2] = await Promise.all([readWave(id, 1), readWave(id, 2)]);
    res.status(200).json({
      twin: await summary(id),
      consent,
      index,
      bank: await bankForJournal(held),
      waves: waveStatus(split, w1, w2),
    });
  } catch (error) {
    sendApiError(res, error, "Unable to load the twin");
  }
}

export async function handleUpdateConsent(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    const existing = await requireConsent(id);
    const consent = await writeConsent(id, normalizeConsent(req.body || {}, existing));
    res.status(200).json({ consent });
  } catch (error) {
    sendApiError(res, error, "Unable to update consent");
  }
}

export async function handleListEntries(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    await requireConsent(id);
    res.status(200).json({ entries: await listEntries(id), index: await readIndex(id) });
  } catch (error) {
    sendApiError(res, error, "Unable to list entries");
  }
}

export async function handleAddEntry(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    await requireConsent(id);
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const result = await addEntry(id, body, await heldOutIds(id));
    if (result.entry.modality === "voice") void refreshSpeechstyle(id).catch(() => {});
    res.status(200).json(result);
  } catch (error) {
    sendApiError(res, error, "Unable to save the entry");
  }
}

// ---------------------------------------------------------------------------
// Voice: audio blobs live under data/twins/<id>/audio/ (gitignored, never
// scanned, never sent to any model — transcription happens in the browser).

const AUDIO_EXTENSIONS = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/wav": "wav" };

function audioDir(id) {
  return path.join(process.cwd(), "data", "twins", id, "audio");
}

// POST /api/twins/:id/audio — raw audio body; returns the repo-relative path
// the journal entry records in its `audio` field.
export async function handleUploadAudio(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    await requireConsent(id);
    if (!Buffer.isBuffer(req.body) || req.body.length < 100) throw apiError("No audio received", 400);
    const type = String(req.headers["content-type"] || "").split(";")[0].trim();
    const extension = AUDIO_EXTENSIONS[type] || "webm";
    await mkdir(audioDir(id), { recursive: true });
    const name = `${randomUUID()}.${extension}`;
    await writeFile(path.join(audioDir(id), name), req.body);
    res.status(200).json({ path: `data/twins/${id}/audio/${name}`, bytes: req.body.length });
  } catch (error) {
    sendApiError(res, error, "Unable to store the audio");
  }
}

// GET /api/twins/:id/audio/:file — playback for the entry timeline.
export async function handleGetAudio(req, res) {
  try {
    const id = req.params.id;
    await requireConsent(id);
    const file = req.params.file;
    if (!/^[a-f0-9-]{8,64}\.(webm|ogg|m4a|wav)$/.test(file || "")) throw apiError("Unknown audio", 404);
    res.sendFile(path.join(audioDir(id), file), (error) => {
      if (error && !res.headersSent) sendApiError(res, apiError("Unknown audio", 404), "Unknown audio");
    });
  } catch (error) {
    sendApiError(res, error, "Unable to read the audio");
  }
}

// GET /api/twins/:id/speechstyle — the mechanical spoken-mannerism report.
export async function handleGetSpeechstyle(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    await requireConsent(id);
    res.status(200).json({ speechstyle: (await readSpeechstyle(id)) || (await refreshSpeechstyle(id)) });
  } catch (error) {
    sendApiError(res, error, "Unable to read the speech style");
  }
}

export async function handleEditEntry(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    await requireConsent(id);
    const result = await editEntry(id, req.params.entryId, req.body?.transcript);
    if (result.entry.modality === "voice") void refreshSpeechstyle(id).catch(() => {});
    res.status(200).json(result);
  } catch (error) {
    sendApiError(res, error, "Unable to edit the entry");
  }
}

export async function handleDeleteEntry(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    await requireConsent(id);
    const index = await deleteEntry(id, req.params.entryId, await heldOutIds(id));
    void refreshSpeechstyle(id).catch(() => {});
    res.status(200).json({ index });
  } catch (error) {
    sendApiError(res, error, "Unable to delete the entry");
  }
}

// GET /api/twins/:id/items — the held-out items for the subject to answer
// (wave 1 now, wave 2 after the gap). These answers never reach the model.
export async function handleGetItems(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    await requireConsent(id);
    const split = await ensureSplit(id);
    const eligible = await heldOutEligible();
    const items = eligible.filter((q) => split.heldOut.includes(q.id)).map((q) => ({ id: q.id, setId: q.setId, setTitle: q.setTitle, text: q.text, answerType: q.answerType, options: q.options || null }));
    const [w1, w2] = await Promise.all([readWave(id, 1), readWave(id, 2)]);
    res.status(200).json({ items, waves: waveStatus(split, w1, w2), answers: { 1: w1?.answers || {}, 2: w2?.answers || {} } });
  } catch (error) {
    sendApiError(res, error, "Unable to load the held-out items");
  }
}

export async function handleSaveWave(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    await requireConsent(id);
    const wave = Number(req.params.wave);
    const answers = req.body?.answers && typeof req.body.answers === "object" ? req.body.answers : {};
    const saved = await writeWave(id, wave, answers);
    res.status(200).json({ wave: saved });
  } catch (error) {
    sendApiError(res, error, "Unable to save the answers");
  }
}

// POST /api/twins/:id/world — build "the world of <name>'s life" from the
// journal's narrative sets, so the twin can be minted native to it.
export async function handleBuildLifeWorld(req, res) {
  noStore(res);
  let streaming = false;
  try {
    const id = req.params.id;
    const consent = await requireConsent(id);
    const entries = await listEntries(id);
    const narrative = entries.filter((e) => ["chapters", "scenes", "people", "ideology", "future"].includes(e.setId));
    if (narrative.length < 3) throw apiError("Answer a few life-chapter, scene, or people questions first — the world is built from them", 400);
    const settings = await getSettings();
    const provider = assertSeatAllowed(consent, "world", await resolveActive(settings, "voice", { requireLocal: twinRequiresLocal(consent) }));
    const name = `${consent.subject}'s life`;
    const sources = [{ name: "journal", kind: "text", text: narrative.map((e) => `${e.question ? `Q: ${e.question}\n` : ""}${e.transcript}`).join("\n\n") }];

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    streaming = true;
    const send = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    const world = await runWithTrace({ private: true }, () => buildWorld({
      provider,
      name,
      sources,
      operatorNotes: `This is the real, present-day world of a living person, ${consent.subject}, described in their own words. Era = today. Figures = the actual people in their life, as they describe them. Treat their account as authoritative; do not invent history, and do not mark facts they state as UNSURE.`,
      onProgress: (progress) => send({ type: "progress", ...progress }),
      signal: abort.signal,
    }));
    const saved = await saveWorld({ ...world, id: `${id}-life`, twinId: id, updatedAt: new Date().toISOString() });
    send({ type: "done", world: { id: saved.id, name: saved.name, description: saved.description, entries: (saved.entries || []).length } });
    res.end();
  } catch (error) {
    if (streaming) {
      res.write(`data: ${JSON.stringify({ type: "error", error: error.message })}\n\n`);
      res.end();
    } else {
      sendApiError(res, error, "Unable to build the life-world");
    }
  }
}

export async function handleStartInterview(req, res) {
  noStore(res);
  try {
    const result = await startInterview(req.params.id, req.body?.lens);
    res.status(200).json(result);
  } catch (error) {
    sendApiError(res, error, "Unable to start the interview");
  }
}

export async function handleListInterviewSessions(req, res) {
  noStore(res);
  try {
    res.status(200).json({ sessions: await listInterviewSessions(req.params.id) });
  } catch (error) {
    sendApiError(res, error, "Unable to list interview sessions");
  }
}

export async function handleGetInterviewSession(req, res) {
  noStore(res);
  try {
    res.status(200).json({ session: await getInterviewSession(req.params.id, req.params.sessionId) });
  } catch (error) {
    sendApiError(res, error, "Unable to load the interview session");
  }
}

export async function handleInterviewTurn(req, res) {
  noStore(res);
  try {
    const audio = typeof req.body?.audio === "string" ? req.body.audio : null;
    const asrModel = typeof req.body?.asrModel === "string" ? req.body.asrModel : null;
    const result = await interviewTurn(req.params.id, req.params.sessionId, req.body?.text, { audio, asrModel });
    if (audio) void refreshSpeechstyle(req.params.id).catch(() => {});
    res.status(200).json(result);
  } catch (error) {
    sendApiError(res, error, "The interviewer stumbled");
  }
}

export async function handleEndInterview(req, res) {
  noStore(res);
  try {
    const result = await endInterview(req.params.id, req.params.sessionId);
    res.status(200).json(result);
  } catch (error) {
    sendApiError(res, error, "Unable to end the interview");
  }
}

export function handleListLenses(req, res) {
  noStore(res);
  res.status(200).json({ lenses: Object.entries(LENSES).map(([id, l]) => ({ id, label: l.label, areas: l.areas })) });
}

// DELETE /api/twins/:id/everything { confirm: "<id>" } — the whole footprint.
export async function handleDeleteEverything(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    await requireConsent(id);
    if (req.body?.confirm !== id) throw apiError(`Type the twin id ("${id}") to confirm`, 400);
    await rm(twinDir(id), { recursive: true, force: true });
    await rm(path.join(process.cwd(), "data", "twins", id), { recursive: true, force: true });
    await rm(path.join(process.cwd(), "worlds", `${id}-life`), { recursive: true, force: true });
    for (const folder of ["memories", "inner", "drift"]) await rm(path.join(process.cwd(), "data", folder, `${id}.json`), { force: true });
    await rm(path.join(process.cwd(), "data", "eval", id), { recursive: true, force: true });
    for (const folder of ["index", "sessions"]) {
      const dir = path.join(process.cwd(), "data", folder);
      let names = [];
      try {
        names = await readdir(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        const file = path.join(dir, name);
        if (folder === "index" && name.startsWith(id)) await rm(file, { recursive: true, force: true });
        if (folder === "sessions") {
          try {
            const session = JSON.parse(await readFile(file, "utf8"));
            const ids = [session.characterId, ...(session.scenarioSnapshot?.cast || [])];
            if (ids.includes(id)) await rm(file, { force: true });
          } catch {
            // not a session file
          }
        }
      }
    }
    res.status(200).json({ ok: true });
  } catch (error) {
    sendApiError(res, error, "Unable to delete the twin");
  }
}

/** Recompute coverage (used after bank changes). */
export async function handleRecompute(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    await requireConsent(id);
    const index = await readIndex(id);
    index.coverage = await recomputeCoverage(index.entries, await heldOutIds(id));
    res.status(200).json({ coverage: index.coverage });
  } catch (error) {
    sendApiError(res, error, "Unable to recompute coverage");
  }
}
