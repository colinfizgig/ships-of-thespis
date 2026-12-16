// The dossier quote repair replaces a loosely-matching quote with the journal's
// own characters, and never rewrites a quote that matches nowhere.
import test from "node:test";
import assert from "node:assert/strict";
import { exactSpan, looseWithMap } from "../scripts/dossier-quote-repair.mjs";

const collapse = (text) => String(text).replace(/\s+/g, " ").trim();
const body = (id, text) => { const strict = collapse(text); return { id, strict, ...looseWithMap(strict) }; };
const bodies = [
  body("e1", "The Fixture said: “Æsop was a   plain man,” and no more."),
  body("e2", "A second fixture line, with a Capital in the middle; then it ends."),
];

test("a verbatim quote is left as it is", () => {
  const span = exactSpan("with a Capital in the middle", bodies);
  assert.equal(span.already, true);
  assert.equal(span.text, "with a Capital in the middle");
  assert.equal(span.entryId, "e2");
});

test("case and trailing punctuation changed by a model are restored from the journal", () => {
  const span = exactSpan("With a capital in the middle.", bodies);
  assert.equal(span.already, false);
  assert.equal(span.text, "with a Capital in the middle");
});

test("straightened quotes, a split ligature and collapsed spaces map back to the source characters", () => {
  const span = exactSpan("\"aesop was a plain man,\"", bodies);
  assert.equal(span.already, false);
  assert.equal(span.text, "Æsop was a plain man");
  assert.ok(bodies[0].strict.includes(span.text));
});

test("the repaired text is always a substring of the entry it came from", () => {
  for (const q of ["THE FIXTURE SAID", "a second fixture line,", "then it ends"]) {
    const span = exactSpan(q, bodies);
    assert.ok(span, q);
    assert.ok(bodies.find((b) => b.id === span.entryId).strict.includes(span.text), q);
  }
});

test("a quote that matches nowhere is not rewritten", () => {
  assert.equal(exactSpan("words that no entry holds", bodies), null);
  assert.equal(exactSpan("   ", bodies), null);
});

test("the entry a note is tied to is preferred when two entries hold the words", () => {
  const two = [body("a", "the same words here"), body("b", "the same words here")];
  assert.equal(exactSpan("The same words", two, "b").entryId, "b");
});
