import { createHash } from "node:crypto";

export function noStore(res) {
  res.setHeader("Cache-Control", "no-store");
}

export function safetyIdentifier() {
  const salt = process.env.SAFETY_ID_SALT || "figures-v1";
  return createHash("sha256").update(`${salt}:local`).digest("hex").slice(0, 32);
}

export function apiError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

export function sendApiError(res, error, fallback) {
  const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
  if (status >= 500) console.error(error);
  // Deliberate service-state errors (tagged with a reason) carry user-facing
  // messages even at 5xx; untagged 5xx errors hide detail behind the fallback.
  const exposeMessage = status < 500 || Boolean(error?.reason);
  const body = { error: exposeMessage ? error.message : fallback };
  if (error?.reason) body.reason = error.reason;
  res.status(status).json(body);
}
