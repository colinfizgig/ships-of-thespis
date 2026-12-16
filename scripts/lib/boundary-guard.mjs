// Boundary guard (McLuhan spec E2): decides whether a journal entry, described
// by its provenance, may stand in a twin's corpus. An entry is refused when its
// date is missing, unparseable or later than the twin's knowledge boundary;
// when its source is unknown or held out; or when the routing snapshot does not
// route its source to the corpus. Every refusal carries a stable machine code
// and a human reason.
//
// The check functions are pure and dependency-free. The loaders read
// `characters/<id>/manifest.json` (twin.boundary) and the routing snapshot
// `resources/<id>/routing.json` — the guard reads routing from nowhere else.
// The importers call the guard before addEntry; scripts/journal-audit.mjs runs
// it over the whole journal afterwards.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Stable refusal codes and the human reason each one stands for. */
export const REFUSAL_CODES = Object.freeze({
  "provenance-missing": "the entry carries no provenance",
  "date-missing": "the entry has no date",
  "date-unparseable": "the date is not in an accepted ISO form (YYYY, YYYY-MM, YYYY-MM-DD, or YYYY-xx-xx / YYYY-MM-xx)",
  "date-after-boundary": "the period the date names does not lie wholly on or before the boundary",
  "source-missing": "the entry has no sourceId",
  "source-unknown": "the sourceId resolves to no source in the routing snapshot",
  "source-heldout": "the source is held out for this twin",
  "routing-not-corpus": "the routing snapshot does not route this source to corpus or corpus-flagged",
  // Raised only by guardedEntry (the importers' helper), never by checkEntry:
  "transcript-too-long": "the transcript exceeds the journal's transcript cap and would be truncated silently",
  "tags-overflow": "the entry would carry more than the journal's 12 tags and the excess would be dropped silently",
});

export const CORPUS_ROUTES = Object.freeze(["corpus", "corpus-flagged"]);
// Mirrors JOURNAL_TRANSCRIPT_CAP in server/lib/twin/journal.js (kept here so the
// guard stays dependency-free; test/e2-journal-provenance.test.mjs holds them equal).
export const JOURNAL_TRANSCRIPT_CAP = 80000;
export const JOURNAL_TAG_CAP = 12;

const TWIN_ID = /^[a-z0-9][a-z0-9-]{1,40}$/;
const pad = (n, w = 2) => String(n).padStart(w, "0");

function refusal(code, detail) {
  return { code, reason: detail ? `${REFUSAL_CODES[code]}: ${detail}` : REFUSAL_CODES[code] };
}

/**
 * Parse a date at its own precision.
 * Accepts "YYYY", "YYYY-MM", "YYYY-MM-DD", and the vault's partial forms
 * "YYYY-xx", "YYYY-xx-xx" (year) and "YYYY-MM-xx" (year-month); the x is
 * case-insensitive. A 4-digit integer (a JSON year) is read as "YYYY".
 * Anything else — ranges, "c. 1960", "Apr 1967", timestamps, empty — fails.
 *
 * @returns {{ok:true, precision:"year"|"month"|"day", normalized:string, year:number, start:string, end:string}
 *          | {ok:false, code:"date-missing"|"date-unparseable", reason:string}}
 *   start/end are the first and last days of the named period, "YYYY-MM-DD".
 */
export function parseDate(value) {
  if (value === undefined || value === null) return { ok: false, ...refusal("date-missing") };
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 1000 || value > 9999) return { ok: false, ...refusal("date-unparseable", String(value)) };
    value = String(value);
  }
  if (typeof value !== "string") return { ok: false, ...refusal("date-unparseable", typeof value) };
  const s = value.trim();
  if (!s) return { ok: false, ...refusal("date-missing") };
  const m = /^(\d{4})(?:-(\d{2}|[xX]{2})(?:-(\d{2}|[xX]{2}))?)?$/.exec(s);
  if (!m) return { ok: false, ...refusal("date-unparseable", JSON.stringify(s)) };
  const year = Number(m[1]);
  const mm = m[2] && !/x/i.test(m[2]) ? Number(m[2]) : null;
  const dd = m[3] && !/x/i.test(m[3]) ? Number(m[3]) : null;
  // A known day under an unknown month ("1934-xx-05") names no period.
  if (dd !== null && mm === null) return { ok: false, ...refusal("date-unparseable", JSON.stringify(s)) };
  if (mm !== null && (mm < 1 || mm > 12)) return { ok: false, ...refusal("date-unparseable", JSON.stringify(s)) };
  const lastDay = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (dd !== null && (dd < 1 || dd > lastDay(year, mm))) return { ok: false, ...refusal("date-unparseable", JSON.stringify(s)) };
  const y = pad(year, 4);
  if (mm === null) return { ok: true, precision: "year", normalized: y, year, start: `${y}-01-01`, end: `${y}-12-31` };
  if (dd === null) return { ok: true, precision: "month", normalized: `${y}-${pad(mm)}`, year, start: `${y}-${pad(mm)}-01`, end: `${y}-${pad(mm)}-${pad(lastDay(year, mm))}` };
  const d = `${y}-${pad(mm)}-${pad(dd)}`;
  return { ok: true, precision: "day", normalized: d, year, start: d, end: d };
}

/**
 * Normalise a boundary to its last day ("YYYY-MM-DD"). A year or year-month
 * boundary means the end of that period. A missing or unparseable boundary is
 * an error (thrown), never a pass.
 */
export function parseBoundary(value) {
  const parsed = parseDate(value);
  if (!parsed.ok) throw new Error(`Boundary ${value === undefined || value === null || value === "" ? "is missing" : `${JSON.stringify(value)} is unparseable`}: a missing boundary never passes`);
  return parsed.end;
}

/**
 * Resolve a source id against routing.sources. Rules, in order, each applied
 * to the id as given (not chained):
 *   "exact"        — the id itself is a key (a listed sub-item wins over its parent);
 *   "strip-letter" — one trailing lowercase letter removed (B-064e -> B-064);
 *   "strip-suffix" — a trailing ".NN" removed (D-001.24 -> D-001).
 * @returns {{found:true, id:string, rule:"exact"|"strip-letter"|"strip-suffix", source:object}
 *          | {found:false, id:null, rule:null, source:null}}
 */
export function resolveSourceId(sourceId, routing) {
  const sources = routing?.sources || {};
  const has = (k) => Object.prototype.hasOwnProperty.call(sources, k);
  const id = typeof sourceId === "string" ? sourceId.trim() : "";
  const none = { found: false, id: null, rule: null, source: null };
  if (!id) return none;
  if (has(id)) return { found: true, id, rule: "exact", source: sources[id] };
  const letter = /^(.*\d)[a-z]$/.exec(id);
  if (letter && has(letter[1])) return { found: true, id: letter[1], rule: "strip-letter", source: sources[letter[1]] };
  const suffix = /^(.+)\.\d+$/.exec(id);
  if (suffix && has(suffix[1])) return { found: true, id: suffix[1], rule: "strip-suffix", source: sources[suffix[1]] };
  return none;
}

/** Held out for this twin: heldout_peak true, or routed "heldout". */
export function isHeldOut(source) {
  return Boolean(source && (source.heldout_peak === true || source.peak_twin_use === "heldout"));
}

/**
 * Check one entry's provenance against a boundary and a routing snapshot.
 * Pure: pass `routing` as the parsed routing.json object. Throws if the
 * boundary or routing is missing (a misconfigured guard must not pass anything).
 *
 * @param {object|null|undefined} provenance  the entry's provenance ({sourceId, date, ...})
 * @param {{boundary:string, routing:{sources:object}}} options
 * @returns {{
 *   ok: boolean,
 *   refusals: Array<{code:string, reason:string}>,   // empty when ok; all that apply
 *   sourceId: string|null,                          // as given (trimmed)
 *   resolvedId: string|null, resolvedBy: "exact"|"strip-letter"|"strip-suffix"|null,
 *   route: string|null,                             // peak_twin_use of the resolved source
 *   date: object|null,                              // parseDate result when ok, else null
 *   boundary: string                                // normalised "YYYY-MM-DD"
 * }}
 */
export function checkEntry(provenance, { boundary, routing } = {}) {
  const boundaryEnd = parseBoundary(boundary);
  if (!routing || typeof routing !== "object" || !routing.sources || typeof routing.sources !== "object") {
    throw new Error("Routing snapshot is missing or has no `sources` object: the guard never passes without routing");
  }
  const result = { ok: false, refusals: [], sourceId: null, resolvedId: null, resolvedBy: null, route: null, date: null, boundary: boundaryEnd };
  if (!provenance || typeof provenance !== "object" || Array.isArray(provenance)) {
    result.refusals.push(refusal("provenance-missing"));
    return result;
  }
  const date = parseDate(provenance.date);
  if (!date.ok) result.refusals.push({ code: date.code, reason: date.reason });
  else {
    result.date = date;
    if (date.end > boundaryEnd) result.refusals.push(refusal("date-after-boundary", `${date.normalized} ends ${date.end}, boundary ${boundaryEnd}`));
  }
  const sourceId = typeof provenance.sourceId === "string" ? provenance.sourceId.trim() : "";
  result.sourceId = sourceId || null;
  if (!sourceId) result.refusals.push(refusal("source-missing"));
  else {
    const r = resolveSourceId(sourceId, routing);
    if (!r.found) result.refusals.push(refusal("source-unknown", JSON.stringify(sourceId)));
    else {
      result.resolvedId = r.id;
      result.resolvedBy = r.rule;
      result.route = typeof r.source?.peak_twin_use === "string" ? r.source.peak_twin_use : null;
      if (isHeldOut(r.source)) result.refusals.push(refusal("source-heldout", `${sourceId} (resolved ${r.rule} to ${r.id})`));
      else if (!CORPUS_ROUTES.includes(result.route)) result.refusals.push(refusal("routing-not-corpus", `${sourceId} (resolved ${r.rule} to ${r.id}) is routed ${JSON.stringify(result.route)}`));
    }
  }
  result.ok = result.refusals.length === 0;
  return result;
}

/**
 * The importers' helper: guard a payload for addEntry and add the dating tags.
 * Adds "dated", the year, and the sourceId as given to `tags` (deduplicated,
 * order kept), and refuses — instead of letting addEntry silently cut — a
 * transcript over the journal's cap or more than 12 tags.
 *
 * @param {{promptId?, question?, transcript:string, modality?, tags?:string[], provenance:object}} payload
 * @param {{boundary:string, routing:object}} options
 * @returns {{ok:true, payload:object, check:object} | {ok:false, refusals:Array<{code,reason}>, check:object}}
 *   On ok, `payload` is ready for addEntry(twinId, payload, heldOutIds).
 */
export function guardedEntry(payload, options) {
  const check = checkEntry(payload?.provenance, options);
  const refusals = [...check.refusals];
  const transcript = typeof payload?.transcript === "string" ? payload.transcript.trim() : "";
  if (transcript.length > JOURNAL_TRANSCRIPT_CAP) refusals.push(refusal("transcript-too-long", `${transcript.length} chars`));
  const tags = [];
  for (const t of [...(Array.isArray(payload?.tags) ? payload.tags : []), "dated", check.date ? String(check.date.year) : null, check.sourceId]) {
    if (typeof t === "string" && t && !tags.includes(t)) tags.push(t);
  }
  if (tags.length > JOURNAL_TAG_CAP) refusals.push(refusal("tags-overflow", `${tags.length} tags`));
  if (refusals.length) return { ok: false, refusals, check };
  return { ok: true, payload: { ...payload, tags }, check };
}

// ---- loaders --------------------------------------------------------------

function assertTwinId(twinId) {
  if (!TWIN_ID.test(twinId || "")) throw new Error(`Invalid twin id ${JSON.stringify(twinId)}`);
}

/**
 * Read characters/<twinId>/manifest.json -> twin.boundary, normalised to
 * "YYYY-MM-DD". Throws (never returns a pass value) when the manifest or the
 * field is missing or unparseable. options.root defaults to the repo root.
 */
export function loadBoundary(twinId, { root = REPO_ROOT } = {}) {
  assertTwinId(twinId);
  const file = path.join(root, "characters", twinId, "manifest.json");
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`No boundary for ${twinId}: cannot read ${path.relative(root, file)} (${err.code || err.message})`);
  }
  const value = manifest?.twin?.boundary;
  if (value === undefined || value === null || value === "") throw new Error(`No boundary for ${twinId}: manifest.twin.boundary is not set`);
  return parseBoundary(value);
}

/**
 * Read the routing snapshot (default resources/<twinId>/routing.json under
 * root). Throws when missing, malformed, without `sources`, or exported for a
 * different twin.
 */
export function loadRouting(twinId, { root = REPO_ROOT, file = null } = {}) {
  assertTwinId(twinId);
  const target = file ? path.resolve(root, file) : path.join(root, "resources", twinId, "routing.json");
  let routing;
  try {
    routing = JSON.parse(readFileSync(target, "utf8"));
  } catch (err) {
    throw new Error(`Cannot read routing snapshot ${target} (${err.code || err.message})`);
  }
  if (!routing || typeof routing.sources !== "object" || routing.sources === null) throw new Error(`Routing snapshot ${target} has no \`sources\` object`);
  if (routing.twin && routing.twin !== twinId) throw new Error(`Routing snapshot ${target} is for ${routing.twin}, not ${twinId}`);
  return routing;
}

/**
 * Resolve boundary and routing for a twin in one call. An explicit `boundary`
 * wins over the manifest; an explicit `routingFile` over the default path.
 * @returns {{boundary:string, boundarySource:"option"|"manifest", routing:object}}
 */
export function loadGuardContext(twinId, { root = REPO_ROOT, boundary = null, routingFile = null } = {}) {
  const resolved = boundary ? { boundary: parseBoundary(boundary), boundarySource: "option" } : { boundary: loadBoundary(twinId, { root }), boundarySource: "manifest" };
  return { ...resolved, routing: loadRouting(twinId, { root, file: routingFile }) };
}
