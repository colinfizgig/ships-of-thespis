// Consent record for a twin: who the subject is, who authorized the capture,
// what must never be discussed, and whether any cloud model may ever see the
// distilled notes. Created before anything else; checked by every twin route.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { apiError } from "../http.js";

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

export function normalizeConsent(body, existing = null) {
  const subject = typeof body.subject === "string" ? body.subject.trim().slice(0, 80) : existing?.subject || "";
  if (!subject) throw apiError("The subject's name is required", 400);
  const noGo = (Array.isArray(body.noGo) ? body.noGo : existing?.noGo || [])
    .map((item) => (typeof item === "string" ? { topic: item, rule: "" } : item))
    .filter((item) => item && typeof item.topic === "string" && item.topic.trim())
    .map((item) => ({ topic: item.topic.trim().slice(0, 120), rule: typeof item.rule === "string" ? item.rule.trim().slice(0, 300) : "" }))
    .slice(0, 24);
  return {
    formatVersion: 1,
    subject,
    authorizedBy: typeof body.authorizedBy === "string" && body.authorizedBy.trim() ? body.authorizedBy.trim().slice(0, 80) : existing?.authorizedBy || subject,
    relation: ["witness", "historical"].includes(body.relation) ? body.relation : "self",
    noGo,
    cloudOptIn: body.cloudOptIn === true,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export async function writeConsent(id, consent) {
  await writeFile(path.join(twinDir(id), "consent.json"), JSON.stringify(consent, null, 2) + "\n", "utf8");
  return consent;
}
