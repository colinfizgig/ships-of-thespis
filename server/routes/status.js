import { noStore, sendApiError } from "../lib/http.js";
import { discoverLocal, listRemoteModels, loadedModels, resolveActive } from "../lib/providers.js";
import { resolveEmbedder } from "../lib/retrieval.js";
import { getSettings } from "../lib/settings.js";

function summarize(provider) {
  return provider
    ? { kind: provider.kind, model: provider.model, contextTokens: provider.contextTokens, baseUrl: provider.kind === "custom" ? provider.baseUrl : undefined }
    : null;
}

export async function handleStatus(req, res) {
  noStore(res);
  try {
    const settings = await getSettings();
    const force = req.query?.refresh === "1";
    const discovered = await discoverLocal({ force });

    let active = null;
    try {
      active = summarize(await resolveActive(settings, "voice"));
    } catch {
      // No provider available; active stays null.
    }
    let utility = null;
    let utilityError = null;
    if (settings.utility?.enabled) {
      try {
        utility = summarize(await resolveActive(settings, "utility"));
      } catch (error) {
        utilityError = error.message;
      }
    }

    let embedder = null;
    try {
      embedder = (await resolveEmbedder(settings))?.id || null;
    } catch {
      // Retrieval simply stays off.
    }

    res.status(200).json({
      retrieval: { enabled: settings.retrieval?.enabled !== false, embedder },
      local: discovered.length
        ? {
            available: true,
            kind: discovered[0].kind,
            baseUrl: discovered[0].baseUrl,
            models: discovered[0].models,
            all: discovered.map(({ kind, baseUrl, models }) => ({ kind, baseUrl, models })),
          }
        : { available: false, models: [] },
      cloud: { available: Boolean(process.env.OPENAI_API_KEY) },
      // Whether the server's environment holds an Anthropic key (never the key).
      anthropic: { available: Boolean(process.env.ANTHROPIC_API_KEY) },
      provider: settings.provider,
      active,
      // Model routing: what the utility calls go to (null = same as voice).
      utility,
      utilityError,
      routing: Boolean(settings.utility?.enabled),
      loaded: await loadedModels(),
    });
  } catch (error) {
    sendApiError(res, error, "Unable to read status");
  }
}

// GET /api/providers/models?baseUrl=…&apiKey=… — models at a remote server.
export async function handleRemoteModels(req, res) {
  noStore(res);
  try {
    const baseUrl = typeof req.query?.baseUrl === "string" ? req.query.baseUrl : "";
    const apiKey = typeof req.query?.apiKey === "string" ? req.query.apiKey : "";
    res.status(200).json(await listRemoteModels(baseUrl, apiKey));
  } catch (error) {
    res.status(502).json({ error: error.message || "Could not reach that server", models: [] });
  }
}
