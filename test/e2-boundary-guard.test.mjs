// E2 — boundary guard: dates, id resolution, one test per refusal code.
// Fixtures are invented; no source text appears here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  JOURNAL_TRANSCRIPT_CAP,
  REFUSAL_CODES,
  checkEntry,
  guardedEntry,
  loadBoundary,
  loadGuardContext,
  loadRouting,
  parseBoundary,
  parseDate,
  resolveSourceId,
} from "../scripts/lib/boundary-guard.mjs";

const BOUNDARY = "1969-12-31";
const src = (over = {}) => ({ date_iso: "1964", tier: "T1-own-pen", peak_twin_use: "corpus", acquired: true, heldout_full: false, heldout_peak: false, ...over });
const ROUTING = {
  twin: "test-twin",
  boundary: BOUNDARY,
  sources: {
    "X-001": src(),
    "X-002": src({ peak_twin_use: "corpus-flagged" }),
    "X-003": src({ peak_twin_use: "wiki-only" }),
    "X-004": src({ heldout_peak: true }),
    "X-005": src({ peak_twin_use: "heldout" }),
    "X-010": src(),
    "X-010b": src({ heldout_peak: true }), // listed sub-item held out under a corpus parent
    "Y-001": src(),
  },
};
const opts = { boundary: BOUNDARY, routing: ROUTING };
const codes = (r) => r.refusals.map((x) => x.code);

// ---- dates ------------------------------------------------------------------

test("accepted date forms parse at their own precision", () => {
  const cases = [
    ["1964", "year", "1964", "1964-01-01", "1964-12-31"],
    ["1966-07", "month", "1966-07", "1966-07-01", "1966-07-31"],
    ["1966-07-01", "day", "1966-07-01", "1966-07-01", "1966-07-01"],
    ["1934-xx-xx", "year", "1934", "1934-01-01", "1934-12-31"],
    ["1934-XX-XX", "year", "1934", "1934-01-01", "1934-12-31"],
    ["1934-xx", "year", "1934", "1934-01-01", "1934-12-31"],
    ["1934-10-xx", "month", "1934-10", "1934-10-01", "1934-10-31"],
    ["1968-02-xx", "month", "1968-02", "1968-02-01", "1968-02-29"],
    [" 1955-03-09 ", "day", "1955-03-09", "1955-03-09", "1955-03-09"],
    [1964, "year", "1964", "1964-01-01", "1964-12-31"],
  ];
  for (const [input, precision, normalized, start, end] of cases) {
    const d = parseDate(input);
    assert.equal(d.ok, true, `${JSON.stringify(input)} should parse`);
    assert.deepEqual([d.precision, d.normalized, d.start, d.end], [precision, normalized, start, end], JSON.stringify(input));
  }
});

test("refused date forms", () => {
  for (const input of [undefined, null, "", "   "]) assert.equal(parseDate(input).code, "date-missing", JSON.stringify(input));
  const bad = ["c. 1960", "Apr 1967", "1960-1965", "1960–65", "1966-13", "1966-00", "1967-02-29", "1966-04-31", "1934-xx-05", "66", "1966/07/01", "1966-7-1", "1966-07-01T00:00:00Z", "circa 1960", 1966.5, 19660, true, {}];
  for (const input of bad) assert.equal(parseDate(input).code, "date-unparseable", JSON.stringify(input));
});

test("year-only dates count as their year against the boundary", () => {
  assert.equal(checkEntry({ sourceId: "X-001", date: "1969" }, opts).ok, true);
  assert.deepEqual(codes(checkEntry({ sourceId: "X-001", date: "1970" }, opts)), ["date-after-boundary"]);
});

test("partial dates pass only if their whole period lies on or before the boundary", () => {
  assert.equal(checkEntry({ sourceId: "X-001", date: "1969-12" }, opts).ok, true);
  assert.equal(checkEntry({ sourceId: "X-001", date: "1969-12-xx" }, opts).ok, true);
  assert.equal(checkEntry({ sourceId: "X-001", date: "1969-12-31" }, opts).ok, true);
  assert.deepEqual(codes(checkEntry({ sourceId: "X-001", date: "1970-01-01" }, opts)), ["date-after-boundary"]);
  // Mid-year boundary: a year date naming that year straddles it and fails.
  const mid = { boundary: "1966-06-30", routing: ROUTING };
  assert.deepEqual(codes(checkEntry({ sourceId: "X-001", date: "1966" }, mid)), ["date-after-boundary"]);
  assert.deepEqual(codes(checkEntry({ sourceId: "X-001", date: "1966-07" }, mid)), ["date-after-boundary"]);
  assert.equal(checkEntry({ sourceId: "X-001", date: "1966-06" }, mid).ok, true);
  assert.equal(checkEntry({ sourceId: "X-001", date: "1966-06-30" }, mid).ok, true);
  assert.equal(checkEntry({ sourceId: "X-001", date: "1965" }, mid).ok, true);
});

test("boundary: normalised to its last day; missing or unparseable is an error, never a pass", () => {
  assert.equal(parseBoundary("1969-12-31"), "1969-12-31");
  assert.equal(parseBoundary("1969"), "1969-12-31");
  for (const b of [undefined, null, "", "late 1969"]) {
    assert.throws(() => parseBoundary(b), /never passes/);
    assert.throws(() => checkEntry({ sourceId: "X-001", date: "1964" }, { boundary: b, routing: ROUTING }), /never passes/);
  }
  assert.throws(() => checkEntry({ sourceId: "X-001", date: "1964" }, { boundary: BOUNDARY }), /Routing snapshot is missing/);
});

// ---- id resolution ----------------------------------------------------------

test("id resolution: exact, strip one trailing letter, strip .NN; reports the rule", () => {
  assert.deepEqual(pick(resolveSourceId("X-001", ROUTING)), { found: true, id: "X-001", rule: "exact" });
  assert.deepEqual(pick(resolveSourceId("X-001e", ROUTING)), { found: true, id: "X-001", rule: "strip-letter" });
  assert.deepEqual(pick(resolveSourceId("Y-001.24", ROUTING)), { found: true, id: "Y-001", rule: "strip-suffix" });
  assert.deepEqual(pick(resolveSourceId(" X-002 ", ROUTING)), { found: true, id: "X-002", rule: "exact" });
  for (const id of ["X-999", "X-001ee", "X-001E", "X-001 (some seq 14)", "x-001", "", null, "Y-001.24b"]) {
    assert.equal(resolveSourceId(id, ROUTING).found, false, JSON.stringify(id));
  }
  const c = checkEntry({ sourceId: "X-001e", date: "1966" }, opts);
  assert.equal(c.ok, true);
  assert.deepEqual([c.sourceId, c.resolvedId, c.resolvedBy, c.route], ["X-001e", "X-001", "strip-letter", "corpus"]);
});

test("a listed sub-item wins over its parent (held-out sub-item under a corpus parent)", () => {
  const c = checkEntry({ sourceId: "X-010b", date: "1966" }, opts);
  assert.equal(c.resolvedBy, "exact");
  assert.deepEqual(codes(c), ["source-heldout"]);
  assert.equal(checkEntry({ sourceId: "X-010c", date: "1966" }, opts).ok, true); // unlisted sibling falls back to the parent
});

function pick(r) {
  return { found: r.found, id: r.id, rule: r.rule };
}

// ---- one test per refusal code ---------------------------------------------

test("provenance-missing", () => {
  for (const p of [undefined, null, "X-001", ["X-001"]]) assert.deepEqual(codes(checkEntry(p, opts)), ["provenance-missing"]);
});
test("date-missing", () => assert.deepEqual(codes(checkEntry({ sourceId: "X-001" }, opts)), ["date-missing"]));
test("date-unparseable", () => assert.deepEqual(codes(checkEntry({ sourceId: "X-001", date: "c. 1960" }, opts)), ["date-unparseable"]));
test("date-after-boundary", () => assert.deepEqual(codes(checkEntry({ sourceId: "X-001", date: "1972-03-01" }, opts)), ["date-after-boundary"]));
test("source-missing", () => assert.deepEqual(codes(checkEntry({ date: "1964", sourceId: "  " }, opts)), ["source-missing"]));
test("source-unknown", () => assert.deepEqual(codes(checkEntry({ sourceId: "Z-404", date: "1964" }, opts)), ["source-unknown"]));
test("source-heldout (heldout_peak true)", () => assert.deepEqual(codes(checkEntry({ sourceId: "X-004", date: "1964" }, opts)), ["source-heldout"]));
test("source-heldout (routed heldout)", () => assert.deepEqual(codes(checkEntry({ sourceId: "X-005", date: "1964" }, opts)), ["source-heldout"]));
test("routing-not-corpus", () => {
  const c = checkEntry({ sourceId: "X-003", date: "1964" }, opts);
  assert.deepEqual(codes(c), ["routing-not-corpus"]);
  assert.equal(c.route, "wiki-only");
  for (const route of ["benchmark-record", "known-to-twin", "witness-pile", "undated-resolve", "exclude", undefined]) {
    const r = { sources: { "Q-001": src({ peak_twin_use: route }) } };
    assert.deepEqual(codes(checkEntry({ sourceId: "Q-001", date: "1964" }, { boundary: BOUNDARY, routing: r })), ["routing-not-corpus"], String(route));
  }
});
test("corpus and corpus-flagged pass", () => {
  assert.equal(checkEntry({ sourceId: "X-001", date: "1964" }, opts).ok, true);
  assert.equal(checkEntry({ sourceId: "X-002", date: "1964-05-01" }, opts).ok, true);
});
test("several refusals are all reported, each with code and reason", () => {
  const c = checkEntry({ sourceId: "X-004", date: "1975" }, opts);
  assert.deepEqual(codes(c), ["date-after-boundary", "source-heldout"]);
  for (const r of c.refusals) assert.ok(r.reason.startsWith(REFUSAL_CODES[r.code]));
});

// ---- importer helper -------------------------------------------------------

test("guardedEntry adds dating tags and refuses silent truncation", () => {
  const ok = guardedEntry({ promptId: "free:imported", question: "invented", transcript: "Invented words.", tags: ["imported", "own-words"], provenance: { sourceId: "X-001e", date: "1966-07-01" } }, opts);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.payload.tags, ["imported", "own-words", "dated", "1966", "X-001e"]);
  assert.deepEqual(ok.payload.provenance, { sourceId: "X-001e", date: "1966-07-01" });

  const long = guardedEntry({ transcript: "x".repeat(JOURNAL_TRANSCRIPT_CAP + 1), provenance: { sourceId: "X-001", date: "1964" } }, opts);
  assert.deepEqual(long.refusals.map((r) => r.code), ["transcript-too-long"]);
  const many = guardedEntry({ transcript: "x", tags: Array.from({ length: 10 }, (_, i) => `t${i}`), provenance: { sourceId: "X-001", date: "1964" } }, opts);
  assert.deepEqual(many.refusals.map((r) => r.code), ["tags-overflow"]);
  const bad = guardedEntry({ transcript: "x", provenance: { sourceId: "X-004", date: "1964" } }, opts);
  assert.deepEqual(bad.refusals.map((r) => r.code), ["source-heldout"]);
});

// ---- loaders ---------------------------------------------------------------

test("loaders: manifest boundary, routing snapshot, explicit overrides, clear errors", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "e2-guard-"));
  try {
    assert.throws(() => loadBoundary("test-twin", { root }), /No boundary for test-twin: cannot read/);
    mkdirSync(path.join(root, "characters", "test-twin"), { recursive: true });
    writeFileSync(path.join(root, "characters", "test-twin", "manifest.json"), JSON.stringify({ twin: { specVersion: "v1.0" } }));
    assert.throws(() => loadBoundary("test-twin", { root }), /manifest.twin.boundary is not set/);
    writeFileSync(path.join(root, "characters", "test-twin", "manifest.json"), JSON.stringify({ twin: { boundary: BOUNDARY } }));
    assert.equal(loadBoundary("test-twin", { root }), BOUNDARY);

    assert.throws(() => loadRouting("test-twin", { root }), /Cannot read routing snapshot/);
    mkdirSync(path.join(root, "resources", "test-twin"), { recursive: true });
    writeFileSync(path.join(root, "resources", "test-twin", "routing.json"), JSON.stringify(ROUTING));
    assert.equal(loadRouting("test-twin", { root }).sources["X-001"].peak_twin_use, "corpus");
    assert.throws(() => loadRouting("other-twin", { root, file: "resources/test-twin/routing.json" }), /is for test-twin, not other-twin/);
    assert.throws(() => loadBoundary("../evil", { root }), /Invalid twin id/);

    const ctx = loadGuardContext("test-twin", { root });
    assert.equal(ctx.boundarySource, "manifest");
    assert.equal(loadGuardContext("test-twin", { root, boundary: "1966" }).boundary, "1966-12-31");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
