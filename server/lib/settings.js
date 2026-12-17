import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), "data");
const SETTINGS_PATH = path.join(DATA_DIR, "settings.json");

const DEFAULT_SETTINGS = {
  formatVersion: 1,
  // auto: prefer a discovered local server, fall back to OpenAI cloud if a key exists.
  provider: "auto", // auto | ollama | lmstudio | custom | openai | anthropic
  local: { baseUrl: "", model: "", contextTokens: 8192 },
  custom: { baseUrl: "", apiKey: "", model: "", contextTokens: 8192 },
  openai: { model: "", contextTokens: 100000 },
  // Claude (provider "anthropic"). The key comes only from the server's
  // environment (ANTHROPIC_API_KEY), never from this file. maxTokens is the
  // request's max_tokens: thinking headroom plus the reply (CLAUDE.md rule
  // 29), independent of generation.maxTokens. effort: low|medium|high|xhigh|max.
  anthropic: { model: "", contextTokens: 200000, maxTokens: 12000, effort: "low" },
  // maxTokens: the reply cap for local and OpenAI voices.
  generation: { temperature: 0.8, maxTokens: 900 },
  // Model routing. The settings above pick the VOICE model (character lines).
  // When utility.enabled, everything structural — director/appraisal, review,
  // ledger, memory & growth distillation — goes to this second provider
  // instead: a small fast local model, the cloud, or a server on another
  // machine (provider "custom" + baseUrl), or Claude (provider "anthropic";
  // its budget is utility.maxTokens, never below 6000, and its effort
  // utility.effort, else anthropic.effort).
  utility: { enabled: false, provider: "auto", model: "", contextTokens: 8192, baseUrl: "", apiKey: "" },
  // Source attribution (no model call). protectedPassages "excerpt" serves at
  // most 40 words around a match for in-copyright corpora; THESPIS_HOSTED=1
  // forces it.
  attribution: { enabled: true, protectedPassages: "full" },
  // Prompt caching on the Claude seats (server/lib/prompt-cache.js): marks the
  // stable prefix of the voice prompt so later turns read it from cache. It
  // never changes the text a model reads. ttl "5m" (written at 1.25x input,
  // refreshed by every read) or "1h" (written at 2x; for long pauses).
  // THESPIS_PROMPT_CACHE=0 in the server's environment also turns it off.
  promptCache: { enabled: true, ttl: "5m" },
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
