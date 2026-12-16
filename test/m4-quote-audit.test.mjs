// M4: the dossier quote audit (scripts/dossier-quote-audit.mjs, pure part).
// Invented entries and quotes only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { auditQuotes } from "../scripts/dossier-quote-audit.mjs";

const ENTRIES = [
  { id: "entry-a", transcript: "The tide came in at noon,\nand the gulls\tcomplained about it.\n\nI wrote nothing that day." },
  { id: "entry-b", transcript: "A lantern needs oil, and a keeper needs patience. Both run out." },
];

test("verbatim quotes pass, whitespace and enclosing quote marks aside", () => {
  const dossier = {
    quotes: ["the gulls complained about it", "“A lantern needs oil, and a keeper needs patience.”"],
    evidence: [
      { type: "habits", note: "n", quote: "I wrote nothing that day.", from: { entryId: "entry-a" } },
      { type: "work", note: "n", quote: "" },
      { type: "work", note: "n", quote: "Both run out." },
    ],
  };
  const result = auditQuotes(dossier, ENTRIES);
  assert.equal(result.checked, 4);
  assert.equal(result.passed, 4);
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.misattributed, []);
});

test("altered quotes fail, located by index; loose-only matches are marked", () => {
  const dossier = {
    quotes: ["the gulls complained about it", "the gulls complained loudly about it", "THE TIDE CAME IN AT NOON"],
    evidence: [{ type: "habits", note: "n", quote: "A lantern needs oil and a keeper needs patience" }],
  };
  const result = auditQuotes(dossier, ENTRIES);
  assert.equal(result.checked, 4);
  assert.equal(result.passed, 1);
  assert.deepEqual(result.failures, [
    { where: "quotes", index: 1, looseOnly: false },
    { where: "quotes", index: 2, looseOnly: true },
    { where: "evidence", index: 0, looseOnly: false },
  ]);
});

test("a quote spanning two entries is not verbatim in either", () => {
  const result = auditQuotes({ quotes: ["I wrote nothing that day. A lantern needs oil"] }, ENTRIES);
  assert.equal(result.failures.length, 1);
});

test("a note tied to the wrong entry is reported as a warning, not a failure", () => {
  const result = auditQuotes({ evidence: [{ quote: "Both run out.", from: { entryId: "entry-a" } }] }, ENTRIES);
  assert.equal(result.failures.length, 0);
  assert.deepEqual(result.misattributed, [{ where: "evidence", index: 0, entryId: "entry-a" }]);
});
