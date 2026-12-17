// U1: prompt caching and usage accounting for the Claude seats — against a
// stand-in Anthropic client (no network). All text is invented.
//
// The integrity rule under test: caching may change how a prompt is PACKAGED
// (one string, or text blocks with a cache marker) but never what the model
// reads. For the voice seat, the director seat and the judge call, the
// concatenated system text and each message's concatenated text must equal
// what was sent before caching existed (= what is sent with caching off), and
// every other request field must be unchanged.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const FAKE_KEY = "sk-ant-test-key-not-real-0000";
const saved = { key: process.env.ANTHROPIC_API_KEY, cache: process.env.THESPIS_PROMPT_CACHE, ttl: process.env.THESPIS_PROMPT_CACHE_TTL };
process.env.ANTHROPIC_API_KEY = FAKE_KEY;
delete process.env.THESPIS_PROMPT_CACHE;
delete process.env.THESPIS_PROMPT_CACHE_TTL;

const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  throw new Error(`network refused in tests: ${url}`);
};

const providers = await import("../server/lib/providers.js");
const { chatCompletion, resolveActive, setAnthropicClientFactory } = providers;
const PC = await import("../server/lib/prompt-cache.js");
const U = await import("../server/lib/usage.js");
const { runWithUsage, currentUsage } = await import("../server/lib/usage-scope.js");
const { compileInstructions } = await import("../server/lib/compile.js");
const { reviewLine } = await import("../server/lib/cast.js");
const { PASSAGE_HEADING, placePassageSection, passageSection } = await import("../server/lib/passage-recall.js");
const { PRICES, costOf, priceOf } = await import("../server/lib/model-prices.js");
const { collectUsage, reportRows, formatReport } = await import("../scripts/usage-report.mjs");

after(() => {
  setAnthropicClientFactory(null);
  globalThis.fetch = realFetch;
  for (const [k, v] of [["ANTHROPIC_API_KEY", saved.key], ["THESPIS_PROMPT_CACHE", saved.cache], ["THESPIS_PROMPT_CACHE_TTL", saved.ttl]]) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

// Stand-in client: records every request; replies with a fixed usage.
let requests = [];
let usageReply = { input_tokens: 40, output_tokens: 12 };
function reply(model) {
  return { model, content: [{ type: "thinking", thinking: "" }, { type: "text", text: "{\"violates\": false}" }], stop_reason: "end_turn", stop_details: null, usage: usageReply };
}
setAnthropicClientFactory((provider) => ({
  messages: {
    create: async (req) => { requests.push(structuredClone(req)); return reply(provider.model); },
    stream: (req) => {
      requests.push(structuredClone(req));
      const handlers = {};
      return { on(e, fn) { handlers[e] = fn; return this; }, finalMessage: async () => reply(provider.model) };
    },
  },
}));

beforeEach(() => {
  requests = [];
  usageReply = { input_tokens: 40, output_tokens: 12 };
  delete process.env.THESPIS_PROMPT_CACHE;
  delete process.env.THESPIS_PROMPT_CACHE_TTL;
});

const SETTINGS = {
  provider: "anthropic",
  anthropic: { model: "claude-opus-5-5", contextTokens: 200000, maxTokens: 12000, effort: "low" },
  utility: { enabled: true, provider: "anthropic", model: "claude-opus-5-5", contextTokens: 200000 },
  generation: { temperature: 0.9, maxTokens: 900 },
};

/** What a request reads, with the packaging removed: system and message texts as strings. */
function readText(req) {
  return { ...req, system: PC.textOfContent(req.system), messages: req.messages.map((m) => ({ ...m, content: PC.textOfContent(m.content) })) };
}

// ---- an invented twin and its compiled prompt ------------------------------------
const figure = {
  id: "lamplighter",
  manifest: { id: "lamplighter", displayName: "The Lamplighter", kind: "twin" },
  prompt: "You are the lamplighter of an invented harbour town. You speak plainly.",
  anchor: { facts: { trade: "A lamplighter.", town: "An invented harbour." } },
  psyche: { drives: ["Keep the lamps lit."], fears: ["A dark quay."] },
  world: { entries: [{ id: "quay", title: "The quay", content: "Stone, salt, nine lamps.", constant: true }, { id: "tower", title: "The tower", content: "A keeper's tower.", keys: ["tower"] }] },
  story: "## The winter of the long fog\n\nThe lamps burned all day for a week.",
  voiceSamples: ["A lamp is a promise kept nightly.", "Fog keeps no appointments."],
};
const recalledA = [{ key: "evidence:1", kind: "evidence", id: "1", prompt: "- He counts the lamps twice." }];
const recalledB = [{ key: "evidence:2", kind: "evidence", id: "2", prompt: "- He distrusts almanacs." }];

function compiled(opts) {
  return compileInstructions(figure, { recentMessages: [{ role: "user", text: "Tell me about the tower." }], contextTokens: 200000, maxTokens: 12000, ...opts }).system;
}

// ---- configuration -------------------------------------------------------------------

test("config: on by default; THESPIS_PROMPT_CACHE=0 or settings promptCache.enabled false turns it off; ttl is 5m unless 1h", () => {
  assert.deepEqual(PC.promptCacheFromEnv({}), { enabled: true, ttl: "5m" });
  for (const v of ["0", "off", "FALSE", " no "]) assert.equal(PC.promptCacheFromEnv({ THESPIS_PROMPT_CACHE: v }).enabled, false, v);
  assert.equal(PC.promptCacheFromEnv({ THESPIS_PROMPT_CACHE: "1" }).enabled, true);
  assert.equal(PC.promptCacheFromEnv({ THESPIS_PROMPT_CACHE_TTL: "1h" }).ttl, "1h");
  assert.equal(PC.promptCacheFromEnv({ THESPIS_PROMPT_CACHE_TTL: "2h" }).ttl, "5m", "an unknown lifetime falls back to 5m");
  assert.deepEqual(PC.promptCacheFromSettings({}, {}), { enabled: true, ttl: "5m" });
  assert.equal(PC.promptCacheFromSettings({ promptCache: { enabled: false } }, {}).enabled, false);
  assert.equal(PC.promptCacheFromSettings({ promptCache: { enabled: true } }, { THESPIS_PROMPT_CACHE: "0" }).enabled, false, "the env off-switch wins");
  assert.equal(PC.promptCacheFromSettings({ promptCache: { ttl: "1h" } }, {}).ttl, "1h");
  assert.deepEqual(PC.cacheControl("5m"), { type: "ephemeral" });
  assert.deepEqual(PC.cacheControl("1h"), { type: "ephemeral", ttl: "1h" });
});

test("settings defaults carry promptCache { enabled: true, ttl: 5m }", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../server/lib/settings.js", import.meta.url), "utf8");
  assert.match(src, /promptCache: \{ enabled: true, ttl: "5m" \}/);
});

// ---- the split itself -------------------------------------------------------------------

test("markedBlocks: the blocks concatenate to the original string; the marker is on the first block only", () => {
  const text = "Stable part.\n\n# Volatile\n\nChanges per turn.";
  const at = text.indexOf("# Volatile");
  const blocks = PC.markedBlocks(text, at, "5m");
  assert.equal(blocks.length, 2);
  assert.equal(blocks.map((b) => b.text).join(""), text);
  assert.deepEqual(blocks[0].cache_control, { type: "ephemeral" });
  assert.ok(!("cache_control" in blocks[1]));
  assert.deepEqual(PC.markedBlocks(text, text.length, "1h"), [{ type: "text", text, cache_control: { type: "ephemeral", ttl: "1h" } }], "the whole string is one marked block");
  for (const bad of [0, -1, text.length + 1, NaN]) assert.equal(PC.markedBlocks(text, bad, "5m"), null, String(bad));
  assert.equal(PC.markedBlocks("", 0, "5m"), null);
});

test("applyPromptCache: off or no plan returns the very same request object", () => {
  const req = { model: "m", max_tokens: 10, system: "abc\n\ndef", messages: [{ role: "user", content: "q" }] };
  assert.equal(PC.applyPromptCache(req, { system: 5 }, { enabled: false, ttl: "5m" }), req);
  assert.equal(PC.applyPromptCache(req, null, { enabled: true, ttl: "5m" }), req);
  assert.equal(PC.applyPromptCache(req, { system: 0 }, { enabled: true, ttl: "5m" }), req, "an empty prefix changes nothing");
  const out = PC.applyPromptCache(req, { system: 5, message: { index: 0, chars: 1 } }, { enabled: true, ttl: "5m" });
  assert.notEqual(out, req);
  assert.equal(req.system, "abc\n\ndef", "the input request is not mutated");
  assert.deepEqual(readText(out), req);
  assert.equal(PC.countBreakpoints(out), 2);
});

// ---- where the voice prefix ends ------------------------------------------------------------

test("marker headings match what compile.js and passage-recall.js actually emit", () => {
  assert.equal(PC.VOICE_VOLATILE_HEADINGS[1], `\n\n${PASSAGE_HEADING}\n\n`);
  const sys = compiled({ recalled: recalledA });
  assert.ok(sys.includes(PC.VOICE_VOLATILE_HEADINGS[0]), "the recalled-notes heading");
  assert.ok(sys.includes(PC.VOICE_FOOTER_HEADING), "the conduct footer");
});

test("voice: the stable prefix is identical across turns whose volatile layers differ, and ends on a blank line", () => {
  const passages = passageSection([{ key: "journal:x", label: "invented", text: "An invented passage." }]);
  const variants = [
    compiled({ recalled: recalledA, innerText: "# How you feel right now\n\nCalm." }),
    compiled({ recalled: recalledB, directorNote: "Answer briefly." }),
    compiled({}),
    placePassageSection(compiled({ recalled: recalledA }), passages),
    placePassageSection(compiled({}), passages),
  ];
  const n = PC.stableVoicePrefixChars(variants[0]);
  assert.ok(n > 0);
  const prefix = variants[0].slice(0, n);
  assert.ok(prefix.endsWith("\n\n"));
  assert.ok(prefix.includes("# Canonical anchor") && prefix.includes("The winter of the long fog"), "anchor and story are inside the prefix");
  for (const v of variants) {
    assert.equal(PC.stableVoicePrefixChars(v), n, "the same boundary every turn");
    assert.equal(v.slice(0, n), prefix, "the same bytes every turn");
  }
  assert.equal(PC.stableVoicePrefixChars("no headings here"), 0);
});

// ---- the voice seat (settings seat, streamed) ---------------------------------------------------------

async function voiceCall(provider, system, cache) {
  return chatCompletion({
    tag: "speak", provider, system, cache,
    messages: [{ role: "user", content: "Tell me about the tower." }, { role: "assistant", content: "It stands." }, { role: "user", content: "And the fog?" }],
    temperature: 0.9, presencePenalty: 0.4, frequencyPenalty: 0.2, maxTokens: 12000, stream: true, onDelta: () => {},
  });
}

test("voice seat: caching changes only the packaging — same text, same fields; one marker after the stable prefix", async () => {
  const voice = await resolveActive(SETTINGS, "voice");
  assert.deepEqual(voice.promptCache, { enabled: true, ttl: "5m" });
  const system = compiled({ recalled: recalledA, innerText: "# How you feel right now\n\nCalm." });
  const plan = { system: PC.stableVoicePrefixChars(system) };
  await voiceCall(voice, system, undefined); // today's request: no plan
  await voiceCall(voice, system, plan);
  const [before, cached] = requests;
  assert.equal(typeof before.system, "string");
  assert.deepEqual(readText(cached), before, "every field and every text identical once the packaging is removed");
  assert.equal(cached.system.length, 2);
  assert.equal(cached.system[0].text, system.slice(0, plan.system));
  assert.deepEqual(cached.system[0].cache_control, { type: "ephemeral" });
  assert.ok(cached.system[1].text.startsWith("# What comes to mind"));
  assert.equal(PC.countBreakpoints(cached), 1, "one breakpoint: the conversation follows the volatile tail, so it is not marked");
  assert.ok(!("cache_control" in cached), "no top-level automatic caching");
  for (const key of ["temperature", "thinking", "fallbacks", "betas", "top_p"]) assert.ok(!(key in cached), key);
  assert.deepEqual(cached.output_config, { effort: "low" });
  assert.equal(cached.max_tokens, 12000);
  assert.equal(cached.model, "claude-opus-5-5");
});

test("voice seat: settings ttl 1h puts ttl on the marker", async () => {
  const voice = await resolveActive({ ...SETTINGS, promptCache: { ttl: "1h" } }, "voice");
  const system = compiled({});
  await voiceCall(voice, system, { system: PC.stableVoicePrefixChars(system) });
  assert.deepEqual(requests[0].system[0].cache_control, { type: "ephemeral", ttl: "1h" });
});

test("off switch: settings promptCache.enabled false, or THESPIS_PROMPT_CACHE=0, sends today's request exactly", async () => {
  const system = compiled({ recalled: recalledA });
  const plan = { system: PC.stableVoicePrefixChars(system) };
  const plain = await resolveActive(SETTINGS, "voice");
  await voiceCall(plain, system, undefined);
  const today = requests[0];
  requests = [];
  await voiceCall(await resolveActive({ ...SETTINGS, promptCache: { enabled: false } }, "voice"), system, plan);
  assert.deepEqual(requests[0], today, "settings off");
  requests = [];
  process.env.THESPIS_PROMPT_CACHE = "0";
  await voiceCall(await resolveActive(SETTINGS, "voice"), system, plan);
  assert.deepEqual(requests[0], today, "env off");
  requests = [];
  // A script seat reads the env at call time.
  const judge = { kind: "anthropic", model: "claude-opus-5", apiKey: null, contextTokens: 200000, supportsJsonMode: false };
  await chatCompletion({ provider: judge, system: "s", messages: [{ role: "user", content: "pile\n\nsession" }], maxTokens: 16000, cache: { message: { index: 0, chars: 6 } } });
  assert.equal(requests[0].messages[0].content, "pile\n\nsession", "env off: the script seat keeps its string content");
});

// ---- the director seat ------------------------------------------------------------------------------------

test("director seat: the reviewer's request is identical with caching on and off (its stable prefix is below the 512-token minimum, so it is never marked)", async () => {
  const utility = await resolveActive(SETTINGS, "utility");
  const args = {
    provider: utility,
    figure,
    text: "The lamps are lit at dusk, as always.",
    secrets: { lamplighter: "He must not reveal the keeper's name." },
    direction: "",
    recentMessages: [{ role: "user", text: "Who keeps the tower?" }],
    nameOf: (id) => id,
    visitorName: "Visitor",
    eraHint: "an invented century",
  };
  await reviewLine(args);
  process.env.THESPIS_PROMPT_CACHE = "0";
  await reviewLine(args);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(typeof requests[0].system, "string");
  assert.equal(typeof requests[0].messages[0].content, "string");
});

// ---- the judge call (script seat, non-streaming) ---------------------------------------------------------

function judgeShaped() {
  // The critic's shape (scripts/witness-critic.mjs): pile + claims register,
  // then the performance, all in one user message; a short fixed system.
  const witnessText = "\n\n===== WITNESS SOURCE: a.txt =====\nAn invented memoir of a lamplighter.\n\n===== WITNESS SOURCE: b.txt =====\nAn invented harbour history.";
  const claimsBlock = "\n\n===== CONTESTED-CLAIMS REGISTER (invented) =====\n- [disputed] He once let the lamps go out.\n  Guidance for judging the performance: treat it as rumour.";
  const user = `${witnessText}${claimsBlock}\n\n===== THE PERFORMANCE (visitor ↔ the performed Lamplighter) =====\n[reply 1] VISITOR: Hello?\nTHE LAMPLIGHTER: Evening.\n\nReturn: { "verdicts": [] }`;
  return { witnessText, claimsBlock, user };
}

test("judge call: the pile + register prefix is marked; the session after it is not; text and fields identical", async () => {
  const judge = { kind: "anthropic", model: "claude-opus-5", apiKey: null, contextTokens: 200000, supportsJsonMode: false };
  const { witnessText, claimsBlock, user } = judgeShaped();
  const chars = PC.stableLeadChars(user, witnessText + claimsBlock);
  assert.equal(chars, (witnessText + claimsBlock).length + 2, "the prefix takes the blank line after the register");
  const call = (cache) => chatCompletion({ provider: judge, system: "You are a panel of invented biographers. Return JSON only.", messages: [{ role: "user", content: user }], temperature: 0.2, maxTokens: 16000, responseFormat: { type: "json_object" }, cache });
  await call(undefined);
  await call({ message: { index: 0, chars } });
  const [before, cached] = requests;
  assert.deepEqual(Object.keys(before).sort(), ["max_tokens", "messages", "model", "system"], "today's judge request");
  assert.deepEqual(readText(cached), before);
  const blocks = cached.messages[0].content;
  assert.equal(blocks.length, 2);
  assert.ok(blocks[0].text.endsWith("treat it as rumour.\n\n"));
  assert.ok(blocks[1].text.startsWith("===== THE PERFORMANCE"));
  assert.deepEqual(blocks[0].cache_control, { type: "ephemeral" });
  assert.equal(typeof cached.system, "string", "the judge's short system is left alone");
  assert.equal(PC.countBreakpoints(cached), 1);
  requests = [];
  process.env.THESPIS_PROMPT_CACHE_TTL = "1h";
  await call({ message: { index: 0, chars } });
  assert.deepEqual(requests[0].messages[0].content[0].cache_control, { type: "ephemeral", ttl: "1h" });
});

test("interrogator drafting: the whole (constant) user message becomes one marked block — no split", async () => {
  const seat = { kind: "anthropic", model: "claude-sonnet-5", apiKey: null, contextTokens: 200000, supportsJsonMode: false };
  const content = "An invented pile.\n\nReturn: { \"targets\": [] }";
  await chatCompletion({ provider: seat, system: "Draft questions.", messages: [{ role: "user", content }], maxTokens: 12000, cache: { message: { index: 0, chars: content.length } } });
  assert.deepEqual(requests[0].messages[0].content, [{ type: "text", text: content, cache_control: { type: "ephemeral" } }]);
});

test("the judge prefix starts with the pile: a session-first prompt would get no prefix", () => {
  assert.equal(PC.stableLeadChars("SESSION then pile", "pile"), 0);
  assert.equal(PC.stableLeadChars("pile", "pile"), 4);
});

// ---- usage accounting ------------------------------------------------------------------------------------------

test("normalizeUsage: uncached input, writes split by lifetime, reads, output", () => {
  assert.deepEqual(U.normalizeUsage({ input_tokens: 10, cache_creation_input_tokens: 300, cache_read_input_tokens: 5000, output_tokens: 70, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 } }), { input: 10, cacheWrite5m: 100, cacheWrite1h: 200, cacheRead: 5000, output: 70 });
  assert.deepEqual(U.normalizeUsage({ input_tokens: 10, cache_creation_input_tokens: 300, output_tokens: 1 }), { input: 10, cacheWrite5m: 300, cacheWrite1h: 0, cacheRead: 0, output: 1 }, "no breakdown: counted as 5-minute writes");
  assert.deepEqual(U.normalizeUsage(null), { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 });
});

test("a chat round's usage is recorded per seat (voice, director-review) from every Claude call in the scope", async () => {
  usageReply = { input_tokens: 900, cache_creation_input_tokens: 0, cache_read_input_tokens: 12000, output_tokens: 300 };
  const voice = await resolveActive(SETTINGS, "voice");
  const utility = await resolveActive(SETTINGS, "utility");
  const bySeat = await runWithUsage(async () => {
    await voiceCall(voice, compiled({}), { system: 10 });
    await voiceCall(voice, compiled({}), { system: 10 });
    await reviewLine({ provider: utility, figure, text: "Lit.", secrets: { lamplighter: "x" }, direction: "", recentMessages: [{ role: "user", text: "Hm?" }], nameOf: (id) => id, visitorName: "Visitor" });
    return structuredClone(currentUsage());
  });
  assert.deepEqual(bySeat.voice, { model: "claude-opus-5-5", calls: 2, input: 1800, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 24000, output: 600 });
  assert.equal(bySeat["director-review"].calls, 1);
  assert.equal(currentUsage(), null, "nothing is recorded outside a scope");
});

test("mergeUsage sums seats; a seat that changed model is kept apart", () => {
  const a = { judge: { model: "claude-opus-5", calls: 1, input: 1, cacheWrite5m: 2, cacheWrite1h: 0, cacheRead: 3, output: 4 } };
  const b = { judge: { model: "claude-opus-5", calls: 2, input: 10, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 30, output: 40 } };
  const c = { judge: { model: "claude-opus-5-5", calls: 1, input: 1, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 } };
  const m = U.mergeUsage(a, b, null, c);
  assert.deepEqual(m.judge, { model: "claude-opus-5", calls: 3, input: 11, cacheWrite5m: 2, cacheWrite1h: 0, cacheRead: 33, output: 44 });
  assert.equal(m["judge (claude-opus-5-5)"].calls, 1);
});

test("run records: the smoke parser keeps the done event's usage and cache condition; a done event without usage adds nothing", async () => {
  const { parseChatStream, result } = await import("../scripts/twin-smoke.mjs");
  const sse = (...events) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  const usage = { voice: { model: "claude-opus-5-5", calls: 1, input: 900, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 12000, output: 300 } };
  const parsed = parseChatStream(sse({ type: "speaker_done", speaker: "t", text: "Hi." }, { type: "done", provider: { kind: "anthropic", model: "claude-opus-5-5" }, usage, promptCache: { enabled: true, ttl: "5m" } }), "t");
  assert.deepEqual(parsed.usage, usage);
  assert.deepEqual(parsed.promptCache, { enabled: true, ttl: "5m" });
  assert.deepEqual(result({ id: "p" }, 1, 3, null, parsed).usage, usage);
  assert.ok(!("usage" in parseChatStream(sse({ type: "speaker_done", speaker: "t", text: "Hi." }, { type: "done", usage: {} }), "t")));
});

test("the chat route marks the voice prompt and reports usage; the critic marks the pile; the interrogator marks its drafting message", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  assert.match(read("server/routes/chat.js"), /cache: \{ system: stableVoicePrefixChars\(promptText\) \}/);
  assert.match(read("server/routes/chat.js"), /runWithUsage\(\(\) => handleChatImpl/);
  assert.match(read("scripts/witness-critic.mjs"), /stableLeadChars\(user, `\$\{witnessText\}\$\{claimsBlock\}`\)/);
  assert.match(read("scripts/witness-interrogator.mjs"), /cache: \{ message: \{ index: 0, chars: draftUser\.length \} \}/);
});

// ---- the report's arithmetic -----------------------------------------------------------------------------------

test("costOf: by hand, Opus 5 judge — one 5m write of 100k, then a read", () => {
  const write = { model: "claude-opus-5", input: 1000, cacheWrite5m: 100000, cacheWrite1h: 0, cacheRead: 0, output: 2000 };
  const c1 = costOf(write);
  assert.ok(Math.abs(c1.actual - (1000 * 5 + 100000 * 6.25 + 2000 * 25) / 1e6) < 1e-12); // 0.68
  assert.ok(Math.abs(c1.uncached - (101000 * 5 + 2000 * 25) / 1e6) < 1e-12); // 0.555
  const read = { ...write, cacheWrite5m: 0, cacheRead: 100000 };
  assert.ok(Math.abs(costOf(read).actual - (1000 * 5 + 100000 * 0.5 + 2000 * 25) / 1e6) < 1e-12); // 0.105
  assert.equal(costOf({ model: "some-unlisted-model", input: 1 }), null);
  assert.equal(priceOf("anthropic/claude-opus-5"), PRICES["claude-opus-5"]);
  assert.equal(PRICES["claude-opus-5-5"].read, 0.2, "Opus 5.5 reads at 0.05x");
  assert.equal(PRICES["claude-sonnet-5"].read, 0.2, "Sonnet 5 reads at 0.1x");
});

test("usage-report: collects replay, battery and single-file shapes; totals and cached share are right", () => {
  const seat = (model, o) => ({ model, calls: 1, input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, ...o });
  const replay = { groups: [{ usage: { judge: seat("claude-opus-5", { cacheWrite5m: 100000, input: 1000, output: 2000 }) } }, { usage: { judge: seat("claude-opus-5", { cacheRead: 100000, input: 1000, output: 2000 }) } }, { error: "no usage on a failed group" }] };
  const bySeat = collectUsage(replay);
  assert.equal(bySeat.judge.calls, 2);
  const rows = reportRows(bySeat);
  const judge = rows.find((r) => r.seat === "judge");
  assert.equal(judge.prompt, 202000);
  assert.ok(Math.abs(judge.cachedShare - 100000 / 202000) < 1e-12);
  assert.ok(Math.abs(judge.cost - (0.68 + 0.105)) < 1e-9);
  assert.ok(Math.abs(judge.uncachedCost - 2 * 0.555) < 1e-9);
  const total = rows[rows.length - 1];
  assert.equal(total.seat, "TOTAL");
  assert.ok(Math.abs(total.cost - judge.cost) < 1e-12);
  assert.match(formatReport(rows), /caching saved an estimated \$0\.3250 \(29\.3%\)/);
  assert.equal(collectUsage({ results: [{ usage: { voice: seat("claude-opus-5-5", { input: 5 }) } }] }).voice.input, 5, "battery / smoke shape");
  assert.equal(collectUsage({ usage: { judge: seat("claude-opus-5", { output: 3 }) } }).judge.output, 3, "critic --out shape");
  assert.equal(collectUsage({ groups: [{}] }), null, "a run from before usage accounting");
});
