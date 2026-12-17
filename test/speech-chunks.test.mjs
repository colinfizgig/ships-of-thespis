// Speakable chunks for the synthetic voice (src/lib/speech-chunks.js).
// All test sentences are invented for this file.
import test from "node:test";
import assert from "node:assert/strict";
import { chunkReply, speakableText, splitSentences, FIRST_CHUNK_CHARS, LATER_CHUNK_CHARS } from "../src/lib/speech-chunks.js";

const words = (s) => s.split(/\s+/).filter(Boolean);

// Every chunk, rejoined, must give back exactly the speakable words in order.
function assertLossless(text, chunks) {
  assert.deepEqual(words(chunks.join(" ")), words(speakableText(text)));
}

test("empty and wordless input give no chunks", () => {
  assert.deepEqual(chunkReply(""), []);
  assert.deepEqual(chunkReply("   \n\n  "), []);
  assert.deepEqual(chunkReply(undefined), []);
  assert.deepEqual(chunkReply("*He bows.*"), []);
  assert.deepEqual(chunkReply("— … —"), []);
});

test("action beats are removed, words around them kept", () => {
  const text = "*She sets down the lantern.* The road is longer than it looks. *A pause.* We walk at dawn.";
  assert.equal(speakableText(text), "The road is longer than it looks. We walk at dawn.");
  const mid = "Well, *coughing* that is the whole of it.";
  assert.equal(speakableText(mid), "Well, that is the whole of it.");
});

test("markdown markers are stripped", () => {
  const text = "# A heading\n**Bold words** and _soft words_ and `code`.\n- a listed thing\n1. a numbered thing\n> a quoted line\nSee [the map](http://example.invalid/map).";
  const out = speakableText(text);
  assert.ok(!/[*_`#>\[\]()]/.test(out), out);
  assert.match(out, /Bold words and soft words and code\./);
  assert.match(out, /a listed thing/);
  assert.match(out, /a numbered thing/);
  assert.match(out, /See the map\./);
  assert.ok(!out.includes("example.invalid"));
  assert.equal(speakableText("keep snake_case_names intact"), "keep snake_case_names intact");
});

test("sentences split at full stops, questions and exclamations", () => {
  assert.deepEqual(splitSentences("The kettle sang. Did you hear it? Of course you did!"), [
    "The kettle sang.",
    "Did you hear it?",
    "Of course you did!",
  ]);
});

test("abbreviations and initials do not end a sentence", () => {
  assert.deepEqual(splitSentences("Mr. Pellow and Dr. Quist met at St. Agnes. They argued."), [
    "Mr. Pellow and Dr. Quist met at St. Agnes.",
    "They argued.",
  ]);
  assert.deepEqual(splitSentences("Spices, e.g. clove, travel far. So do rumours."), ["Spices, e.g. clove, travel far.", "So do rumours."]);
  assert.deepEqual(splitSentences("The ledger was signed by H. M. Tarrow in person. Nobody believed it."), [
    "The ledger was signed by H. M. Tarrow in person.",
    "Nobody believed it.",
  ]);
  assert.deepEqual(splitSentences("She sailed to the U.S. Navy yard at noon. It rained."), [
    "She sailed to the U.S. Navy yard at noon.",
    "It rained.",
  ]);
  assert.deepEqual(splitSentences("Turn to No. 4 in the hymnal. I said no. Then I left."), [
    "Turn to No. 4 in the hymnal.",
    "I said no.",
    "Then I left.",
  ]);
  assert.deepEqual(splitSentences("Bring rope, tar, nails, etc. The boat leaks."), ["Bring rope, tar, nails, etc.", "The boat leaks."]);
  assert.deepEqual(splitSentences("It cost 3.50 at the fair. Cheap."), ["It cost 3.50 at the fair.", "Cheap."]);
});

test("ellipses break only before a capital", () => {
  assert.deepEqual(splitSentences("Well... perhaps not. I wonder… Yes, I do."), ["Well... perhaps not.", "I wonder…", "Yes, I do."]);
});

test("quotation marks after the full stop stay with their sentence", () => {
  assert.deepEqual(splitSentences('He said, "Leave the gate open." Then he went. “Who knows?” she asked.'), [
    'He said, "Leave the gate open."',
    "Then he went.",
    "“Who knows?” she asked.",
  ]);
  assert.deepEqual(splitSentences("She called it ‘the long road.’ It was short."), ["She called it ‘the long road.’", "It was short."]);
});

test("line breaks end a sentence even without punctuation", () => {
  assert.deepEqual(splitSentences("First line without a stop\nSecond line."), ["First line without a stop", "Second line."]);
});

test("the first chunk is short; later chunks are larger; none exceed the limits", () => {
  const sentence = (n) => `This is invented sentence number ${n}, which wanders a little before it stops.`;
  const text = Array.from({ length: 14 }, (_, i) => sentence(i + 1)).join(" ");
  const chunks = chunkReply(text, { maxChars: 600 });
  assert.ok(chunks.length >= 3);
  assert.ok(chunks[0].length <= FIRST_CHUNK_CHARS, `first ${chunks[0].length}`);
  assert.ok(splitSentences(chunks[0]).length <= 2);
  for (const chunk of chunks.slice(1)) assert.ok(chunk.length <= LATER_CHUNK_CHARS, `later ${chunk.length}`);
  assert.ok(chunks[1].length > chunks[0].length, "later chunks carry more");
  assertLossless(text, chunks);
});

test("a short reply is one chunk", () => {
  assert.deepEqual(chunkReply("Good evening. *nods* Sit down."), ["Good evening. Sit down."]);
});

test("one very long sentence splits at soft breaks and never inside a word", () => {
  const clause = "the carts rolled past the mill and the miller counted them";
  const text = `${Array.from({ length: 12 }, () => clause).join(", ")}; and then the evening came.`;
  const chunks = chunkReply(text, { maxChars: 600 });
  assert.ok(chunks.length > 2);
  assert.ok(chunks[0].length <= FIRST_CHUNK_CHARS);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= LATER_CHUNK_CHARS);
    // Each chunk ends on a whole word (punctuation or a letter that ends a word of the source).
    assert.match(chunk, /[\p{L},;.]$/u);
  }
  // Soft breaks: the first chunk ends at a comma, not mid-clause.
  assert.match(chunks[0], /,$/);
  const sourceWords = new Set(words(speakableText(text)));
  for (const chunk of chunks) for (const w of words(chunk)) assert.ok(sourceWords.has(w), `split word: ${w}`);
  assertLossless(text, chunks);
});

test("a long sentence without punctuation breaks at a space", () => {
  const text = Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ");
  const chunks = chunkReply(text);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= LATER_CHUNK_CHARS);
    for (const w of words(chunk)) assert.match(w, /^word\d+$/);
  }
  assertLossless(text, chunks);
});

test("maxChars smaller than the defaults is respected", () => {
  const text = "A small boat came in. It carried salt and letters and a cat. The harbour master wrote it all down, slowly, in a fine hand. Then the tide turned.";
  const chunks = chunkReply(text, { maxChars: 50 });
  for (const chunk of chunks) assert.ok(chunk.length <= 50, `${chunk.length}: ${chunk}`);
  assertLossless(text, chunks);
});

test("paragraphs and beats together", () => {
  const text = "*He looks up.*\n\nYou came back. I thought you would not.\n\n*He stands.* Sit, then. There is soup.";
  const chunks = chunkReply(text);
  assert.equal(chunks[0], "You came back. I thought you would not.");
  assertLossless(text, chunks);
  for (const chunk of chunks) assert.ok(!chunk.includes("*"));
});
