// E2 — provenance on journal entries. journal.js -> consent.js resolves
// characters/ from process.cwd() at import time, so this file moves into a
// temp fixture before importing it (node --test runs each file in its own
// process). bank.js resolves the question bank from its own path, so the
// coverage recompute inside addEntry still works. Text is invented.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const originalCwd = process.cwd();
const root = mkdtempSync(path.join(os.tmpdir(), "e2-journal-"));
process.chdir(root);
const { addEntry, editEntry, readIndex, normalizeProvenance } = await import("../server/lib/twin/journal.js");

after(() => {
  process.chdir(originalCwd);
  rmSync(root, { recursive: true, force: true });
});

const OLD_ENTRY_KEYS = ["id", "at", "promptId", "setId", "question", "modality", "transcript", "audio", "asrModel", "edited", "tags"];
const OLD_ROW_KEYS = ["id", "at", "promptId", "setId", "modality", "chars", "scanned"];
const readStored = (twin, id) => JSON.parse(readFileSync(path.join(root, "characters", twin, "journal", "entries", `${id}.json`), "utf8"));

test("without provenance the entry and index row keep exactly the old shape", async () => {
  const { entry, index } = await addEntry("e2-plain", { promptId: "free:imported", question: "An invented question", transcript: "  Invented words for a test.  ", tags: ["imported", 7, "own-words"] }, []);
  assert.deepEqual(Object.keys(entry), OLD_ENTRY_KEYS);
  const expected = { id: entry.id, at: entry.at, promptId: "free:imported", setId: "free", question: "An invented question", modality: "typed", transcript: "Invented words for a test.", audio: null, asrModel: null, edited: false, tags: ["imported", "own-words"] };
  assert.deepEqual(entry, expected);
  assert.deepEqual(readStored("e2-plain", entry.id), expected);
  const row = index.entries.find((r) => r.id === entry.id);
  assert.deepEqual(Object.keys(row), OLD_ROW_KEYS);
  assert.ok(!("provenance" in row));
  // explicit null is the same as absent
  const { entry: e2 } = await addEntry("e2-plain", { promptId: "free:imported", transcript: "More invented words.", provenance: null }, []);
  assert.deepEqual(Object.keys(e2), OLD_ENTRY_KEYS);
});

test("with provenance: normalised, stored on the entry, minimum on the index row", async () => {
  const provenance = {
    sourceId: "  X-001e ",
    date: "1966-07-01",
    tier: "T2-own-voice",
    register: "spoken",
    file: "resources/test-twin/sources/invented.attributed.json",
    sha256: "ABCDEF0123",
    transcriptVersion: 3,
    from: 12.5,
    to: "00:04:50",
    page: 31,
    confirmation: "XX 2026-12-15 (delegated: invented)",
    unknownKey: "dropped",
    tierExtra: { nested: true },
    register2: 5,
  };
  const { entry, index } = await addEntry("e2-prov", { promptId: "free:imported", question: "Q", transcript: "Invented answer.", modality: "voice", tags: ["imported"], provenance }, []);
  const expectedProv = { sourceId: "X-001e", date: "1966-07-01", tier: "T2-own-voice", register: "spoken", file: "resources/test-twin/sources/invented.attributed.json", sha256: "abcdef0123", confirmation: "XX 2026-12-15 (delegated: invented)", transcriptVersion: 3, from: 12.5, to: "00:04:50", page: 31 };
  assert.deepEqual(entry.provenance, expectedProv);
  assert.deepEqual(Object.keys(entry), [...OLD_ENTRY_KEYS, "provenance"]);
  assert.deepEqual(readStored("e2-prov", entry.id).provenance, expectedProv);
  const row = index.entries.find((r) => r.id === entry.id);
  assert.deepEqual(row.provenance, { sourceId: "X-001e", date: "1966-07-01" });
  assert.deepEqual((await readIndex("e2-prov")).entries.find((r) => r.id === entry.id).provenance, { sourceId: "X-001e", date: "1966-07-01" });
  // a transcript correction keeps the provenance
  const { entry: edited } = await editEntry("e2-prov", entry.id, "Corrected invented answer.");
  assert.deepEqual(edited.provenance, expectedProv);
});

test("provenance normalisation: caps, empties, types; addEntry does not guard dates", async () => {
  assert.equal(normalizeProvenance(undefined), null);
  assert.equal(normalizeProvenance(null), null);
  assert.deepEqual(normalizeProvenance({}), {});
  assert.deepEqual(normalizeProvenance({ sourceId: "   ", date: "", from: Number.NaN, to: Infinity, page: "" }), {});
  const capped = normalizeProvenance({ sourceId: "S".repeat(100), file: "f".repeat(1000), confirmation: "c".repeat(1000), from: "9".repeat(100) });
  assert.equal(capped.sourceId.length, 64);
  assert.equal(capped.file.length, 400);
  assert.equal(capped.confirmation.length, 300);
  assert.equal(capped.from.length, 40);
  await assert.rejects(addEntry("e2-bad", { transcript: "x", provenance: "X-001" }, []), /provenance must be an object/);
  await assert.rejects(addEntry("e2-bad", { transcript: "x", provenance: ["X-001"] }, []), /provenance must be an object/);
  // The guard is not enforced in addEntry: a post-boundary date is stored (the audit catches it).
  const { entry } = await addEntry("e2-bad", { transcript: "x", provenance: { sourceId: "X-001", date: "1975" } }, []);
  assert.equal(entry.provenance.date, "1975");
});

test("the transcript cap is 80,000, equal in journal and guard, and still truncates silently", async () => {
  const journal = await import("../server/lib/twin/journal.js");
  const guard = await import("../scripts/lib/boundary-guard.mjs");
  assert.equal(journal.JOURNAL_TRANSCRIPT_CAP, 80000);
  assert.equal(guard.JOURNAL_TRANSCRIPT_CAP, journal.JOURNAL_TRANSCRIPT_CAP, "the guard's copy must not drift from the journal's");
  const whole = await addEntry("e2-cap", { transcript: "y".repeat(66089), provenance: { sourceId: "X-001", date: "1964" } }, []);
  assert.equal(whole.entry.transcript.length, 66089, "the largest staged unit fits whole");
  const { entry } = await addEntry("e2-cap2", { transcript: "y".repeat(journal.JOURNAL_TRANSCRIPT_CAP + 5000), provenance: { sourceId: "X-001", date: "1964" } }, []);
  assert.equal(entry.transcript.length, journal.JOURNAL_TRANSCRIPT_CAP);
  assert.equal(readdirSync(path.join(root, "characters", "e2-cap", "journal", "entries")).length, 1);
});
