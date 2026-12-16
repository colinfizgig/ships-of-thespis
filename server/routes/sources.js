import { copyFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValidCharacterId, getFigure } from "../lib/characters.js";
import { apiError, noStore, sendApiError } from "../lib/http.js";
import { resolveActive } from "../lib/providers.js";
import { getSettings } from "../lib/settings.js";
import { scanSources } from "../lib/textscan.js";
import { assertSeatAllowed, readConsent } from "../lib/twin/consent.js";

const MAX_TOTAL_CHARS = 6_000_000; // ~6 MB of text across files

function sendEvent(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

export function validateSources(value) {
  if (!Array.isArray(value) || !value.length) throw apiError("At least one text file is required", 400);
  let total = 0;
  const sources = value.map((entry) => {
    const name = typeof entry?.name === "string" ? entry.name.slice(0, 120) : "text";
    const text = typeof entry?.text === "string" ? entry.text : "";
    if (!text.trim()) throw apiError(`"${name}" is empty`, 400);
    total += text.length;
    return { name, text };
  });
  if (total > MAX_TOTAL_CHARS) throw apiError("The texts are too large (limit ~6 MB combined)", 413);
  return sources;
}

export function validateAliases(value, fallback = []) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const aliases = [...new Set([...list, ...fallback].map((a) => String(a || "").trim()).filter((a) => a.length >= 2))];
  if (!aliases.length) throw apiError("At least one name or alias is required", 400);
  return aliases.slice(0, 20);
}

// POST /api/characters/:id/sources/scan  → SSE progress, then result.
export async function handleScanSources(req, res) {
  noStore(res);
  let streaming = false;
  try {
    const figure = await getFigure(req.params.id);
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const sources = validateSources(body.sources);
    const aliases = validateAliases(body.aliases, [figure.manifest.displayName, figure.manifest.shortName]);
    const settings = await getSettings();
    // Scanning sources for an in-copyright twin is a corpus seat: local only.
    const provider = assertSeatAllowed(await readConsent(req.params.id), "scan", await resolveActive(settings));

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    streaming = true;
    const abort = new AbortController();
    res.on("close", () => abort.abort());

    const { dossier, psyche } = await scanSources({
      provider,
      characterName: figure.manifest.displayName || figure.id,
      book: figure.manifest.source,
      aliases,
      sources,
      existingPsyche: figure.psyche,
      mode: body.mode === "refine" ? "refine" : "rebuild",
      narrator: typeof body.narrator === "string" ? body.narrator.trim().slice(0, 80) : "",
      onProgress: (progress) => sendEvent(res, { type: "progress", ...progress }),
      signal: abort.signal,
    });

    const dir = assertValidCharacterId(figure.id);
    await writeFile(path.join(dir, "dossier.json"), JSON.stringify(dossier, null, 2) + "\n", "utf8");
    sendEvent(res, { type: "done", dossier: { ...dossier, evidence: dossier.evidence.slice(0, 400) }, psyche });
    res.end();
  } catch (error) {
    if (!streaming) {
      sendApiError(res, error, "The scan could not run");
      return;
    }
    console.error(error);
    sendEvent(res, { type: "error", error: error?.statusCode && error.statusCode < 500 ? error.message : "The scan failed" });
    res.end();
  }
}

// PUT /api/characters/:id/psyche  → replaces psyche.json (keeps a backup).
export async function handleSavePsyche(req, res) {
  noStore(res);
  try {
    const dir = assertValidCharacterId(req.params.id);
    const psyche = req.body?.psyche;
    if (!psyche || typeof psyche !== "object") throw apiError("A psyche object is required", 400);
    const target = path.join(dir, "psyche.json");
    try {
      await copyFile(target, path.join(dir, "psyche.prev.json"));
    } catch {
      // No previous psyche.
    }
    await writeFile(target, JSON.stringify({ formatVersion: 2, ...psyche }, null, 2) + "\n", "utf8");
    res.status(200).json({ ok: true });
  } catch (error) {
    sendApiError(res, error, "Unable to save the psyche");
  }
}

// GET /api/characters/:id/dossier
export async function handleGetDossier(req, res) {
  noStore(res);
  try {
    const dir = assertValidCharacterId(req.params.id);
    try {
      const dossier = JSON.parse(await readFile(path.join(dir, "dossier.json"), "utf8"));
      res.status(200).json({ dossier });
    } catch (error) {
      if (error?.code === "ENOENT") {
        res.status(200).json({ dossier: null });
        return;
      }
      throw error;
    }
  } catch (error) {
    sendApiError(res, error, "Unable to load the dossier");
  }
}
