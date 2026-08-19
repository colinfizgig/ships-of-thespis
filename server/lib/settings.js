import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), "data");
const SETTINGS_PATH = path.join(DATA_DIR, "settings.json");

const DEFAULT_SETTINGS = {
  formatVersion: 1,
  // auto: prefer a discovered local server, fall back to OpenAI cloud if a key exists.
  provider: "auto", // auto | ollama | lmstudio | custom | openai
  local: { baseUrl: "", model: "", contextTokens: 8192 },
  custom: { baseUrl: "", apiKey: "", model: "", contextTokens: 8192 },
  openai: { model: "", contextTokens: 100000 },
  generation: { temperature: 0.8, maxTokens: 900 },
  // Model routing. The settings above pick the VOICE model (character lines).
  // When utility.enabled, everything structural — director/appraisal, review,
  // ledger, memory & growth distillation — goes to this second provider
  // instead: a small fast local model, the cloud, or a server on another
  // machine (provider "custom" + baseUrl).
  utility: { enabled: false, provider: "auto", model: "", contextTokens: 8192, baseUrl: "", apiKey: "" },
};

function mergeSettings(base, patch) {
  const merged = { ...base };
  for (const [key, value] of Object.entries(patch || {})) {
    if (value && typeof value === "object" && !Array.isArray(value) && typeof base[key] === "object") {
      merged[key] = { ...base[key], ...value };
    } else if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged;
}

export async function getSettings() {
  try {
    const parsed = JSON.parse(await readFile(SETTINGS_PATH, "utf8"));
    return mergeSettings(DEFAULT_SETTINGS, parsed);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function updateSettings(patch) {
  const current = await getSettings();
  const next = mergeSettings(current, patch);
  next.formatVersion = 1;
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(SETTINGS_PATH, JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}
