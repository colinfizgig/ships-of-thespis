import { noStore, sendApiError } from "../lib/http.js";
import { getSettings, updateSettings } from "../lib/settings.js";

function publicSettings(settings) {
  // Never expose the custom provider's API key to the browser.
  const { custom, ...rest } = settings;
  return {
    ...rest,
    custom: { ...custom, apiKey: custom?.apiKey ? "__set__" : "" },
  };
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
    const patch = req.body && typeof req.body === "object" ? req.body : {};
    // Ignore the masked key placeholder so a settings round-trip never clobbers the real key.
    if (patch.custom?.apiKey === "__set__") delete patch.custom.apiKey;
    const next = await updateSettings(patch);
    res.status(200).json({ settings: publicSettings(next) });
  } catch (error) {
    sendApiError(res, error, "Unable to update settings");
  }
}
