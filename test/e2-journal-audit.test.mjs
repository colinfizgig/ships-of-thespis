// E2 — journal audit on a temp fixture journal: one good entry, one of each
// violation, and one entry without provenance. Text is invented.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AUDIT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "journal-audit.mjs");
const root = mkdtempSync(path.join(os.tmpdir(), "e2-audit-"));
after(() => rmSync(root, { recursive: true, force: true }));

const TWIN = "audit-twin";
const src = (over = {}) => ({ date_iso: "1964", tier: "T1-own-pen", peak_twin_use: "corpus", acquired: true, heldout_full: false, heldout_peak: false, ...over });
const routing = { twin: TWIN, boundary: "1969-12-31", exportedAt: "2026-12-15T00:00:00Z", inputs: {}, sources: { "X-001": src(), "X-003": src({ peak_twin_use: "witness-pile" }), "X-004": src({ heldout_peak: true }) } };

const SECRET = "INVENTED-TRANSCRIPT-MARKER";
const fixtures = {
  "00000000-0000-0000-0000-000000000001": { sourceId: "X-001e", date: "1966-07-01" }, // good (strip-letter)
  "00000000-0000-0000-0000-000000000002": undefined, // no provenance
  "00000000-0000-0000-0000-000000000003": { sourceId: "X-001" }, // date-missing
  "00000000-0000-0000-0000-000000000004": { sourceId: "X-001", date: "Apr 1967" }, // date-unparseable
  "00000000-0000-0000-0000-000000000005": { sourceId: "X-001", date: "1970" }, // date-after-boundary
  "00000000-0000-0000-0000-000000000006": { date: "1964" }, // source-missing
  "00000000-0000-0000-0000-000000000007": { sourceId: "Z-999", date: "1964" }, // source-unknown
  "00000000-0000-0000-0000-000000000008": { sourceId: "X-004", date: "1964" }, // source-heldout
  "00000000-0000-0000-0000-000000000009": { sourceId: "X-003", date: "1964" }, // routing-not-corpus
};

function writeTwin(twin, { manifest, withRouting = true, entries = {} }) {
  const dir = path.join(root, "characters", twin);
  mkdirSync(path.join(dir, "journal", "entries"), { recursive: true });
  if (manifest) writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  if (withRouting) {
    mkdirSync(path.join(root, "resources", twin), { recursive: true });
    writeFileSync(path.join(root, "resources", twin, "routing.json"), JSON.stringify({ ...routing, twin }));
  }
  for (const [id, provenance] of Object.entries(entries)) {
    const entry = { id, at: "2026-12-15T00:00:00.000Z", promptId: "free:imported", setId: "free", question: "Invented question", modality: "typed", transcript: `${SECRET} ${id}`, audio: null, asrModel: null, edited: false, tags: [] };
    if (provenance) entry.provenance = provenance;
    writeFileSync(path.join(dir, "journal", "entries", `${id}.json`), JSON.stringify(entry));
  }
}

const run = (...args) => spawnSync(process.execPath, [AUDIT, "--root", root, ...args], { encoding: "utf8" });

test("audit flags every violation and the entry without provenance, by id, never by text", () => {
  writeTwin(TWIN, { manifest: { twin: { boundary: "1969-12-31" } }, entries: fixtures });
  const r = run("--twin", TWIN);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(!r.stdout.includes(SECRET), "audit output must not contain transcript text");
  assert.ok(!r.stdout.includes("Invented question"), "audit output must not contain question text");
  assert.match(r.stdout, /9 entries, 1 clean, 8 in violation/);
  const ids = Object.keys(fixtures).slice(1);
  for (const id of ids) assert.ok(r.stdout.includes(id), `violation ${id} listed`);
  assert.ok(!r.stdout.includes(`${Object.keys(fixtures)[0]}:`), "the good entry is not listed as a violation");

  const j = JSON.parse(run("--twin", TWIN, "--json").stdout);
  assert.deepEqual(j.byCode, {
    "provenance-missing": 1,
    "date-missing": 1,
    "date-unparseable": 1,
    "date-after-boundary": 1,
    "source-missing": 1,
    "source-unknown": 1,
    "source-heldout": 1,
    "routing-not-corpus": 1,
  });
  assert.equal(j.clean, 1);
  assert.deepEqual(j.resolvedBy, { "strip-letter": 1, exact: 5 });
  assert.equal(j.bySource["X-001e"].violations, 0);
  assert.equal(j.bySource["X-001"].violations, 3);
  assert.equal(j.violations.find((v) => v.id.endsWith("02")).codes[0], "provenance-missing");
});

test("a clean journal exits 0", () => {
  writeTwin("clean-twin", { manifest: { twin: { boundary: "1969-12-31" } }, entries: { "00000000-0000-0000-0000-00000000000a": { sourceId: "X-001", date: "1969" } } });
  const r = run("--twin", "clean-twin");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /1 entries, 1 clean, 0 in violation/);
});

test("--boundary overrides the manifest", () => {
  writeTwin("override-twin", { manifest: { twin: { boundary: "1969-12-31" } }, entries: { "00000000-0000-0000-0000-00000000000b": { sourceId: "X-001", date: "1966" } } });
  assert.equal(run("--twin", "override-twin").status, 0);
  const r = run("--twin", "override-twin", "--boundary", "1965-12-31");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /date-after-boundary/);
});

test("an empty journal runs cleanly and says so (no routing needed)", () => {
  writeTwin("empty-twin", { manifest: { twin: { boundary: "1969-12-31" } }, withRouting: false });
  const r = run("--twin", "empty-twin");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /the journal is empty \(0 entries, 0 violations\)/);
  // no character folder at all, explicit boundary
  const r2 = run("--twin", "never-made", "--boundary", "1969-12-31");
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /the journal is empty/);
});

test("a twin with no boundary is a clear error, never a pass", () => {
  writeTwin("noboundary-twin", { manifest: { twin: { specVersion: "v1.0" } }, entries: { "00000000-0000-0000-0000-00000000000c": { sourceId: "X-001", date: "1966" } } });
  const r = run("--twin", "noboundary-twin");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /No boundary for noboundary-twin: manifest.twin.boundary is not set/);
  const r2 = run("--twin", "never-made");
  assert.equal(r2.status, 2);
  assert.match(r2.stderr, /No boundary for never-made/);
});

test("entries but no routing snapshot is an error", () => {
  writeTwin("norouting-twin", { manifest: { twin: { boundary: "1969-12-31" } }, withRouting: false, entries: { "00000000-0000-0000-0000-00000000000d": { sourceId: "X-001", date: "1966" } } });
  const r = run("--twin", "norouting-twin");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Cannot read routing snapshot/);
});
