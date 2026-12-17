// The per-turn shape line. In a scene it may ask for action beats; in testimony
// it describes the spoken reply alone. The smoke driver records which shape the
// director chose. Pure functions only — nothing here calls the server or a model.
import test from "node:test";
import assert from "node:assert/strict";
import { SHAPES, TESTIMONY_SHAPES, normalizeShape, shapeText } from "../server/lib/cast.js";
import { parseChatStream, result } from "../scripts/twin-smoke.mjs";

const sse = (...events) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");

test("every shape the director can choose has a testimony text", () => {
  assert.deepEqual(Object.keys(TESTIMONY_SHAPES).sort(), Object.keys(SHAPES).sort());
  for (const key of Object.keys(SHAPES)) assert.ok(TESTIMONY_SHAPES[key].trim(), key);
});

test("a testimony shape text describes speech and nothing else", () => {
  for (const [key, text] of Object.entries(TESTIMONY_SHAPES)) {
    assert.ok(!/\*/.test(text), `${key}: no asterisks`);
    assert.ok(!/\b(action|beat|beats|gesture|narrat\w*)\b/i.test(text), `${key}: speech only`);
  }
});

test("in testimony the smallest shape still has words in it", () => {
  assert.equal(shapeText("silence", "testimony"), shapeText("word", "testimony"));
  assert.match(shapeText("silence", "testimony"), /spoken/);
});

test("the scene texts are unchanged and remain the default", () => {
  for (const key of Object.keys(SHAPES)) {
    assert.equal(shapeText(key), SHAPES[key]);
    assert.equal(shapeText(key, "scene"), SHAPES[key]);
    assert.notEqual(shapeText(key, "testimony"), SHAPES[key], key);
  }
  assert.match(SHAPES.silence, /\*asterisks\*/);
});

test("an unknown shape has no text in either mode", () => {
  assert.equal(shapeText("aria"), "");
  assert.equal(shapeText("aria", "testimony"), "");
  assert.equal(shapeText(null, "testimony"), "");
  assert.equal(normalizeShape("aria"), null);
});

test("the smoke driver records the director's shape for the twin's turn", () => {
  const body = sse(
    { type: "director", speaker: "other", shape: "full", note: "(full)" },
    { type: "director", speaker: "twin-a", shape: "short", note: "fixture note (short)" },
    { type: "speaker_done", speaker: "twin-a", text: "First take." },
    { type: "director", speaker: "twin-a", note: "Retake — fixture." },
    { type: "speaker_done", speaker: "twin-a", text: "Second take." },
  );
  const parsed = parseChatStream(body, "twin-a");
  assert.deepEqual(parsed, { reply: "Second take.", recalled: 0, shape: "short" });
  assert.equal(result({ id: "p1" }, 1, 2, null, parsed).shape, "short");
  assert.ok(!JSON.stringify(parsed).includes("fixture note"), "the director's note is not kept");
});

test("no director shape in the stream means no shape field", () => {
  const parsed = parseChatStream(sse({ type: "speaker_done", speaker: "twin-a", text: "Hello." }), "twin-a");
  assert.deepEqual(parsed, { reply: "Hello.", recalled: 0 });
  assert.equal("shape" in result({ id: "p1" }, 1, 2, null, parsed), false);
});
