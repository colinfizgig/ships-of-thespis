// The smoke driver records the recall condition: the embedder by the chat
// route's own rule, and a per-reply count of recalled notes (never their text).
// Pure functions only — nothing here calls the server or a model.
import test from "node:test";
import assert from "node:assert/strict";
import { describeEmbedder, normalizeProbes, parseChatStream } from "../scripts/twin-smoke.mjs";

const sse = (...events) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");

test("the reply is the last speaker_done and the recall count sums the twin's recalled items", () => {
  const body = sse(
    { type: "recalled", speaker: "twin-a", items: [{ id: "n1", text: "fixture note one" }, { id: "n2", text: "fixture note two" }] },
    { type: "speaker_start", speaker: "twin-a" },
    { type: "speaker_done", speaker: "twin-a", text: "First take." },
    { type: "speaker_retract", speaker: "twin-a" },
    { type: "speaker_done", speaker: "twin-a", text: "Second take." },
  );
  const parsed = parseChatStream(body, "twin-a");
  assert.deepEqual(parsed, { reply: "Second take.", recalled: 2 });
  assert.ok(!JSON.stringify(parsed).includes("fixture note"), "no note text is kept");
});

test("no recalled event means zero; another speaker's events are ignored; partial lines are skipped", () => {
  const body = sse({ type: "recalled", speaker: "other", items: [{ id: "x" }] }, { type: "speaker_done", speaker: "twin-a", text: "Hello." }) + "data: {\"type\":\"delt";
  assert.deepEqual(parseChatStream(body, "twin-a"), { reply: "Hello.", recalled: 0 });
});

test("a stream with no reply records recalled as null (an error event is the probe's error)", () => {
  assert.deepEqual(parseChatStream(sse({ type: "error", error: "x" }), "twin-a"), { reply: "", recalled: null, error: "x" });
  assert.deepEqual(parseChatStream("", "twin-a"), { reply: "", recalled: null });
});

test("the embedder follows the chat route's rule", () => {
  const local = { id: "ollama:fixture-embed" };
  const cloud = { id: "openai:fixture-embed" };
  assert.equal(describeEmbedder({ settings: { retrieval: { enabled: false } }, embedder: local }), "off");
  assert.equal(describeEmbedder({ settings: {}, embedder: null }), "none");
  assert.equal(describeEmbedder({ settings: {}, embedder: local }), "ollama:fixture-embed");
  assert.equal(describeEmbedder({ settings: {}, embedder: local, requiresLocalEmbed: true }), "ollama:fixture-embed");
  assert.equal(describeEmbedder({ settings: {}, embedder: cloud, requiresLocalEmbed: true }), "none");
  assert.equal(describeEmbedder({ settings: {}, embedder: cloud }), "openai:fixture-embed");
});

test("a probes file may carry a provenance entry; a malformed probe is refused", () => {
  const probes = normalizeProbes([{ provenance: "seats-side fixture" }, { id: "a", text: "Hello?" }]);
  assert.deepEqual(probes, [{ id: "a", text: "Hello?" }]);
  assert.deepEqual(normalizeProbes({ probes: [{ id: "b", text: "Hi." }] }).map((p) => p.id), ["b"]);
  assert.throws(() => normalizeProbes([{ id: "a" }]), /string id and text/);
  assert.throws(() => normalizeProbes([{ provenance: "only" }]), /no probes/);
  assert.throws(() => normalizeProbes({}), /array/);
});
