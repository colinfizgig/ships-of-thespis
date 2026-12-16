// The cloud mint: the evidence scan and the wizard steps of ONE twin whose
// consent carries an owner-set corpus.cloudMint flag run on a frontier model
// through the Anthropic API (server/lib/twin/consent.js cloudMintProvider).
// Every other call — every other twin, every other seat — goes straight to
// chatCompletion untouched: modelCall() is a pass-through unless the provider
// object is a cloud-mint provider.
//
// What the wrapper adds for a cloud-mint call (CLAUDE.md rule 29):
//   - max_tokens floors (thinking is billed against max_tokens): scan 8,000,
//     wizard step 16,000, JSON repair 6,000;
//   - output_config.effort "high"; no sampling parameters;
//   - streaming always (the SDK refuses long non-streaming requests);
//   - an empty reply with stop_reason "max_tokens" retries ONCE at double the
//     budget (cap 32,000), then fails naming the step;
//   - stop_reason "refusal" fails at once, naming the step and the
//     stop_details category. There is deliberately NO model fallback: a
//     fallback would send this corpus to a model the owner has not approved
//     and silently change the instrument;
//   - one line per API call in data/eval/<twinId>/mint-log.jsonl (tag, model
//     id, usage, stop_reason, retry, max_tokens) — never prompt or completion.
// Every failure carries `mintFatal`, so the scan stops instead of quietly
// dropping a batch (which would silently thin the dossier).
//
// Browser-safe on import (json-repair.js imports it and is bundled into the
// static demo): no node built-in is loaded until a cloud-mint call logs.
import { apiError } from "./http.js";
import { chatCompletion } from "./providers.js";

export const MINT_FLOORS = Object.freeze({ scan: 8000, step: 16000, repair: 6000 });
export const MINT_RETRY_CAP = 32000;
export const MINT_EFFORT = "high";

export function isCloudMint(provider) {
  return Boolean(provider && provider.kind === "anthropic" && provider.cloudMint && typeof provider.cloudMint === "object");
}

/** max_tokens a call will send: the floor for a cloud-mint provider, else exactly `requested`. */
export function mintBudget(provider, requested, floor = "step") {
  if (!isCloudMint(provider)) return requested;
  return Math.min(Math.max(Number(requested) || 0, MINT_FLOORS[floor] ?? MINT_FLOORS.step), MINT_RETRY_CAP);
}

export function mintLogPath(twinId) {
  return `${process.cwd()}/data/eval/${twinId}/mint-log.jsonl`;
}

const USAGE_NUMBERS = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];

/** Usage counters only (numbers and the service tier); never anything else from the reply. */
export function usageRecord(usage) {
  if (!usage || typeof usage !== "object") return null;
  const out = {};
  for (const key of USAGE_NUMBERS) if (typeof usage[key] === "number") out[key] = usage[key];
  if (usage.cache_creation && typeof usage.cache_creation === "object") {
    const cc = Object.fromEntries(Object.entries(usage.cache_creation).filter(([, v]) => typeof v === "number"));
    if (Object.keys(cc).length) out.cache_creation = cc;
  }
  if (usage.output_tokens_details && typeof usage.output_tokens_details === "object") {
    const od = Object.fromEntries(Object.entries(usage.output_tokens_details).filter(([, v]) => typeof v === "number"));
    if (Object.keys(od).length) out.output_tokens_details = od;
  }
  if (typeof usage.service_tier === "string") out.service_tier = usage.service_tier;
  return out;
}

export async function appendMintLog(twinId, record) {
  if (!twinId) return;
  const { appendFile, mkdir } = await import("node:fs/promises");
  const file = mintLogPath(twinId);
  await mkdir(file.slice(0, file.lastIndexOf("/")), { recursive: true });
  await appendFile(file, JSON.stringify(record) + "\n", "utf8");
}

function mintError(message, reason, extra = {}) {
  return Object.assign(apiError(message, 502), { reason, mintFatal: true, ...extra });
}

/**
 * chatCompletion for the mint's call sites. Not a cloud-mint provider: the
 * options go to chatCompletion exactly as given. `label` names the step or
 * batch in the log and in errors; `floor` picks the max_tokens floor.
 */
export async function modelCall(options, { floor = "step", label = "" } = {}) {
  const provider = options?.provider;
  if (!isCloudMint(provider)) return chatCompletion(options);
  const what = label || options.tag || "mint call";
  const twinId = provider.cloudMint.twinId || null;
  // No sampling parameters, no JSON mode (the anthropic branch never sends
  // them either; dropped here so the intent is explicit).
  const { temperature, presencePenalty, frequencyPenalty, responseFormat, ...rest } = options;
  void temperature; void presencePenalty; void frequencyPenalty; void responseFormat;
  let maxTokens = mintBudget(provider, options.maxTokens, floor);
  for (let retry = 0; ; retry += 1) {
    let meta = null;
    let text = "";
    try {
      text = await chatCompletion({
        ...rest,
        maxTokens,
        stream: true,
        effort: provider.cloudMint.effort || MINT_EFFORT,
        onResponse: (m) => { meta = m; },
      });
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      await appendMintLog(twinId, {
        at: new Date().toISOString(),
        tag: what,
        model: null,
        requestedModel: provider.model,
        usage: null,
        stop_reason: null,
        retry,
        max_tokens: maxTokens,
        error: `${error?.status || error?.statusCode || ""} ${String(error?.message || error).slice(0, 200)}`.trim(),
      });
      throw mintError(`Cloud mint: ${what} failed on ${provider.model}: ${error?.message || error}`, "mint-api-error", { cause: error });
    }
    await appendMintLog(twinId, {
      at: new Date().toISOString(),
      tag: what,
      model: meta?.model ?? null,
      usage: usageRecord(meta?.usage),
      stop_reason: meta?.stop_reason ?? null,
      retry,
      max_tokens: meta?.max_tokens ?? maxTokens,
    });
    if (meta?.stop_reason === "refusal") {
      const category = meta?.stop_details?.category || "unspecified";
      throw mintError(`Cloud mint: ${what} was refused by ${meta?.model || provider.model} (stop_reason "refusal", category "${category}"). No fallback model is tried; nothing from this call was kept.`, "mint-refusal", { category });
    }
    if (!text && meta?.stop_reason === "max_tokens") {
      if (retry === 0 && maxTokens < MINT_RETRY_CAP) {
        maxTokens = Math.min(maxTokens * 2, MINT_RETRY_CAP);
        continue;
      }
      throw mintError(`Cloud mint: ${what} returned no text at max_tokens ${maxTokens} (thinking used the whole budget) after ${retry} retr${retry === 1 ? "y" : "ies"}. Raise the floor in server/lib/mint-call.js or lower the effort, then rerun this step.`, "mint-starved");
    }
    return text;
  }
}
