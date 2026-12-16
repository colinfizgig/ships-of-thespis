import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { apiError, noStore, sendApiError } from "../lib/http.js";

const SESSIONS_DIR = path.join(process.cwd(), "data", "sessions");
const SESSION_ID_PATTERN = /^[a-f0-9-]{8,64}$/;

// A reply's source attribution (server/lib/attribution.js) is saved with it,
// within a size guard; anything malformed or oversized is dropped, and the
// client recomputes it lazily from the attribution route.
export const MAX_ATTRIBUTION_CHARS = 64_000;
export function keepAttribution(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (value.v !== 1 || typeof value.textHash !== "string" || !Array.isArray(value.spans)) return false;
  try {
    return JSON.stringify(value).length <= MAX_ATTRIBUTION_CHARS;
  } catch {
    return false;
  }
}

function sessionPath(id) {
  if (!SESSION_ID_PATTERN.test(id || "")) throw apiError("Unknown session", 404);
  return path.join(SESSIONS_DIR, `${id}.json`);
}

export async function handleListSessions(req, res) {
  noStore(res);
  try {
    let files = [];
    try {
      files = (await readdir(SESSIONS_DIR)).filter((name) => name.endsWith(".json"));
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const characterId = typeof req.query?.characterId === "string" ? req.query.characterId : "";
    const sessions = [];
    for (const file of files) {
      try {
        const session = JSON.parse(await readFile(path.join(SESSIONS_DIR, file), "utf8"));
        if (characterId && session.characterId !== characterId) continue;
        // List view: metadata only, not the full transcript.
        sessions.push({
          id: session.id,
          characterId: session.characterId,
          title: session.title,
          messageCount: session.messages?.length || 0,
          divergences: Object.keys(session.scenarioSnapshot?.values || {}).length,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
        });
      } catch {
        console.error(`Skipping unreadable session ${file}`);
      }
    }
    sessions.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    res.status(200).json({ sessions });
  } catch (error) {
    sendApiError(res, error, "Unable to list sessions");
  }
}

export async function handleGetSession(req, res) {
  noStore(res);
  try {
    let session;
    try {
      session = JSON.parse(await readFile(sessionPath(req.params.id), "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") throw apiError("Unknown session", 404);
      throw error;
    }
    res.status(200).json({ session });
  } catch (error) {
    sendApiError(res, error, "Unable to load the session");
  }
}

export async function handleSaveSession(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const characterId = typeof body.characterId === "string" ? body.characterId : "";
    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (!characterId || !messages.length) throw apiError("A session needs a character and messages", 400);

    const target = sessionPath(id);
    let createdAt = new Date().toISOString();
    try {
      createdAt = JSON.parse(await readFile(target, "utf8")).createdAt || createdAt;
    } catch {
      // New session.
    }

    const firstUser = messages.find((message) => message.role === "user");
    const session = {
      formatVersion: 1,
      id,
      characterId,
      title: typeof body.title === "string" && body.title.trim()
        ? body.title.trim()
        : (firstUser?.text || "An encounter").slice(0, 64),
      provider: body.provider && typeof body.provider === "object" ? body.provider : null,
      scenarioSnapshot: body.scenarioSnapshot && typeof body.scenarioSnapshot === "object" ? body.scenarioSnapshot : { values: {} },
      messages: messages.map(({ role, text, speaker, speakerName, kind, interrupted, cutBy, attribution }) => ({
        role,
        text,
        ...(speaker ? { speaker } : {}),
        ...(speakerName ? { speakerName } : {}),
        ...(kind ? { kind } : {}),
        ...(interrupted === true ? { interrupted: true } : {}),
        ...(typeof cutBy === "string" && cutBy ? { cutBy } : {}),
        ...(role === "assistant" && keepAttribution(attribution) ? { attribution } : {}),
      })),
      createdAt,
      updatedAt: new Date().toISOString(),
    };

    await mkdir(SESSIONS_DIR, { recursive: true });
    await writeFile(target, JSON.stringify(session, null, 2) + "\n", "utf8");
    res.status(200).json({ ok: true });
  } catch (error) {
    sendApiError(res, error, "Unable to save the session");
  }
}

export async function handleDeleteSession(req, res) {
  noStore(res);
  try {
    await rm(sessionPath(req.params.id), { force: true });
    res.status(200).json({ ok: true });
  } catch (error) {
    sendApiError(res, error, "Unable to delete the session");
  }
}
