// M4: the wizard end to end on a cloud-mint twin, against a stand-in
// Anthropic client (no network), plus the passage headers. The libraries
// resolve characters/ and data/ from cwd at import, so this file moves into a
// temp fixture first (node --test runs each file in its own process). Every
// word of the journals below is invented.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const originalCwd = process.cwd();
const root = mkdtempSync(path.join(os.tmpdir(), "m4-wizard-"));
process.chdir(root);
const savedKey = process.env.ANTHROPIC_API_KEY;
process.env.ANTHROPIC_API_KEY = "test-key-not-real";

const { setAnthropicClientFactory } = await import("../server/lib/providers.js");
const { addEntry } = await import("../server/lib/twin/journal.js");
const { journalAsSources } = await import("../server/lib/twin/journal.js");
const { handleRunStep, handleStartDraft, journalScanSources } = await import("../server/routes/wizard.js");
const { entryPassages, planScan, segmentText } = await import("../server/lib/textscan.js");
const { mintLogPath } = await import("../server/lib/mint-call.js");

after(() => {
  setAnthropicClientFactory(null);
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
  process.chdir(originalCwd);
  rmSync(root, { recursive: true, force: true });
});

const CORPUS = { license: "in-copyright", basis: "an invented basis", localOnly: true, authorizedBy: "owner", decided: "2026-12-14" };
const CLOUD_MINT = { provider: "anthropic", model: "claude-opus-5-5", authorizedBy: "owner", decided: "2026-12-15" };
function writeConsent(id, corpus) {
  mkdirSync(path.join(root, "characters", id), { recursive: true });
  writeFileSync(path.join(root, "characters", id, "consent.json"), JSON.stringify({
    formatVersion: 1, subject: "Invented Keeper", authorizedBy: "Invented Keeper", relation: "historical", noGo: [], cloudOptIn: false,
    createdAt: "2026-12-15T00:00:00.000Z", updatedAt: "2026-12-15T00:00:00.000Z", ...(corpus ? { corpus } : {}),
  }, null, 2));
}

// A paragraph of invented prose ~300 characters, numbered so passages differ.
const para = (n) => `Paragraph ${n}. The lamp was trimmed at dusk and the log was written by hand, as it always was. The keeper counted the ships that passed and set down the weather in a column of his own devising, which nobody else could read. He liked it that way, and said so often to the boatman.`;
const transcript = (k) => Array.from({ length: 7 }, (_, i) => para(k * 10 + i)).join("\n\n");

writeConsent("m4-plain", null);
writeConsent("m4-cloud", { ...CORPUS, cloudMint: CLOUD_MINT });
for (let k = 0; k < 3; k++) {
  await addEntry("m4-plain", { promptId: "free:imported", question: `An invented question ${k}`, transcript: transcript(k) }, []);
  await addEntry("m4-cloud", {
    promptId: "free:imported",
    question: `prose, book, 196${k} — An Invented Title ${k}`,
    transcript: transcript(k),
    provenance: { sourceId: `invented-src-${k}`, date: `196${k}-01-01`, register: "prose", tier: "A" },
  }, []);
}

// ---------------------------------------------------------------- passages

test("a journal without provenance is split exactly as before", async () => {
  const before = await journalAsSources("m4-plain");
  const now = await journalScanSources("m4-plain");
  assert.deepEqual(now, before);
  for (const source of now.sources) assert.equal("passages" in source, false);
  const plan = planScan({ sources: now.sources, aliases: ["Invented Keeper"] });
  assert.deepEqual(plan.allHits.map((h) => h.text), now.sources.flatMap((s) => segmentText(s.text)));
});

test("with provenance every passage carries the entry's header on its own line", async () => {
  const { sources } = await journalScanSources("m4-cloud");
  assert.equal(sources.length, 1);
  const passages = sources[0].passages;
  assert.ok(passages.length >= 6, `passages: ${passages.length}`);
  for (const p of passages) {
    const [first, ...rest] = p.text.split("\n");
    assert.match(first, /^Q: prose, book, 196\d — An Invented Title \d$/);
    assert.ok(rest.join("\n").startsWith("Paragraph "), "body follows on its own line");
    assert.match(p.from.sourceId, /^invented-src-\d$/);
    assert.equal(p.from.register, "prose");
    assert.ok(p.from.entryId);
  }
  // Every entry's header reaches every one of its passages, not just the first.
  for (let k = 0; k < 3; k++) assert.ok(passages.filter((p) => p.from.sourceId === `invented-src-${k}`).length >= 2);
  // The source text itself (the verbatim check's haystack) is unchanged.
  assert.deepEqual(sources.map((s) => s.text), (await journalAsSources("m4-cloud")).sources.map((s) => s.text));
});

test("entryPassages: an entry without provenance is one block, header then transcript", () => {
  const out = entryPassages([{ id: "x", question: "Q one", transcript: "Short invented answer." }]);
  assert.deepEqual(out, [{ text: "Q: Q one\nShort invented answer." }].map((p) => ({ text: segmentText(p.text)[0] })));
});

// ---------------------------------------------------------------- the stand-in model

const requests = [];
function reply(text) {
  return { model: "claude-opus-5-5-20261201", content: [{ type: "text", text }], stop_reason: "end_turn", stop_details: null, usage: { input_tokens: 100, output_tokens: 50 } };
}
function answer(req) {
  const user = req.messages.at(-1).content;
  if (/meticulous literary researcher/.test(req.system)) {
    const notes = [];
    const quotes = [];
    for (const m of user.matchAll(/\[Passage (\d+)\]\nQ: [^\n]*\nParagraph (\d+)\. ([^.]+)\./g)) {
      const index = Number(m[1]);
      for (let j = 0; j < 3; j++) notes.push({ type: "habits", note: `Invented note P${index}-${j}.`, quote: j === 0 ? `The ${m[3].split(" ").slice(1).join(" ")}` : "", passage: index });
      quotes.push({ quote: "The keeper counted the ships that passed", passage: index });
    }
    return JSON.stringify({ notes, quotes });
  }
  if (/You build a character's psyche/.test(req.system)) throw new Error("the scan's psyche synthesis must not run on the cloud mint");
  return JSON.stringify({ name: "Invented Keeper", role: "keeper", setting: "a lamp room", lifeChronology: "x", relationships: [], voiceRegister: "x", knows: [], doesNotKnow: [], ambiguities: [] });
}
setAnthropicClientFactory(() => ({
  messages: {
    create: async () => { throw new Error("the mint streams"); },
    stream: (req) => {
      requests.push(req);
      const text = answer(req);
      return { on() { return this; }, finalMessage: async () => reply(text) };
    },
  },
}));

async function call(handler, params, body) {
  const res = { statusCode: 200, payload: null, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(v) { this.payload = v; return this; } };
  await handler({ params, body }, res);
  return res;
}

// ---------------------------------------------------------------- end to end

test("cloud-mint twin: scan and steps go to the flagged model with floors, effort, full digest, provenance, and a log", async () => {
  const started = await call(handleStartDraft, {}, { mode: "twin", twinId: "m4-cloud", notes: "Invented operator notes." });
  assert.equal(started.statusCode, 200, JSON.stringify(started.payload));
  const draftId = started.payload.draft.id;

  const scan = await call(handleRunStep, { draftId }, { step: "evidence" });
  assert.equal(scan.statusCode, 200, JSON.stringify(scan.payload));
  const stored = JSON.parse(readFileSync(path.join(root, "data", "drafts", draftId, "evidence.json"), "utf8"));
  const scanRequests = requests.length;
  assert.ok(scanRequests >= 1);
  assert.equal(stored.evidence.length, stored.evidence.filter((n) => n.from).length, "every note tied to its entry");
  assert.ok(stored.evidence.length > 14, `notes: ${stored.evidence.length}`);
  for (const note of stored.evidence) {
    assert.match(note.from.sourceId, /^invented-src-\d$/);
    assert.match(note.from.date, /^196\d-01-01$/);
    assert.equal(note.from.register, "prose");
  }
  assert.deepEqual(stored.provider, { kind: "anthropic", model: "claude-opus-5-5" });

  const outline = await call(handleRunStep, { draftId }, { step: "outline" });
  assert.equal(outline.statusCode, 200, JSON.stringify(outline.payload));
  assert.deepEqual(outline.payload.provider, { kind: "anthropic", model: "claude-opus-5-5" });
  const outlineReq = requests[scanRequests];
  for (const note of stored.evidence) assert.ok(outlineReq.messages[0].content.includes(note.note), `outline digest lacks ${note.note}`);
  assert.equal(outlineReq.messages[0].content.includes("(evidence truncated)"), false);
  assert.match(outlineReq.messages[0].content, /Operator notes: Invented operator notes\./);

  const psyche = await call(handleRunStep, { draftId }, { step: "psyche" });
  assert.equal(psyche.statusCode, 200, JSON.stringify(psyche.payload));
  const psycheReq = requests.at(-1);
  for (const note of stored.evidence) assert.ok(psycheReq.messages[0].content.includes(note.note));

  for (const [i, req] of requests.entries()) {
    assert.equal(req.model, "claude-opus-5-5");
    assert.deepEqual(req.output_config, { effort: "high" });
    for (const key of ["temperature", "top_p", "top_k", "thinking"]) assert.equal(key in req, false, key);
    assert.equal(req.max_tokens, i < scanRequests ? 8000 : 16000);
  }

  const log = readFileSync(mintLogPath("m4-cloud"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(log.length, requests.length);
  assert.deepEqual(log.slice(scanRequests).map((l) => l.tag), ["step outline", "step psyche"]);
  assert.ok(log.slice(0, scanRequests).every((l) => /^scan batch \d+\/\d+$/.test(l.tag)));
  const rawLog = readFileSync(mintLogPath("m4-cloud"), "utf8");
  for (const marker of ["Paragraph", "keeper", "Invented"]) assert.equal(rawLog.includes(marker), false, marker);
});

test("flagged twin with no key: the step fails with a clear 4xx before anything is sent", async () => {
  const started = await call(handleStartDraft, {}, { mode: "twin", twinId: "m4-cloud" });
  const before = requests.length;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const res = await call(handleRunStep, { draftId: started.payload.draft.id }, { step: "evidence" });
    assert.equal(res.statusCode, 412);
    assert.equal(res.payload.reason, "cloud-mint-no-key");
    assert.equal(requests.length, before);
  } finally {
    process.env.ANTHROPIC_API_KEY = "test-key-not-real";
  }
});

test("a refusal mid-scan stops the scan and names the batch; nothing is written", async () => {
  // The scan's resume cache (data/eval/<twin>/mint-scan-cache) holds the batch
  // an earlier test extracted; clear it so this scan really calls the model.
  rmSync(path.join(root, "data", "eval", "m4-cloud", "mint-scan-cache"), { recursive: true, force: true });
  const started = await call(handleStartDraft, {}, { mode: "twin", twinId: "m4-cloud" });
  const draftId = started.payload.draft.id;
  setAnthropicClientFactory(() => ({
    messages: { stream: (req) => { requests.push(req); return { on() { return this; }, finalMessage: async () => ({ model: "claude-opus-5-5-20261201", content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: "general_harms", explanation: null }, usage: { input_tokens: 10, output_tokens: 0 } }) }; } },
  }));
  const res = await call(handleRunStep, { draftId }, { step: "evidence" });
  assert.equal(res.statusCode, 502);
  assert.equal(res.payload.reason, "mint-refusal");
  assert.match(res.payload.error, /scan batch 1\/\d+/);
  assert.match(res.payload.error, /general_harms/);
  assert.equal(existsSync(path.join(root, "data", "drafts", draftId, "evidence.json")), false);
});

test("the scan resume cache: a batch extracted once is not sent again", async () => {
  rmSync(path.join(root, "data", "eval", "m4-cloud", "mint-scan-cache"), { recursive: true, force: true });
  const reply = JSON.stringify({ notes: [], quotes: [] });
  setAnthropicClientFactory(() => ({
    messages: { stream: (req) => { requests.push(req); return { on() { return this; }, finalMessage: async () => ({ model: "claude-opus-5-5", content: [{ type: "text", text: reply }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }) }; } },
  }));
  const first = await call(handleStartDraft, {}, { mode: "twin", twinId: "m4-cloud" });
  const before = requests.length;
  const a = await call(handleRunStep, { draftId: first.payload.draft.id }, { step: "evidence" });
  assert.equal(a.statusCode, 200);
  const sent = requests.length - before;
  assert.ok(sent >= 1);
  const second = await call(handleStartDraft, {}, { mode: "twin", twinId: "m4-cloud" });
  const mid = requests.length;
  const b = await call(handleRunStep, { draftId: second.payload.draft.id }, { step: "evidence" });
  assert.equal(b.statusCode, 200);
  assert.equal(requests.length - mid, 0, "cached batches are not re-sent");
});
