import { apiError, noStore, sendApiError } from "../lib/http.js";
import { resolveActive } from "../lib/providers.js";
import { getSettings } from "../lib/settings.js";
import { buildWorld, fetchWikipedia, getWorld, listWorlds, saveWorld, slugify, trashWorld } from "../lib/worlds.js";
import { validateSources } from "./sources.js";

export async function handleListWorlds(req, res) {
  noStore(res);
  try {
    res.status(200).json({ worlds: await listWorlds() });
  } catch (error) {
    sendApiError(res, error, "Unable to list worlds");
  }
}

export async function handleGetWorld(req, res) {
  noStore(res);
  try {
    res.status(200).json({ world: await getWorld(req.params.id) });
  } catch (error) {
    sendApiError(res, error?.code === "ENOENT" ? apiError("Unknown world", 404) : error, "Unable to load the world");
  }
}

export async function handleSaveWorld(req, res) {
  noStore(res);
  try {
    const world = req.body?.world;
    if (!world || typeof world !== "object" || typeof world.name !== "string" || !world.name.trim()) throw apiError("A world needs a name", 400);
    const id = typeof world.id === "string" && world.id ? world.id : slugify(world.name);
    const saved = await saveWorld({ ...world, id, name: world.name.trim().slice(0, 80), updatedAt: new Date().toISOString() });
    res.status(200).json({ world: saved });
  } catch (error) {
    sendApiError(res, error, "Unable to save the world");
  }
}

export async function handleDeleteWorld(req, res) {
  noStore(res);
  try {
    await trashWorld(req.params.id);
    res.status(200).json({ ok: true });
  } catch (error) {
    sendApiError(res, error, "Unable to delete the world");
  }
}

// POST /api/worlds/wikipedia { title } → { title, text, url }
export async function handleFetchWikipedia(req, res) {
  noStore(res);
  try {
    const title = typeof req.body?.title === "string" ? req.body.title : "";
    res.status(200).json(await fetchWikipedia(title));
  } catch (error) {
    sendApiError(res, apiError(error.message || "Unable to fetch the article", 502), "Unable to fetch the article");
  }
}

// POST /api/worlds/build — SSE progress; ends with { type: "done", world }.
// Does NOT save; the client reviews and then PUTs.
export async function handleBuildWorld(req, res) {
  noStore(res);
  let streaming = false;
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    if (!name) throw apiError("Name the world first", 400);
    const sources = validateSources(body.sources || []).map((source, i) => ({ ...source, kind: body.sources?.[i]?.kind || "text" }));
    if (!sources.length) throw apiError("Add at least one source text", 400);
    const settings = await getSettings();
    const provider = await resolveActive(settings, "voice");

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    streaming = true;
    const send = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    const world = await buildWorld({
      provider,
      name,
      sources,
      operatorNotes: typeof body.notes === "string" ? body.notes.slice(0, 2000) : "",
      onProgress: (progress) => send({ type: "progress", ...progress }),
      signal: abort.signal,
    });
    send({ type: "done", world });
    res.end();
  } catch (error) {
    if (!streaming) {
      sendApiError(res, error, "Unable to build the world");
      return;
    }
    if (error?.name !== "AbortError") res.write(`data: ${JSON.stringify({ type: "error", error: error.message || "Unable to build the world" })}\n\n`);
    res.end();
  }
}
