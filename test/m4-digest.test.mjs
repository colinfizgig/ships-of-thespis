// M4: the evidence digest. Default output must be byte-identical to the
// function as it stood before the cloud mint (snapshotted below); the full
// digest (opt-in) carries every note and every quote. Invented fixtures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FULL_DIGEST_CHARS, digestFor, evidenceDigest } from "../server/wizard/steps.js";

// Verbatim copy of evidenceDigest at HEAD 3be5ba4 (before M4).
function legacyDigest(dossier, maxChars = 9000) {
  if (!dossier || !Array.isArray(dossier.evidence) || !dossier.evidence.length) return "";
  const byType = {};
  for (const note of dossier.evidence) {
    (byType[note.type] ||= []).push(note);
  }
  const parts = [];
  for (const [type, notes] of Object.entries(byType)) {
    parts.push(`## ${type}\n${notes.slice(0, 14).map((n) => `- ${n.note}${n.quote ? ` — "${n.quote}"` : ""}`).join("\n")}`);
  }
  if (Array.isArray(dossier.quotes) && dossier.quotes.length) {
    parts.push(`## the character's own words\n${dossier.quotes.slice(0, 20).map((q) => `- "${q}"`).join("\n")}`);
  }
  let text = parts.join("\n\n");
  if (text.length > maxChars) text = text.slice(0, maxChars) + "\n…(evidence truncated)";
  return text;
}

const TYPES = ["habits", "opinions", "work", "speech", "values"];
function fixture(count, { withFrom = false } = {}) {
  const evidence = [];
  for (let i = 0; i < count; i++) {
    evidence.push({
      type: TYPES[i % TYPES.length],
      note: `Invented note number ${i} about the keeper of an invented lighthouse.`,
      quote: i % 3 === 0 ? `invented phrase ${i}` : "",
      passage: i,
      ...(withFrom ? { from: { entryId: `entry-${i % 7}`, sourceId: `src-${i % 4}`, date: "1960-01-01", register: i % 2 ? "prose" : "talk" } } : {}),
    });
  }
  const quotes = Array.from({ length: 45 }, (_, i) => `An invented sentence of the subject's own, number ${i}.`);
  return { evidence, quotes };
}

test("default digest is identical to the pre-M4 function", () => {
  const cases = [
    null,
    {},
    { evidence: [] },
    fixture(3),
    fixture(70),
    fixture(400),
    fixture(400, { withFrom: true }),
    { evidence: fixture(20).evidence },
  ];
  for (const dossier of cases) {
    for (const max of [undefined, 9000, 14000, 500]) {
      assert.equal(max === undefined ? evidenceDigest(dossier) : evidenceDigest(dossier, max), legacyDigest(dossier, max), `max ${max}`);
    }
  }
  // Through digestFor, a draft not marked for the full digest is unchanged too.
  const draft = { mode: "twin", artifacts: { evidence: fixture(400) } };
  assert.equal(digestFor(draft, 14000), legacyDigest(draft.artifacts.evidence, 14000));
  assert.equal(digestFor({ ...draft, fullEvidenceDigest: false }, 9000), legacyDigest(draft.artifacts.evidence, 9000));
});

test("full digest carries every note, grouped by type, and every quote", () => {
  const dossier = fixture(400, { withFrom: true });
  const text = digestFor({ mode: "twin", fullEvidenceDigest: true, artifacts: { evidence: dossier } }, 14000);
  assert.ok(text.length > 14000, "not cut at the old cap");
  assert.ok(text.length < FULL_DIGEST_CHARS);
  assert.equal(text.includes("(evidence truncated)"), false);
  for (const note of dossier.evidence) assert.ok(text.includes(note.note), note.note);
  for (const quote of dossier.quotes) assert.ok(text.includes(`"${quote}"`), quote);
  // Grouped by type, in first-seen order, each with its count.
  const headers = [...text.matchAll(/^## (\w+) \((\d+)\)$/gm)].map((m) => [m[1], Number(m[2])]);
  assert.deepEqual(headers, TYPES.map((t) => [t, 80]));
  // Each note carries its source tag.
  assert.match(text, /- \[1960-01-01 · talk · src-0\] Invented note number 0 /);
});

test("full digest without provenance tags: notes as before, no tag prefix", () => {
  const dossier = fixture(30);
  const text = evidenceDigest(dossier, FULL_DIGEST_CHARS, { full: true });
  assert.match(text, /^## habits \(6\)\n- Invented note number 0 /);
  for (const note of dossier.evidence) assert.ok(text.includes(note.note));
});
