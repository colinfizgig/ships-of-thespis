// This module is reachable from the browser bundle (the demo shim and the
// library's engine picker import providers.js, which imports it), so the
// node builtin is loaded lazily: in the browser the import resolves to an
// inert stub and the fallback below is used.
let createHashImpl = null;
try {
  ({ createHash: createHashImpl } = await import("node:crypto"));
} catch {
  createHashImpl = null;
}

export function noStore(res) {
  res.setHeader("Cache-Control", "no-store");
}

export function safetyIdentifier() {
  const salt = process.env.SAFETY_ID_SALT || "figures-v1";
  if (typeof createHashImpl === "function") return createHashImpl("sha256").update(`${salt}:local`).digest("hex").slice(0, 32);
  // Browser fallback (no OpenAI calls are made from the browser without a key anyway).
  let h = 2166136261;
  for (const ch of `${salt}:local`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h.toString(16).padStart(8, "0").repeat(4);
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
