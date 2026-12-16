// Consent record for a twin: who the subject is, who authorized the capture,
// what must never be discussed, and whether any cloud model may ever see the
// distilled notes. Created before anything else; checked by every twin route.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { apiError } from "../http.js";
import { isLocalProvider } from "../providers.js";

const CHARACTERS_ROOT = path.join(process.cwd(), "characters");
export const TWIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,40}$/;

export function twinDir(id) {
  if (!TWIN_ID_PATTERN.test(id || "")) throw apiError("Invalid twin id", 400);
  return path.join(CHARACTERS_ROOT, id);
}

export async function readConsent(id) {
  try {
    return JSON.parse(await readFile(path.join(twinDir(id), "consent.json"), "utf8"));
  } catch {
    return null;
  }
}

export async function requireConsent(id) {
  const consent = await readConsent(id);
  if (!consent) throw apiError("This twin has no consent record", 404);
  return consent;
}

/**
 * A LIVING twin (relation self/witness) gets the full privacy envelope:
 * private traces, local-only providers, flywheel exclusion. A historical twin
 * (relation "historical" — a dead subject captured from public-domain
 * writings) is real-person machinery without the privacy gates: its scenes
 * are ordinary, trainable data.
 */
export function isLivingTwin(consent) {
  return Boolean(consent && consent.relation !== "historical");
}

/** requireLocal argument for provider resolution: living twins only, minus opt-in. */
export function twinRequiresLocal(consent) {
  return isLivingTwin(consent) && !consent.cloudOptIn;
}

/**
 * An IN-COPYRIGHT corpus (consent.corpus.localOnly, e.g. mcluhan-1969): the
 * journal, dossier and compiled prompt may reach only a provider on this
 * machine. Unlike a living twin there is no opt-in: the twin's speaking seat
 * ("voice") may go to the cloud only once the owner has set
 * consent.cloudVoiceCleared by hand after its cloud-voice battery; every other
 * seat (scan, mint, absorb, evaluate, director/reviewer...) stays local,
 * except that an owner-set corpus.cloudMint (below) opens scan and mint, and
 * only those, to the one model it names. Approved cloud seats (the witness interrogator and judge) read the
 * witness pile and the twin's answers, never these files, and do not resolve
 * through this gate.
 */
export function corpusLocalOnly(consent) {
  return Boolean(consent && consent.corpus && consent.corpus.localOnly === true);
}

/**
 * A PROTECTED corpus: kept out of publication (flywheel traces, datasets, the
 * public bundle) and closed to model-written additions (a judge's verdicts are
 * never filed into its journal). True when corpus.localOnly is true OR the
 * corpus names a license other than "public-domain" — the same notion as
 * scripts/lib/flywheel-exclusions.mjs corpusExcluded and the vite.config.ts
 * bundle guard. It is deliberately independent of which seats may go to the
 * cloud: an owner may open cloud seats (localOnly false) for an in-copyright
 * corpus without re-opening flywheel logging or journal filing. Do NOT use it
 * for corpusSeatRequiresLocal.
 */
export function corpusProtected(consent) {
  const corpus = consent && typeof consent === "object" ? consent.corpus : null;
  if (!corpus || typeof corpus !== "object") return false;
  if (corpus.localOnly === true) return true;
  const license = typeof corpus.license === "string" ? corpus.license.trim() : "";
  return Boolean(license && license !== "public-domain");
}

/**
 * The owner's cloud-mint decision for an in-copyright corpus:
 *   consent.corpus.cloudMint = { provider: "anthropic", model: "claude-…",
 *                                authorizedBy: "owner", decided: "YYYY-MM-DD" }
 * It opens exactly two seats — the evidence scan ("scan") and the wizard
 * steps ("mint") — to that one model through the Anthropic API. The voice,
 * director, reviewer and every other seat that reads the corpus stay local.
 * Like cloudVoiceCleared it is written by hand in consent.json and is carried
 * only from the existing file: a request body can never set or change it.
 * Returns the normalized flag, or null when absent or malformed (a malformed
 * flag opens nothing).
 */
const CLOUD_MINT_ROLES = new Set(["scan", "mint"]);
const CLOUD_MINT_MODEL = /^claude-[a-z0-9][a-z0-9.-]{1,60}$/;
const CLOUD_MINT_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeCloudMint(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (raw.provider !== "anthropic") return null;
  if (typeof raw.model !== "string" || !CLOUD_MINT_MODEL.test(raw.model)) return null;
  if (raw.authorizedBy !== "owner") return null;
  if (typeof raw.decided !== "string" || !CLOUD_MINT_DATE.test(raw.decided)) return null;
  return { provider: "anthropic", model: raw.model, authorizedBy: "owner", decided: raw.decided };
}

/** The twin's well-formed cloud-mint flag, or null. */
export function cloudMintFlag(consent) {
  if (!consent || !consent.corpus || typeof consent.corpus !== "object") return null;
  return normalizeCloudMint(consent.corpus.cloudMint);
}

/** True when `role` must run on a local provider for this twin's corpus. */
export function corpusSeatRequiresLocal(consent, role = "utility") {
  if (!corpusLocalOnly(consent)) return false;
  if (CLOUD_MINT_ROLES.has(role) && cloudMintFlag(consent)) return false;
  return !(role === "voice" && consent.cloudVoiceCleared === true);
}

/**
 * The provider for a cloud-mint seat ("scan" or "mint"), or null when the
 * twin has no well-formed cloudMint flag (or is a living twin without a cloud
 * opt-in: that rule is never loosened here). The key is read from the
 * server's own environment only; a flagged twin with no key is a clear 412
 * before anything is sent. `twinId` names the mint log.
 */
export function cloudMintProvider(consent, { twinId = null, role = "mint", env = process.env } = {}) {
  const flag = cloudMintFlag(consent);
  if (!flag || twinRequiresLocal(consent)) return null;
  if (twinId !== null && !TWIN_ID_PATTERN.test(twinId)) throw apiError("Invalid twin id", 400);
  const apiKey = typeof env?.ANTHROPIC_API_KEY === "string" ? env.ANTHROPIC_API_KEY.trim() : "";
  if (!apiKey) {
    throw Object.assign(
      apiError(`${consent.subject || "This twin"}'s consent authorizes a cloud mint on ${flag.model}, but ANTHROPIC_API_KEY is not set in this process's environment. It lives in the Windows User environment and is not inherited by tool shells (CLAUDE.md rule 23): export it in the shell that starts the server or the mint script. Nothing was sent.`, 412),
      { reason: "cloud-mint-no-key" },
    );
  }
  return {
    kind: "anthropic",
    model: flag.model,
    apiKey,
    contextTokens: 200000,
    supportsJsonMode: false,
    role,
    cloudMint: { twinId, effort: "high", authorizedBy: flag.authorizedBy, decided: flag.decided },
  };
}

/**
 * Whether a request on behalf of this twin runs as a private trace (nothing
 * teed to data/flywheel/). Living twins always; an in-copyright corpus too,
 * because its compiled prompt carries dossier quotes and its call records
 * would otherwise be written beside trainable data. Keyed on corpusProtected,
 * not on localOnly, so opening cloud seats does not make its calls trainable.
 * Public-domain historical twins stay ordinary, trainable data.
 */
export function tracePrivate(consent) {
  return isLivingTwin(consent) || corpusProtected(consent);
}

/** Every local-only reason for a seat: the living-twin rule OR the corpus rule. */
export function seatRequiresLocal(consent, role = "utility") {
  return twinRequiresLocal(consent) || corpusSeatRequiresLocal(consent, role);
}

/**
 * Refuse a resolved provider for a seat when any consent present forbids it
 * (corpus rule only; the living-twin rule keeps its own checks). Accepts one
 * consent or a list (a cast). Throws a 403 with reason "corpus-local-only".
 */
export function assertSeatAllowed(consents, role, provider) {
  const list = (Array.isArray(consents) ? consents : [consents]).filter(Boolean);
  const blocking = list.find((consent) => corpusSeatRequiresLocal(consent, role));
  if (!blocking || isLocalProvider(provider)) return provider;
  const how = role === "voice"
    ? "its voice runs on a local model until the owner clears a cloud voice after its own battery"
    : "this seat reads the corpus and runs on a local model only";
  throw Object.assign(
    apiError(`${blocking.subject || "This twin"}'s corpus is in copyright and stays on this machine: ${how}. Switch the ${role} seat to a local provider (Ollama, LM Studio, llama.cpp).`, 403),
    { reason: "corpus-local-only" },
  );
}

const CORPUS_FIELD = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/**
 * Light validation of a consent.corpus block; null when absent or empty.
 * `keepCloudMint` is passed only when `raw` is the EXISTING file's block, so a
 * request body can never introduce or alter corpus.cloudMint.
 */
export function normalizeCorpus(raw, { keepCloudMint = false } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const corpus = {
    license: CORPUS_FIELD(raw.license, 40),
    basis: CORPUS_FIELD(raw.basis, 300),
    localOnly: raw.localOnly === true,
    authorizedBy: CORPUS_FIELD(raw.authorizedBy, 80),
    decided: CORPUS_FIELD(raw.decided, 40),
  };
  if (!corpus.license && !corpus.basis && !corpus.localOnly && !corpus.authorizedBy && !corpus.decided) return null;
  if (keepCloudMint) {
    const cloudMint = normalizeCloudMint(raw.cloudMint);
    if (cloudMint) corpus.cloudMint = cloudMint;
  }
  return corpus;
}

export function normalizeConsent(body, existing = null) {
  const subject = typeof body.subject === "string" ? body.subject.trim().slice(0, 80) : existing?.subject || "";
  if (!subject) throw apiError("The subject's name is required", 400);
  const noGo = (Array.isArray(body.noGo) ? body.noGo : existing?.noGo || [])
    .map((item) => (typeof item === "string" ? { topic: item, rule: "" } : item))
    .filter((item) => item && typeof item.topic === "string" && item.topic.trim())
    .map((item) => ({ topic: item.topic.trim().slice(0, 120), rule: typeof item.rule === "string" ? item.rule.trim().slice(0, 300) : "" }))
    .slice(0, 24);
  const consent = {
    formatVersion: 1,
    subject,
    authorizedBy: typeof body.authorizedBy === "string" && body.authorizedBy.trim() ? body.authorizedBy.trim().slice(0, 80) : existing?.authorizedBy || subject,
    relation: ["witness", "historical"].includes(body.relation) ? body.relation : "self",
    noGo,
    cloudOptIn: body.cloudOptIn === true,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  // Optional fields, present only when set, so existing records keep their
  // exact shape. The corpus block is fixed once the twin exists (an update
  // body cannot change or drop it); cloudVoiceCleared is never read from a
  // request body: the owner sets it by hand in consent.json after the
  // cloud-voice battery. corpus.cloudMint likewise comes from the existing
  // file only (the owner's hand edit), never from a body.
  const corpus = existing ? normalizeCorpus(existing.corpus, { keepCloudMint: true }) : normalizeCorpus(body.corpus);
  if (corpus) consent.corpus = corpus;
  if (existing?.cloudVoiceCleared === true) consent.cloudVoiceCleared = true;
  return consent;
}

export async function writeConsent(id, consent) {
  await writeFile(path.join(twinDir(id), "consent.json"), JSON.stringify(consent, null, 2) + "\n", "utf8");
  return consent;
}
