// C1: Claude (provider "anthropic") as a settings-chosen voice and utility
// seat — resolution, the request actually sent, stop-reason handling, the
// context budget, settings that never expose a key — against a stand-in
// Anthropic client and a stubbed fetch (no network). All text is invented.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const FAKE_KEY = "sk-ant-test-key-not-real-0000";
const savedKey = process.env.ANTHROPIC_API_KEY;
process.env.ANTHROPIC_API_KEY = FAKE_KEY;

// Stubbed fetch: only the local Ollama tag probe answers; anything else
// fails loudly, so no test can reach a network.
const realFetch = globalThis.fetch;
const fetched = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  fetched.push(u);
  if (u === "http://localhost:11434/api/tags") {
    return new Response(JSON.stringify({ models: [{ name: "gemma4:26b" }, { name: "nomic-embed-text:latest" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  throw new Error(`network refused in tests: ${u}`);
};

const providers = await import("../server/lib/providers.js");
const { chatCompletion, resolveActive, resolveProviders, setAnthropicClientFactory, voiceMaxTokens, describeSeats, describeProvider, ANTHROPIC_UTILITY_FLOOR } = providers;
const { publicSettings, sanitizePatch } = await import("../server/routes/settings.js");
const { fitsContext } = await import("../server/routes/chat.js");

after(() => {
  setAnthropicClientFactory(null);
  globalThis.fetch = realFetch;
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

// Stand-in client: records every request; replies from a queue.
let requests = [];
let replies = [];
let createCalls = 0;
function message({ text = "An invented reply.", stop_reason = "end_turn", stop_details = null } = {}) {
  return {
    model: "claude-sonnet-5-5",
    content: text ? [{ type: "thinking", thinking: "" }, { type: "text", text }] : [{ type: "thinking", thinking: "" }],
    stop_reason,
    stop_details,
    usage: { input_tokens: 40, output_tokens: 12 },
  };
}
setAnthropicClientFactory(() => ({
  messages: {
    create: async (req) => { createCalls += 1; requests.push({ ...req, streamed: false }); return replies.shift() || message(); },
    stream: (req, opts) => {
      requests.push({ ...req, streamed: true });
      const reply = replies.shift() || message();
      const handlers = {};
      return {
        on(event, fn) { handlers[event] = fn; return this; },
        finalMessage: async () => {
          if (opts?.signal?.aborted) throw Object.assign(new Error("Request was aborted."), { name: "Error" });
          if (reply instanceof Error) throw reply;
          for (const b of reply.content) if (b.type === "text") handlers.text?.(b.text);
          return reply;
        },
      };
    },
  },
}));

beforeEach(() => {
  requests = [];
  replies = [];
  createCalls = 0;
  process.env.ANTHROPIC_API_KEY = FAKE_KEY;
});

const BASE = {
  provider: "anthropic",
  local: { baseUrl: "", model: "gemma4:26b", contextTokens: 32768 },
  anthropic: { model: "claude-sonnet-5-5", contextTokens: 200000, maxTokens: 12000, effort: "low" },
  generation: { temperature: 0.8, maxTokens: 900 },
  utility: { enabled: false, provider: "auto", model: "", contextTokens: 8192, baseUrl: "", apiKey: "" },
};
const settingsWith = (patch = {}) => ({ ...BASE, ...patch, anthropic: { ...BASE.anthropic, ...(patch.anthropic || {}) }, utility: { ...BASE.utility, ...(patch.utility || {}) } });

// ---- resolution -------------------------------------------------------------

test("provider anthropic resolves to a Claude settings seat: model, budget, effort, no key on the object", async () => {
  const voice = await resolveActive(settingsWith(), "voice");
  assert.equal(voice.kind, "anthropic");
  assert.equal(voice.model, "claude-sonnet-5-5");
  assert.equal(voice.maxTokens, 12000);
  assert.equal(voice.effort, "low");
  assert.equal(voice.contextTokens, 200000);
  assert.equal(voice.settingsSeat, true);
  assert.equal(voice.supportsJsonMode, false);
  assert.equal(voice.apiKey, null);
  assert.equal(voice.role, "voice");
  assert.ok(!JSON.stringify(voice).includes(FAKE_KEY), "the key never rides on the provider object");
  assert.equal(providers.isLocalProvider(voice), false, "a Claude seat is never local");
});

test("defaults: an anthropic block with only a model gets 200000 context, 12000 max_tokens, effort low", async () => {
  const voice = await resolveActive({ ...BASE, anthropic: { model: "claude-opus-5-5" } }, "voice");
  assert.equal(voice.contextTokens, 200000);
  assert.equal(voice.maxTokens, 12000);
  assert.equal(voice.effort, "low");
});

test("a missing key is a clear 503 naming ANTHROPIC_API_KEY; a missing model and a bad effort are refused", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  await assert.rejects(resolveActive(settingsWith(), "voice"), (e) => e.statusCode === 503 && e.reason === "no-key" && /ANTHROPIC_API_KEY/.test(e.message) && /never stored in settings/.test(e.message));
  process.env.ANTHROPIC_API_KEY = "   ";
  await assert.rejects(resolveActive(settingsWith(), "voice"), (e) => e.reason === "no-key");
  process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  await assert.rejects(resolveActive(settingsWith({ anthropic: { model: "" } }), "voice"), (e) => e.reason === "no-model");
  await assert.rejects(resolveActive(settingsWith({ anthropic: { effort: "extreme" } }), "voice"), (e) => e.reason === "bad-effort");
});

test("auto never picks Claude: auto with a local server stays local", async () => {
  const voice = await resolveActive(settingsWith({ provider: "auto" }), "voice");
  assert.equal(voice.kind, "ollama");
});

test("utility on Claude: its own model, a budget of at least 6000, the voice block's effort unless it sets one", async () => {
  const s = settingsWith({ provider: "ollama", utility: { enabled: true, provider: "anthropic", model: "claude-opus-5-5" } });
  const { voice, utility } = await resolveProviders(s);
  assert.equal(voice.kind, "ollama");
  assert.equal(utility.kind, "anthropic");
  assert.equal(utility.model, "claude-opus-5-5");
  assert.equal(utility.role, "utility");
  assert.ok(utility.maxTokens >= ANTHROPIC_UTILITY_FLOOR);
  assert.equal(utility.effort, "low");
  const low = await resolveActive(settingsWith({ utility: { enabled: true, provider: "anthropic", model: "claude-opus-5-5", maxTokens: 500, effort: "medium" } }), "utility");
  assert.equal(low.maxTokens, 6000, "a utility budget below the floor is raised to it");
  assert.equal(low.effort, "medium");
});

test("the measurement configuration: voice on Claude, utility on local Ollama gemma4:26b at 32768", async () => {
  const s = settingsWith({ provider: "anthropic", utility: { enabled: true, provider: "ollama", model: "gemma4:26b", contextTokens: 32768 } });
  const { voice, utility } = await resolveProviders(s);
  assert.equal(voice.kind, "anthropic");
  assert.equal(voice.model, "claude-sonnet-5-5");
  assert.equal(utility.kind, "ollama");
  assert.equal(utility.model, "gemma4:26b");
  assert.equal(utility.contextTokens, 32768);
  assert.equal(providers.isLocalProvider(utility), true);
  assert.ok(fetched.every((u) => u.startsWith("http://localhost:")), "only local probes were attempted");
});

// ---- the request sent -------------------------------------------------------

const voiceCall = async (provider, extra = {}) => chatCompletion({
  tag: "speak",
  provider,
  system: "A tiny invented system prompt.",
  messages: [{ role: "user", content: "An invented question." }],
  temperature: 0.8,
  presencePenalty: 0.4,
  frequencyPenalty: 0.2,
  maxTokens: voiceMaxTokens(provider, BASE),
  stream: true,
  onDelta: () => {},
  ...extra,
});

test("the voice request: model, max_tokens 12000, output_config.effort, system top-level, no sampling parameters, streamed", async () => {
  const voice = await resolveActive(settingsWith(), "voice");
  const text = await voiceCall(voice);
  assert.equal(text, "An invented reply.");
  assert.equal(requests.length, 1);
  const req = requests[0];
  assert.equal(req.streamed, true);
  assert.equal(req.model, "claude-sonnet-5-5");
  assert.equal(req.max_tokens, 12000);
  assert.deepEqual(req.output_config, { effort: "low" });
  assert.equal(req.system, "A tiny invented system prompt.");
  assert.deepEqual(req.messages, [{ role: "user", content: "An invented question." }]);
  for (const key of ["temperature", "top_p", "top_k", "presence_penalty", "frequency_penalty", "thinking", "fallbacks", "betas", "response_format", "stream"]) {
    assert.ok(!(key in req), `${key} is not sent`);
  }
  assert.ok(!req.messages.some((m) => m.role === "system"), "system is not placed in messages");
});

test("a utility call asking for 600 tokens is sent with the 6000 floor; a non-streaming caller still gets one streamed request", async () => {
  const utility = await resolveActive(settingsWith({ utility: { enabled: true, provider: "anthropic", model: "claude-sonnet-5-5" } }), "utility");
  await chatCompletion({ tag: "director", provider: utility, system: "s", messages: [{ role: "user", content: "u" }], maxTokens: 600, temperature: 0.3, responseFormat: { type: "json_object" } });
  assert.equal(requests[0].max_tokens, 6000);
  assert.equal(requests[0].streamed, true);
  assert.equal(createCalls, 0);
  assert.ok(!("response_format" in requests[0]));
});

test("an effort of null (or empty) sends no output_config: the model default", async () => {
  const voice = await resolveActive(settingsWith({ anthropic: { effort: "" } }), "voice");
  assert.equal(voice.effort, null);
  await voiceCall(voice);
  assert.ok(!("output_config" in requests[0]));
});

// ---- stop reasons -------------------------------------------------------------

test("stop_reason refusal is a refusal error, never an empty reply, and no second model is tried", async () => {
  const voice = await resolveActive(settingsWith(), "voice");
  replies = [message({ text: "", stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: "x" } })];
  await assert.rejects(voiceCall(voice), (e) => e.reason === "anthropic-refusal" && e.exposeMessage === true && /refusal/.test(e.message) && /cyber/.test(e.message) && !/empty/.test(e.message));
  assert.equal(requests.length, 1, "no retry and no fallback model after a refusal");
  assert.ok(requests.every((r) => r.model === "claude-sonnet-5-5"));
});

test("a refusal after partial text is still a refusal", async () => {
  const voice = await resolveActive(settingsWith(), "voice");
  replies = [message({ text: "Partial", stop_reason: "refusal", stop_details: { type: "refusal", category: null } })];
  await assert.rejects(voiceCall(voice), (e) => e.reason === "anthropic-refusal" && /unspecified/.test(e.message));
});

test("max_tokens with no text names the budget and the setting to raise (voice and utility)", async () => {
  const voice = await resolveActive(settingsWith(), "voice");
  replies = [message({ text: "", stop_reason: "max_tokens" })];
  await assert.rejects(voiceCall(voice), (e) => e.reason === "anthropic-budget" && /thinking/.test(e.message) && /anthropic\.maxTokens/.test(e.message) && /12000/.test(e.message));
  assert.equal(requests.length, 1);
  const utility = await resolveActive(settingsWith({ utility: { enabled: true, provider: "anthropic", model: "claude-sonnet-5-5" } }), "utility");
  replies = [message({ text: "", stop_reason: "max_tokens" })];
  await assert.rejects(chatCompletion({ provider: utility, system: "s", messages: [{ role: "user", content: "u" }], maxTokens: 400 }), (e) => /utility\.maxTokens/.test(e.message));
});

test("max_tokens WITH text returns the (truncated) text", async () => {
  const voice = await resolveActive(settingsWith(), "voice");
  replies = [message({ text: "A reply cut short", stop_reason: "max_tokens" })];
  assert.equal(await voiceCall(voice), "A reply cut short");
});

test("an empty reply on a normal stop retries once, then succeeds; twice empty is an error", async () => {
  const voice = await resolveActive(settingsWith(), "voice");
  replies = [message({ text: "" }), message({ text: "Second attempt." })];
  assert.equal(await voiceCall(voice), "Second attempt.");
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1], "the retry sends the same request");
  requests = [];
  replies = [message({ text: "   " }), message({ text: "" })];
  await assert.rejects(voiceCall(voice), (e) => e.reason === "anthropic-empty" && /twice/.test(e.message));
  assert.equal(requests.length, 2);
});

test("an API error is worded for the operator without the key; an abort stays an AbortError", async () => {
  const voice = await resolveActive(settingsWith(), "voice");
  replies = [Object.assign(new Error("invalid_request_error: bad field"), { status: 400 })];
  await assert.rejects(voiceCall(voice), (e) => e.reason === "anthropic-api-error" && /400/.test(e.message) && !e.message.includes(FAKE_KEY));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(voiceCall(voice, { signal: controller.signal }), (e) => e.name === "AbortError");
});

// ---- existing anthropic callers keep their exact request ----------------------

test("a script-built anthropic provider (battery, mint, workshop) keeps its old request and stop handling", async () => {
  const judge = { kind: "anthropic", model: "claude-opus-5", apiKey: null, contextTokens: 200000, supportsJsonMode: false };
  const text = await chatCompletion({ provider: judge, system: "s", messages: [{ role: "user", content: "u" }], temperature: 0.2, maxTokens: 16000, responseFormat: { type: "json_object" } });
  assert.equal(text, "An invented reply.");
  assert.equal(createCalls, 1, "non-streaming create, as before");
  assert.deepEqual(Object.keys(requests[0]).sort(), ["max_tokens", "messages", "model", "streamed", "system"]);
  assert.equal(requests[0].max_tokens, 16000);
  requests = [];
  await chatCompletion({ provider: judge, system: "s", messages: [{ role: "user", content: "u" }], maxTokens: 100 });
  assert.equal(requests[0].max_tokens, 256, "the old 256 floor");
  requests = [];
  await chatCompletion({ provider: judge, system: "s", messages: [{ role: "user", content: "u" }], maxTokens: 50000, stream: true });
  assert.equal(requests[0].max_tokens, 32000, "the old 32000 cap");
  replies = [message({ text: "", stop_reason: "refusal" })];
  assert.equal(await chatCompletion({ provider: judge, system: "s", messages: [{ role: "user", content: "u" }], maxTokens: 2000 }), "", "an old caller still sees an empty string, as before");
});

// ---- the context budget --------------------------------------------------------

test("the chat route's context check uses the budget actually sent", async () => {
  const voice = await resolveActive(settingsWith(), "voice");
  assert.equal(voiceMaxTokens(voice, BASE), 12000);
  const local = await resolveActive(settingsWith({ provider: "ollama" }), "voice");
  assert.equal(voiceMaxTokens(local, BASE), 900, "generation.maxTokens keeps its meaning for a local voice");
  assert.equal(voiceMaxTokens(local, { generation: {} }), 900);
  assert.equal(voiceMaxTokens({ kind: "anthropic", model: "x", contextTokens: 200000 }, BASE), 900, "a script-built anthropic provider is not a settings seat");
  // A prompt that fits under a 900-token reply cap but not under Claude's 12000.
  assert.equal(fitsContext(190000, 900, 200000), true);
  assert.equal(fitsContext(190000, voiceMaxTokens(voice, BASE), voice.contextTokens), false);
  assert.equal(fitsContext(187500, 12000, 200000), true);
  // What the check uses is what goes out.
  await voiceCall(voice);
  assert.equal(requests[0].max_tokens, voiceMaxTokens(voice, BASE));
});

test("a settings budget is clamped to 1024..64000 at resolution, so the check and the request agree", async () => {
  const big = await resolveActive(settingsWith({ anthropic: { maxTokens: 500000 } }), "voice");
  assert.equal(big.maxTokens, 64000);
  await voiceCall(big);
  assert.equal(requests[0].max_tokens, 64000);
  const tiny = await resolveActive(settingsWith({ anthropic: { maxTokens: 10 } }), "voice");
  assert.equal(tiny.maxTokens, 1024);
});

// ---- settings never expose a key ----------------------------------------------

test("GET settings masks the custom and utility keys and drops any anthropic key; the env key never appears", () => {
  const stored = {
    ...BASE,
    custom: { baseUrl: "http://h:1/v1", apiKey: "custom-secret-0000", model: "m", contextTokens: 8192 },
    utility: { ...BASE.utility, apiKey: "utility-secret-0000" },
    anthropic: { ...BASE.anthropic, apiKey: "should-never-be-here-0000" },
  };
  const out = publicSettings(stored);
  const json = JSON.stringify(out);
  assert.equal(out.custom.apiKey, "__set__");
  assert.equal(out.utility.apiKey, "__set__");
  assert.ok(!("apiKey" in out.anthropic));
  for (const secret of ["custom-secret-0000", "utility-secret-0000", "should-never-be-here-0000", FAKE_KEY]) assert.ok(!json.includes(secret), secret);
  assert.equal(publicSettings({ ...stored, utility: { ...stored.utility, apiKey: "" } }).utility.apiKey, "");
});

test("PUT settings never writes an anthropic key and ignores the masked placeholders", () => {
  const patch = sanitizePatch({ anthropic: { model: "claude-opus-5-5", apiKey: "nope" }, custom: { apiKey: "__set__", model: "m" }, utility: { apiKey: "__set__", enabled: true } });
  assert.deepEqual(patch.anthropic, { model: "claude-opus-5-5" });
  assert.deepEqual(patch.custom, { model: "m" });
  assert.deepEqual(patch.utility, { enabled: true });
  assert.deepEqual(sanitizePatch(null), {});
});

// ---- measurement description -----------------------------------------------------

test("describeSeats reports what resolves (kind, model, effort, max_tokens) without a key, even when this process has none", async () => {
  const s = settingsWith({ utility: { enabled: true, provider: "ollama", model: "gemma4:26b", contextTokens: 32768 } });
  const seats = await describeSeats(s);
  assert.deepEqual(seats.voice, { kind: "anthropic", model: "claude-sonnet-5-5", contextTokens: 200000, effort: "low", maxTokens: 12000 });
  assert.deepEqual(seats.utility, { kind: "ollama", model: "gemma4:26b", contextTokens: 32768 });
  assert.equal(seats.utilityFollowsVoice, false);
  delete process.env.ANTHROPIC_API_KEY;
  const keyless = await describeSeats(s);
  assert.equal(keyless.voice.model, "claude-sonnet-5-5", "a script without the key still describes the seat");
  assert.ok(!JSON.stringify(seats).includes(FAKE_KEY));
  const broken = await describeSeats(settingsWith({ anthropic: { model: "" } }));
  assert.equal(broken.voice, null);
  assert.match(broken.error, /no model/);
  assert.equal(describeProvider(null), null);
});
