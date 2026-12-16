// M4: the cloud-mint call wrapper — budget floors, effort, no sampling
// parameters, stop-reason handling, the mint log — against a stand-in
// Anthropic client (no network). The log path is resolved from cwd, so the
// file moves into a temp folder first. All text is invented.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const originalCwd = process.cwd();
const root = mkdtempSync(path.join(os.tmpdir(), "m4-mint-call-"));
process.chdir(root);
const { setAnthropicClientFactory, setBrowserChat } = await import("../server/lib/providers.js");
const { MINT_FLOORS, mintBudget, mintLogPath, modelCall } = await import("../server/lib/mint-call.js");
const { parseWithRepair } = await import("../server/lib/json-repair.js");
const { extractEvidence } = await import("../server/lib/textscan.js");

after(() => {
  setAnthropicClientFactory(null);
  process.chdir(originalCwd);
  rmSync(root, { recursive: true, force: true });
});

const TWIN = "m4-call-twin";
const MINT = { kind: "anthropic", model: "claude-opus-5-5", apiKey: "test-key-not-real", contextTokens: 200000, supportsJsonMode: false, cloudMint: { twinId: TWIN, effort: "high" } };
const PLAIN_ANTHROPIC = { kind: "anthropic", model: "claude-some-seat", apiKey: "test-key-not-real" };
const SECRET_PROMPT = "PROMPT-MARKER an invented prompt about a lighthouse keeper";
const SECRET_REPLY = "REPLY-MARKER an invented reply";

// Stand-in client: records every request; replies from a queue.
let requests = [];
let replies = [];
function message({ text = SECRET_REPLY, stop_reason = "end_turn", stop_details = null } = {}) {
  return {
    model: "claude-opus-5-5-20261201",
    content: text ? [{ type: "thinking", thinking: "hidden" }, { type: "text", text }] : [{ type: "thinking", thinking: "hidden" }],
    stop_reason,
    stop_details,
    usage: { input_tokens: 1200, output_tokens: 900, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens_details: { thinking_tokens: 700 }, service_tier: "standard" },
  };
}
setAnthropicClientFactory(() => ({
  messages: {
    create: async (req) => { requests.push({ ...req, streamed: false }); return replies.shift() || message(); },
    stream: (req) => {
      requests.push({ ...req, streamed: true });
      const reply = replies.shift() || message();
      return { on() { return this; }, finalMessage: async () => reply };
    },
  },
}));

const logLines = () => (existsSync(mintLogPath(TWIN)) ? readFileSync(mintLogPath(TWIN), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

beforeEach(() => {
  requests = [];
  replies = [];
  rmSync(path.join(root, "data"), { recursive: true, force: true });
});

const call = (extra = {}, meta = { floor: "step", label: "step outline" }) => modelCall({
  tag: "wizard-step",
  provider: MINT,
  system: "An invented system prompt",
  messages: [{ role: "user", content: SECRET_PROMPT }],
  temperature: 0.7,
  maxTokens: 3000,
  responseFormat: { type: "json_object" },
  presencePenalty: 0.3,
  ...extra,
}, meta);

test("floors: scan 8000, step 16000, repair 6000 for the mint provider; local and other anthropic seats unchanged", () => {
  assert.equal(mintBudget(MINT, 2500, "scan"), 8000);
  assert.equal(mintBudget(MINT, 1200, "step"), 16000);
  assert.equal(mintBudget(MINT, 4000, "repair"), 6000);
  assert.equal(mintBudget(MINT, 20000, "step"), 20000);
  assert.equal(mintBudget({ kind: "ollama", baseUrl: "http://localhost:11434/v1" }, 2500, "scan"), 2500);
  assert.equal(mintBudget(PLAIN_ANTHROPIC, 2500, "scan"), 2500);
  assert.deepEqual({ ...MINT_FLOORS }, { scan: 8000, step: 16000, repair: 6000 });
});

test("a mint call sends effort high, the floor, streaming, and no sampling parameters", async () => {
  const text = await call();
  assert.equal(text, SECRET_REPLY);
  assert.equal(requests.length, 1);
  const req = requests[0];
  assert.equal(req.model, "claude-opus-5-5");
  assert.equal(req.max_tokens, 16000);
  assert.deepEqual(req.output_config, { effort: "high" });
  assert.equal(req.streamed, true);
  for (const key of ["temperature", "top_p", "top_k", "thinking", "presence_penalty", "frequency_penalty", "response_format"]) assert.equal(key in req, false, key);
  // No assistant prefill: the last message is the user's.
  assert.equal(req.messages.at(-1).role, "user");
});

test("scan extract calls get the scan floor and the batch label", async () => {
  replies.push(message({ text: JSON.stringify({ notes: [], quotes: [] }) }));
  await extractEvidence({ provider: MINT, characterName: "Invented Subject", aliases: ["Invented Subject"], narrator: "", batch: [{ index: 0, text: "Invented words." }], batchIndex: 2, batchCount: 9, firstPerson: true });
  assert.equal(requests[0].max_tokens, 8000);
  assert.equal(logLines()[0].tag, "scan batch 3/9");
});

test("JSON repair on the mint provider gets the repair floor and its own log line", async () => {
  replies.push(message({ text: '{"fixed": true}' }));
  const result = await parseWithRepair({ raw: "{not json", provider: MINT, label: "step outline repair" });
  assert.deepEqual(result.parsed, { fixed: true });
  assert.equal(requests[0].max_tokens, 6000);
  assert.equal(logLines()[0].tag, "step outline repair");
});

test("empty reply at max_tokens retries once at double the budget, then succeeds", async () => {
  replies.push(message({ text: "", stop_reason: "max_tokens" }), message({ text: SECRET_REPLY }));
  const text = await call();
  assert.equal(text, SECRET_REPLY);
  assert.deepEqual(requests.map((r) => r.max_tokens), [16000, 32000]);
  assert.deepEqual(logLines().map((l) => [l.retry, l.max_tokens, l.stop_reason]), [[0, 16000, "max_tokens"], [1, 32000, "end_turn"]]);
});

test("empty reply at max_tokens twice fails naming the step", async () => {
  replies.push(message({ text: "", stop_reason: "max_tokens" }), message({ text: "", stop_reason: "max_tokens" }));
  await assert.rejects(call(), (e) => e.mintFatal === true && e.reason === "mint-starved" && /step outline/.test(e.message));
  assert.equal(requests.length, 2);
  // The scan budget doubles from its own floor.
  requests = [];
  replies.push(message({ text: "", stop_reason: "max_tokens" }), message({ text: "", stop_reason: "max_tokens" }));
  await assert.rejects(call({ maxTokens: 2500 }, { floor: "scan", label: "scan batch 1/4" }), /scan batch 1\/4/);
  assert.deepEqual(requests.map((r) => r.max_tokens), [8000, 16000]);
});

test("refusal fails at once, naming the step and the category, with no retry and no other model", async () => {
  replies.push(message({ text: "", stop_reason: "refusal", stop_details: { type: "refusal", category: "general_harms", explanation: null } }));
  await assert.rejects(call(), (e) => e.mintFatal === true && e.reason === "mint-refusal" && /step outline/.test(e.message) && /general_harms/.test(e.message));
  assert.equal(requests.length, 1);
  assert.ok(requests.every((r) => r.model === "claude-opus-5-5"));
});

test("a refusal inside JSON repair is not swallowed", async () => {
  replies.push(message({ text: "", stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null } }));
  await assert.rejects(parseWithRepair({ raw: "{bad", provider: MINT, label: "scan batch 1/2 repair" }), /scan batch 1\/2 repair/);
});

test("mint log: one line per API call, metadata only, never prompt or completion", async () => {
  await call();
  const lines = logLines();
  assert.equal(lines.length, 1);
  const line = lines[0];
  assert.deepEqual(Object.keys(line).sort(), ["at", "max_tokens", "model", "retry", "stop_reason", "tag", "usage"].sort());
  assert.equal(line.tag, "step outline");
  assert.equal(line.model, "claude-opus-5-5-20261201");
  assert.equal(line.stop_reason, "end_turn");
  assert.equal(line.retry, 0);
  assert.equal(line.max_tokens, 16000);
  assert.deepEqual(line.usage, { input_tokens: 1200, output_tokens: 900, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens_details: { thinking_tokens: 700 }, service_tier: "standard" });
  const raw = readFileSync(mintLogPath(TWIN), "utf8");
  for (const marker of ["PROMPT-MARKER", "REPLY-MARKER", "invented", "test-key-not-real", "hidden"]) assert.equal(raw.includes(marker), false, marker);
});

test("an API error is logged (no text) and stops the mint", async () => {
  setAnthropicClientFactory(() => ({ messages: { stream: () => ({ on() { return this; }, finalMessage: async () => { throw Object.assign(new Error("overloaded"), { status: 529 }); } }) } }));
  try {
    await assert.rejects(call(), (e) => e.mintFatal === true && e.reason === "mint-api-error");
    const line = logLines()[0];
    assert.match(line.error, /529/);
    assert.equal(JSON.stringify(line).includes("PROMPT-MARKER"), false);
  } finally {
    setAnthropicClientFactory(() => ({
      messages: {
        create: async (req) => { requests.push({ ...req, streamed: false }); return replies.shift() || message(); },
        stream: (req) => { requests.push({ ...req, streamed: true }); const reply = replies.shift() || message(); return { on() { return this; }, finalMessage: async () => reply }; },
      },
    }));
  }
});

test("any other provider passes straight through with its options untouched", async () => {
  let seen = null;
  setBrowserChat(async (options) => { seen = options; return "local text"; });
  const options = { tag: "wizard-step", provider: { kind: "webllm", model: "local" }, system: "s", messages: [{ role: "user", content: "u" }], temperature: 0.7, maxTokens: 1200, responseFormat: { type: "json_object" } };
  const text = await modelCall(options, { floor: "step", label: "step manifest" });
  assert.equal(text, "local text");
  assert.equal(seen.maxTokens, 1200);
  assert.equal(seen.temperature, 0.7);
  assert.equal(seen.stream, false);
  assert.deepEqual(seen.responseFormat, { type: "json_object" });
  assert.equal(logLines().length, 0, "no mint log for a local call");
  setBrowserChat(null);
});

test("another anthropic seat (no cloudMint) keeps its old request: no effort, no floor, no log", async () => {
  const text = await modelCall({ provider: PLAIN_ANTHROPIC, system: "s", messages: [{ role: "user", content: "u" }], maxTokens: 2000 }, { floor: "step" });
  assert.equal(text, SECRET_REPLY);
  assert.equal(requests[0].max_tokens, 2000);
  assert.equal("output_config" in requests[0], false);
  assert.equal(requests[0].streamed, false);
  assert.equal(logLines().length, 0);
});
