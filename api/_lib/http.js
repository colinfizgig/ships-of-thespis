import { createHash } from "node:crypto";

export function allowMethods(req, res, methods) {
  if (methods.includes(req.method)) return true;
  res.setHeader("Allow", methods.join(", "));
  res.status(405).json({ error: "Method not allowed" });
  return false;
}

export function parseJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body);
  return {};
}

export function safetyIdentifier(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const userAgent = String(req.headers["user-agent"] || "unknown");
  const salt = process.env.SAFETY_ID_SALT || "figures-v1";
  return createHash("sha256").update(`${salt}:${forwarded}:${userAgent}`).digest("hex").slice(0, 32);
}

export function noStore(res) {
  res.setHeader("Cache-Control", "no-store");
}

export function sendApiError(res, error, fallback) {
  const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
  if (status >= 500) console.error(error);
  res.status(status).json({ error: status >= 500 ? fallback : error.message });
}

