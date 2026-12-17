// Prompt caching for the Claude seats — WITHOUT changing what any model reads.
//
// Every fidelity number in this project depends on the models reading exactly
// what they read before, so caching here never reorders, rewords, adds or
// removes prompt text. It only:
//   - turns a string `system` or message `content` into text blocks whose
//     concatenation is the original string, byte for byte, and
//   - puts one `cache_control` marker on the block that ends the stable prefix.
//
// How the API reads several text blocks. The Messages API reference says a
// string `content` is shorthand for an array of one text block, so a single
// block holding the whole string is the documented equivalent. For SEVERAL
// blocks the documentation does not say how they are joined; it was measured
// instead (2026-12-16, the free count_tokens endpoint, invented text, on
// claude-opus-5-5, claude-sonnet-5-5, claude-opus-5 and claude-sonnet-5): one
// string and the same string split into two blocks count the same tokens for
// `system` and for user content, even when the split falls in the middle of a
// word, while one inserted space is counted (+1). So nothing is inserted
// between blocks and they are tokenized as one text. To be safe against a
// tokenizer edge at the marker, a split here always falls just AFTER a blank
// line ("\n\n"), immediately before a section heading.
//
// A request is changed only when (a) caching is enabled and (b) the caller
// passes a plan (`cache` on chatCompletion). No plan, or caching off: the
// request is exactly what it was before this module existed.
//
// Lifetime: "5m" (default; written at 1.25x the input price, read at 0.1x —
// 0.05x on Opus 5.5 / Sonnet 5.5) or "1h" (written at 2x). Within a replay
// or a battery the calls that share a prefix start well under five minutes
// apart, so "5m" is strictly cheaper there; "1h" is for a human who pauses.

export const CACHE_TTLS = Object.freeze(["5m", "1h"]);
export const PROMPT_CACHE_DEFAULTS = Object.freeze({ enabled: true, ttl: "5m" });

const OFF_WORDS = ["0", "off", "false", "no"];

function envOf(env) {
  if (env) return env;
  return typeof process !== "undefined" && process?.env ? process.env : {};
}

/** THESPIS_PROMPT_CACHE=0 (or off/false/no) turns caching off everywhere. */
export function cacheOffByEnv(env) {
  const raw = envOf(env).THESPIS_PROMPT_CACHE;
  return typeof raw === "string" && OFF_WORDS.includes(raw.trim().toLowerCase());
}

export function validTtl(value) {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  return CACHE_TTLS.includes(v) ? v : null;
}

/** Script seats (judge, interrogator): on unless THESPIS_PROMPT_CACHE=0; lifetime from THESPIS_PROMPT_CACHE_TTL. */
export function promptCacheFromEnv(env) {
  const e = envOf(env);
  return { enabled: !cacheOffByEnv(e), ttl: validTtl(e.THESPIS_PROMPT_CACHE_TTL) || PROMPT_CACHE_DEFAULTS.ttl };
}

/** Settings seats (voice, utility): settings.promptCache { enabled, ttl }; the env off-switch still wins. */
export function promptCacheFromSettings(settings, env) {
  const p = settings?.promptCache && typeof settings.promptCache === "object" ? settings.promptCache : {};
  return { enabled: p.enabled !== false && !cacheOffByEnv(env), ttl: validTtl(p.ttl) || PROMPT_CACHE_DEFAULTS.ttl };
}

/** The marker for a lifetime. "5m" is the API default, so it is sent without a ttl field. */
export function cacheControl(ttl) {
  return ttl === "1h" ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" };
}

/** Text blocks for `text` with the marker after the first `chars` characters. Null when no valid split. */
export function markedBlocks(text, chars, ttl) {
  if (typeof text !== "string" || !text) return null;
  const n = Math.floor(Number(chars));
  if (!Number.isFinite(n) || n <= 0 || n > text.length) return null;
  const head = { type: "text", text: text.slice(0, n), cache_control: cacheControl(ttl) };
  return n === text.length ? [head] : [head, { type: "text", text: text.slice(n) }];
}

/**
 * The request with caching applied, or the very same request object when
 * caching is off or there is no plan.
 *   plan.system         characters of the system string that are stable
 *   plan.message        { index, chars }: the stable prefix of one message's string content
 * Each part of the plan that does not fit (not a string, out of range) is
 * skipped silently: the request then keeps that part as a plain string.
 */
export function applyPromptCache(request, plan, cfg) {
  if (!cfg?.enabled || !plan || typeof plan !== "object") return request;
  let out = request;
  if (plan.system !== undefined && plan.system !== null) {
    const blocks = markedBlocks(request.system, plan.system, cfg.ttl);
    if (blocks) out = { ...out, system: blocks };
  }
  const m = plan.message;
  if (m && Number.isInteger(m.index) && Array.isArray(request.messages) && request.messages[m.index]) {
    const target = request.messages[m.index];
    const blocks = markedBlocks(target.content, m.chars, cfg.ttl);
    if (blocks) {
      const messages = request.messages.slice();
      messages[m.index] = { ...target, content: blocks };
      out = { ...out, messages };
    }
  }
  return out;
}

/** What the model reads from a system or content value: the string, or its text blocks joined. */
export function textOfContent(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.filter((b) => b && b.type === "text").map((b) => b.text).join("");
  return "";
}

/** How many cache_control markers a request carries (the API allows 4). */
export function countBreakpoints(request) {
  let n = request?.cache_control ? 1 : 0;
  const count = (v) => (Array.isArray(v) ? v.filter((b) => b && b.cache_control).length : 0);
  n += count(request?.system);
  for (const m of request?.messages || []) n += count(m?.content);
  return n;
}

// ---- where the stable prefix ends, per seat ---------------------------------

// The voice prompt (server/lib/compile.js compileInstructions, then
// server/lib/passage-recall.js placePassageSection) keeps the layers that
// change from turn to turn at the end: "What comes to mind" (recalled notes),
// the recalled-passages section, then the "# Conduct" footer, which every
// compiled prompt has and after which come memories of the visitor, the
// ledger, inner state, temperament dials and the stage direction. Everything
// before the first of these headings is identical from turn to turn for the
// same twin, encounter mode and scenario values.
export const VOICE_VOLATILE_HEADINGS = Object.freeze([
  "\n\n# What comes to mind\n\n",
  "\n\n# What you have said and written on this\n\n",
]);
export const VOICE_FOOTER_HEADING = "\n\n# Conduct\n\n";

/**
 * Characters of a compiled voice prompt that stay the same turn to turn: up
 * to and including the blank line before the first volatile heading (or the
 * conduct footer). 0 when no heading is found (nothing is cached then).
 */
export function stableVoicePrefixChars(system) {
  if (typeof system !== "string" || !system) return 0;
  const at = [...VOICE_VOLATILE_HEADINGS.map((h) => system.indexOf(h)), system.lastIndexOf(VOICE_FOOTER_HEADING)].filter((i) => i >= 0);
  if (!at.length) return 0;
  return Math.min(...at) + 2;
}

/**
 * For a message whose content starts with a stable block (the witness pile
 * and claims register): the length of that block, plus the blank line that
 * follows it when there is one. 0 when the content does not start with it.
 */
export function stableLeadChars(content, lead) {
  if (typeof content !== "string" || typeof lead !== "string" || !lead || !content.startsWith(lead)) return 0;
  return content.startsWith("\n\n", lead.length) ? lead.length + 2 : lead.length;
}
