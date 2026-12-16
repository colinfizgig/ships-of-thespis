import { noStore, sendApiError } from "../lib/http.js";
import { getSettings, updateSettings } from "../lib/settings.js";

const MASK = "__set__";

export function publicSettings(settings) {
  // Never expose a stored API key to the browser: the custom provider's and
  // the utility seat's are masked; the Anthropic key is never stored at all
  // (it comes from the server's environment), so any key-like field that
  // reached the anthropic block is dropped.
  const { custom, utility, anthropic, ...rest } = settings;
  const out = { ...rest, custom: { ...custom, apiKey: custom?.apiKey ? MASK : "" } };
  if (utility) out.utility = { ...utility, apiKey: utility.apiKey ? MASK : "" };
  if (anthropic) {
    const { apiKey: _apiKey, ...safe } = anthropic;
    out.anthropic = safe;
  }
  return out;
}

/** The patch a settings PUT may write: masked placeholders and Anthropic keys removed. */
export function sanitizePatch(body) {
  const patch = body && typeof body === "object" ? { ...body } : {};
  // Ignore the masked key placeholder so a settings round-trip never clobbers the real key.
  if (patch.custom && typeof patch.custom === "object") {
    patch.custom = { ...patch.custom };
    if (patch.custom.apiKey === MASK) delete patch.custom.apiKey;
  }
  if (patch.utility && typeof patch.utility === "object") {
    patch.utility = { ...patch.utility };
    if (patch.utility.apiKey === MASK) delete patch.utility.apiKey;
  }
  // The Anthropic key lives only in the server's environment: never written here.
  if (patch.anthropic && typeof patch.anthropic === "object") {
    const { apiKey: _apiKey, ...rest } = patch.anthropic;
    patch.anthropic = rest;
  }
  return patch;
}

export async function handleGetSettings(req, res) {
  noStore(res);
  try {
    res.status(200).json({ settings: publicSettings(await getSettings()) });
  } catch (error) {
    sendApiError(res, error, "Unable to read settings");
  }
}

export async function handleUpdateSettings(req, res) {
  noStore(res);
  try {
    const next = await updateSettings(sanitizePatch(req.body));
    res.status(200).json({ settings: publicSettings(next) });
  } catch (error) {
    sendApiError(res, error, "Unable to update settings");
  }
}
