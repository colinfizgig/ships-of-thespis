// P1: passage recall — genuine passages from the whole journal put in front of
// the voice at chat time (settings.retrieval.passages, off by default).
// Off: the compiled prompt is unchanged. On: passages are chosen above a floor,
// within a token budget, labelled, de-duplicated against what the prompt
// already carries, capped per entry, never from a held-out or post-boundary
// entry, and trimmed before history on a small window.
// Every character here is an invented fixture in a temp dir; the embedder is a
// deterministic stub; nothing touches the network.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  throw new Error(`network refused in tests: ${url}`);
};

const A = await import("../server/lib/attribution.js");
const P = await import("../server/lib/passage-recall.js");
const { compileInstructions } = await import("../server/lib/compile.js");
const { fitsContext, windowMessages } = await import("../server/routes/chat.js");
const { estimateTokens } = await import("../server/lib/tokens.js");

// ---------------------------------------------------------------- stub embedder
const DIMS = 24;
const unit = (i) => Array.from({ length: DIMS }, (_, k) => (k === i ? 1 : 0));
const mix = (i, j, a) => Array.from({ length: DIMS }, (_, k) => (k === i ? a : k === j ? Math.sqrt(1 - a * a) : 0));
// Tag phrase -> direction. A unit carrying the tag embeds on that axis.
const TAGS = {
  kettle: 1,
  "tide table": 2,
  "harbour bell": 3, // held out by the split
  "signal flag": 4, // held-out source
  foghorn: 5, // after the boundary
  "lantern oil": 6, // duplicate of a compiled quote
  "compass rose": 7, // a compiled quote itself
  barometer: 8, // evidence quote
  gannet: 9, // a short entry (whole)
  "rope walk": 10, // a long, unrelated-source entry for the source cap
};
const stubEmbedder = {
  id: "ollama:stub-embed",
  async embed(texts) {
    return texts.map((t) => {
      const m = /^Q(\d+)(?:@(\d+))?$/.exec(t.trim());
      if (m) return m[2] ? mix(Number(m[1]), 20, Number(m[2]) / 100) : unit(Number(m[1]));
      for (const [tag, axis] of Object.entries(TAGS)) if (t.toLowerCase().includes(tag)) return unit(axis);
      let h = 7;
      for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      return unit(12 + (h % 8));
    });
  },
};
const q = (axis, cos) => mix(axis, 20, cos);

// ---------------------------------------------------------------- fixture (invented)
const FILL = [
  "The wind came round to the west before the second watch was rung.",
  "Somebody left the gate open again and the goats were in the garden.",
  "Paint peels from the north side first, and nobody can say quite why.",
  "A gull stood on the rail and watched the whole proceeding with contempt.",
  "There was bread enough, though the butter had gone the way of all butter.",
  "We mended the net in the lee of the shed and said very little.",
];
const KETTLE = [
  "The kettle sings in a key no tuning fork has ever found for us.",
  "A copper kettle keeps its warmth long after the stove has given up.",
  "My mother called the kettle the only honest instrument in the house.",
  "Nobody trusts a kettle that boils before it is asked to boil.",
];
const kettleEntry = [KETTLE[0], FILL[0], FILL[1], FILL[2], KETTLE[1], FILL[3], FILL[4], FILL[5], KETTLE[2], FILL[0], FILL[1], FILL[2], KETTLE[3]].join(" ");
const LANTERN_QUOTE = "Lantern oil smells of winter, and winter smells of everything we failed to mend in the long summer.";
const COMPASS_QUOTE = "The compass rose is a flower that only sailors are permitted to pick.";
const EVIDENCE_QUOTE = "A barometer is a bad-tempered prophet that is nonetheless usually right.";
const ROPE = Array.from({ length: 6 }, (_, i) => `The rope walk ran a quarter mile, and strand ${i + 1} was laid down by the boys at dawn.`).join(` ${FILL[3]} ${FILL[4]} ${FILL[5]} `);

let root;
const ID = "lamplighter";
function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2));
}
const entry = (id, transcript, provenance, extra = {}) => ({ id, at: "2026-01-01T00:00:00Z", promptId: "free:note", question: "", transcript, tags: [], provenance, ...extra });

let figure;
before(async () => {
  root = mkdtempSync(path.join(tmpdir(), "thespis-passages-"));
  const dir = path.join(root, "characters", ID);
  writeJson(path.join(dir, "manifest.json"), { id: ID, displayName: "The Lamplighter", kind: "twin", twin: { relation: "historical", boundary: "1890-12-31" } });
  writeJson(path.join(dir, "anchor.json"), { facts: { trade: "A lamplighter on an invented coast who keeps a careful log." } });
  writeJson(path.join(dir, "psyche.json"), { values: ["Plain dealing with weather and with people alike."] });
  writeFileSync(path.join(dir, "prompt.md"), "You are the lamplighter of an invented harbour town.");
  const journal = [
    entry("kettle-long", kettleEntry, { sourceId: "S-1", date: "1885-03", register: "spoken" }),
    entry("tide", `${FILL[0]} A tide table is a promise the sea makes and mostly keeps. ${FILL[1]}`, { sourceId: "S-2", date: "1887", register: "prose" }),
    entry("held-split", "The harbour bell is rung by hand at noon by whoever is nearest to it.", { sourceId: "S-1", date: "1886" }, { promptId: "opinions.alone" }),
    entry("held-source", "A signal flag means nothing to a man who has never been taught to read it.", { sourceId: "S-9", date: "1886" }),
    entry("late", "The foghorn they installed is louder than any bell and twice as stupid.", { sourceId: "S-1", date: "1893" }),
    entry("lantern", LANTERN_QUOTE, { sourceId: "S-2", date: "1888", register: "prose" }),
    entry("gannet", "Gannets fold like letters and post themselves into the sea.", { sourceId: "S-2", date: "1889-07-04", register: "prose" }),
    entry("rope", ROPE, { sourceId: "S-1", date: "1884", register: "spoken" }),
  ];
  for (const e of journal) writeJson(path.join(dir, "journal", "entries", `${e.id}.json`), e);
  writeJson(path.join(dir, "dossier.json"), { quotes: [LANTERN_QUOTE, COMPASS_QUOTE], evidence: [{ type: "habit", note: "He trusts the barometer over the almanac, as his log shows repeatedly.", quote: EVIDENCE_QUOTE, from: { sourceId: "S-2", date: "1888" } }] });
  writeJson(path.join(dir, "sources.json"), { "S-1": { title: "Harbour Talks", year: "1886", register: "spoken" }, "S-2": { title: "The Lamp Log", year: "1889", register: "prose" }, "S-9": { title: "Later Recollections", year: "1901" } });
  writeJson(path.join(root, "resources", ID, "routing.json"), { twin: ID, sources: { "S-1": { peak_twin_use: "corpus" }, "S-2": { peak_twin_use: "corpus" }, "S-9": { peak_twin_use: "corpus", heldout_peak: true } } });
  writeJson(path.join(root, "data", "twins", ID, "items", "split.json"), { formatVersion: 1, twinId: ID, heldOut: ["opinions.alone"], trainable: [] });
  // A second character whose index is never built before the "not ready" test.
  const dir2 = path.join(root, "characters", "unbuilt");
  writeJson(path.join(dir2, "manifest.json"), { id: "unbuilt", kind: "twin" });
  writeJson(path.join(dir2, "journal", "entries", "a.json"), entry("a", "A tide table is a promise the sea makes and mostly keeps.", null));

  A.setAttributionRoot(root);
  P.setPassageRecallRoot(root);
  A.setAttributionEmbedder(stubEmbedder);
  await A.buildPassageIndex(A.loadCorpus(ID), stubEmbedder);
  figure = {
    id: ID,
    manifest: { id: ID, displayName: "The Lamplighter", kind: "twin", twin: { boundary: "1890-12-31" } },
    prompt: "You are the lamplighter of an invented harbour town.",
    anchor: { facts: { trade: "A lamplighter." } },
    psyche: {},
    world: { entries: [] },
    story: "",
    voiceSamples: [LANTERN_QUOTE, COMPASS_QUOTE],
    evidence: [{ type: "habit", note: "He trusts the barometer over the almanac, as his log shows repeatedly.", quote: EVIDENCE_QUOTE }],
  };
});

after(() => {
  A.setAttributionRoot(null);
  A.setAttributionEmbedder(undefined);
  P.setPassageRecallRoot(null);
  globalThis.fetch = realFetch;
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    // temp
  }
});

const ON = (over = {}) => ({ retrieval: { passages: { enabled: true, ...over } } });
const recall = (settings, axis, cos = 1, extra = {}) => P.recallPassages({ figure, settings, embedder: stubEmbedder, queryVector: q(axis, cos), waitMs: 3000, ...extra });

// ---------------------------------------------------------------- settings
test("settings: off by default, defaults, clamps", () => {
  assert.deepEqual(P.passageSettings({}), { ...P.PASSAGE_DEFAULTS, perSource: 3 });
  assert.equal(P.passageSettings({ retrieval: { passages: { enabled: "yes" } } }).enabled, false, "only true turns it on");
  assert.equal(P.passageSettings({ retrieval: { enabled: false, passages: { enabled: true } } }).enabled, false, "retrieval off turns it off");
  const c = P.passageSettings({ retrieval: { passages: { enabled: true, k: 999, budgetTokens: 5, minScore: 2, perEntry: 0, passageChars: "x" } } });
  assert.deepEqual([c.k, c.budgetTokens, c.minScore, c.perEntry, c.passageChars], [64, 100, 0.95, 1, 700]);
  assert.deepEqual(P.passageCondition(ON({ k: 24, budgetTokens: 6000 })), { enabled: true, k: 24, budgetTokens: 6000, minScore: 0.72 });
});

// ---------------------------------------------------------------- off
test("off: nothing runs and the compiled prompt is unchanged", async () => {
  const r = await P.recallPassages({ figure, settings: {}, embedder: stubEmbedder, queryVector: q(1, 1) });
  assert.equal(r.status, "off");
  assert.deepEqual(r.passages, []);
  const { system, meta } = compileInstructions(figure, { recentMessages: [{ role: "user", text: "Hello" }], contextTokens: 32768, maxTokens: 900 });
  const out = P.assemblePrompt({ system, systemTokens: meta.tokens, passages: [], view: [{ role: "user", content: "Hello" }], maxTokens: 900, contextTokens: 32768 });
  assert.equal(out.promptText, system, "byte-for-byte");
  assert.equal(out.promptTokens, meta.tokens);
  assert.equal(P.placePassageSection(system, ""), system);
  // The chat route runs recall only when the setting is on.
  const src = readFileSync(path.join(REPO, "server", "routes", "chat.js"), "utf8");
  assert.match(src, /passageSettings\(settings\)\.enabled \? await recallPassages/);
});

// ---------------------------------------------------------------- on
test("on: passages present, labelled, within budget, placed before the conduct footer", async () => {
  const r = await recall(ON(), 1);
  assert.equal(r.status, "ok");
  assert.ok(r.passages.length >= 1);
  const p = r.passages[0];
  assert.equal(p.key, "journal:kettle-long");
  assert.equal(p.label, "spoken, 1885-03, Harbour Talks");
  assert.ok(p.text.includes("kettle"));
  assert.ok(p.text.length <= 1400, "at most twice the cap, when two windows of one entry merge");
  for (const x of r.passages) assert.ok(x.end - x.start <= 1400);
  const section = P.passageSection(r.passages);
  assert.ok(estimateTokens(section) <= 1500 + 5);
  assert.ok(section.startsWith(P.PASSAGE_HEADING));
  const { system, meta } = compileInstructions(figure, { recentMessages: [{ role: "user", text: "Tell me about kettles" }], contextTokens: 200000, maxTokens: 900 });
  const out = P.assemblePrompt({ system, systemTokens: meta.tokens, passages: r.passages, view: [{ role: "user", content: "Tell me about kettles" }], maxTokens: 900, contextTokens: 200000 });
  assert.ok(out.promptText.indexOf(P.PASSAGE_HEADING) < out.promptText.indexOf("# Conduct"));
  assert.ok(out.promptText.indexOf(P.PASSAGE_HEADING) > out.promptText.indexOf("# Canonical anchor"));
  assert.equal(out.inPrompt.length, r.passages.length);
  assert.ok(fitsContext(out.promptTokens, 900, 200000));
});

test("on: a short entry is recalled whole; a long one never mid-sentence", async () => {
  const r = await recall(ON(), 9);
  const whole = r.passages.find((p) => p.key === "journal:gannet");
  assert.ok(whole);
  assert.equal(whole.text, "Gannets fold like letters and post themselves into the sea.");
  assert.equal(whole.label, "written, 1889-07-04, The Lamp Log");
  const k = await recall(ON({ passageChars: 200 }), 1);
  for (const p of k.passages) {
    assert.match(p.text, /^[A-Z]/, "starts at a sentence start");
    assert.match(p.text, /[.!?]$/, "ends at a sentence end");
  }
});

test("held out: the split, a held-out source and a post-boundary entry are never recalled", async () => {
  const ex = P.recallExclusions(ID, A.loadCorpus(ID));
  assert.equal(ex.keys.get("journal:held-split"), "held-out-split");
  assert.equal(ex.keys.get("journal:held-source"), "held-out-source");
  assert.equal(ex.keys.get("journal:late"), "after-boundary");
  assert.equal(ex.boundary, "1890-12-31");
  for (const axis of [3, 4, 5]) {
    const r = await recall(ON({ minScore: 0.5 }), axis);
    assert.equal(r.passages.length, 0, `axis ${axis}`);
    assert.ok(r.drops.heldOut >= 1);
  }
  // Even with every unit in reach, no excluded key appears.
  const all = await recall(ON({ minScore: 0.5, k: 64, budgetTokens: 60000 }), 1, 1);
  for (const p of all.passages) assert.ok(!ex.keys.has(p.key));
});

test("labels: a catalogue title dated after the boundary is left off", () => {
  const doc = { kind: "journal", meta: { register: "spoken", date: "1886", sourceId: "S-9" } };
  assert.equal(P.passageLabel(ID, doc, "1890-12-31"), "spoken, 1886");
  assert.equal(P.passageLabel(ID, { kind: "journal", meta: { date: "1895" } }, "1890-12-31"), "");
});

test("dedupe: compiled quotes, the quote's own entry, and recalled evidence quotes", async () => {
  const lantern = await recall(ON({ minScore: 0.5 }), 6);
  assert.equal(lantern.passages.length, 0, "the entry that repeats a compiled quote is dropped");
  assert.ok(lantern.drops.dupQuote >= 1);
  const compass = await recall(ON({ minScore: 0.5 }), 7);
  assert.equal(compass.passages.length, 0, "a compiled dossier quote is not recalled again");
  assert.ok(compass.drops.dupQuote >= 1);
  const ev = await recall(ON({ minScore: 0.5 }), 8, 1, { recalled: [{ kind: "evidence", id: "0", key: "evidence:0" }] });
  assert.equal(ev.passages.length, 0);
  assert.ok(ev.drops.dupEvidence >= 1);
  const evFree = await recall(ON({ minScore: 0.5 }), 8);
  assert.equal(evFree.passages[0]?.key, "evidence:0", "without the evidence note recalled, its quote may come up");
});

test("per-entry cap and merging", async () => {
  const r = await recall(ON({ passageChars: 200, perEntry: 2 }), 1);
  const fromEntry = r.passages.filter((p) => p.key === "journal:kettle-long");
  assert.equal(fromEntry.length, 2);
  assert.ok(r.drops.perEntry >= 1);
  // Windows from one entry never overlap.
  const [a, b] = fromEntry.sort((x, y) => x.start - y.start);
  assert.ok(a.end < b.start);
});

test("floor respected", async () => {
  const below = await recall(ON({ minScore: 0.72 }), 2, 0.71);
  assert.equal(below.passages.length, 0);
  assert.ok(below.drops.floor > 0);
  const above = await recall(ON({ minScore: 0.72 }), 2, 0.73);
  assert.equal(above.passages[0]?.key, "journal:tide");
  assert.ok(above.passages.every((p) => p.score >= 0.72));
});

test("budget: stops when the token budget is spent", async () => {
  const r = await recall(ON({ minScore: 0.5, budgetTokens: 100, k: 64 }), 10);
  const cost = estimateTokens(P.passageSection(r.passages));
  assert.ok(cost <= 100 + 2, `section ${cost} tokens`);
  assert.ok(r.drops.budget > 0 || r.drops.perEntry > 0);
});

test("index not ready or no embedder: nothing added, never throws", async () => {
  const unbuilt = { id: "unbuilt", manifest: { kind: "twin" }, voiceSamples: [], evidence: [] };
  const r = await P.recallPassages({ figure: unbuilt, settings: ON(), embedder: stubEmbedder, queryVector: q(2, 1), waitMs: 0 });
  assert.equal(r.status, "index-building");
  assert.deepEqual(r.passages, []);
  A.setAttributionEmbedder(null);
  try {
    const n = await recall(ON(), 1);
    assert.equal(n.status, "no-embedder");
    assert.deepEqual(n.passages, []);
  } finally {
    A.setAttributionEmbedder(stubEmbedder);
  }
  const bad = await P.recallPassages({ figure: { id: "Not A Valid Id" }, settings: ON(), embedder: stubEmbedder, queryVector: q(1, 1) });
  assert.equal(bad.status, "error");
  assert.deepEqual(bad.passages, []);
  const wrongDims = await P.recallPassages({ figure, settings: ON(), embedder: { id: "ollama:other" }, queryVector: [1, 0], queryText: "" , waitMs: 3000 });
  assert.deepEqual(wrongDims.passages, []);
});

test("small context: passages are trimmed before history", async () => {
  const r = await recall(ON({ minScore: 0.5, k: 64, budgetTokens: 60000, passageChars: 200 }), 1);
  assert.ok(r.passages.length >= 2);
  const history = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `${FILL[i % FILL.length]} ${FILL[(i + 1) % FILL.length]}` }));
  const { system, meta } = compileInstructions(figure, { recentMessages: [], contextTokens: 32768, maxTokens: 900 });
  const sectionTokens = estimateTokens(P.passageSection(r.passages));
  const historyCost = P.historyTokens(history);
  // A window where everything fits except about half the passages.
  const contextTokens = meta.tokens + historyCost + 900 + 500 + 2 + Math.floor(sectionTokens / 2);
  const before = windowMessages(history, meta.tokens, 900, contextTokens);
  assert.equal(before.length, history.length, "history fits without passages");
  const out = P.assemblePrompt({ system, systemTokens: meta.tokens, passages: r.passages, view: history, maxTokens: 900, contextTokens });
  assert.ok(out.trimmed >= 1 && out.inPrompt.length < r.passages.length);
  assert.ok(fitsContext(out.promptTokens, 900, contextTokens));
  const afterWin = windowMessages(history, out.promptTokens, 900, contextTokens);
  assert.equal(afterWin.length, history.length, "no history was dropped for passages");
  // Trimming drops the lowest scores first.
  const minKept = Math.min(...out.inPrompt.map((p) => p.score));
  const dropped = r.passages.filter((p) => !out.inPrompt.includes(p));
  assert.ok(dropped.every((p) => p.score <= minKept));
  // No room at all: the compiled prompt goes out unchanged.
  const none = P.assemblePrompt({ system, systemTokens: meta.tokens, passages: r.passages, view: history, maxTokens: 900, contextTokens: meta.tokens + historyCost + 900 });
  assert.equal(none.promptText, system);
  assert.equal(none.inPrompt.length, 0);
});

test("32k local voice with the defaults still fits", async () => {
  const r = await recall(ON(), 1);
  const { system, meta } = compileInstructions(figure, { recentMessages: [{ role: "user", text: "Kettles?" }], contextTokens: 32768, maxTokens: 900 });
  const out = P.assemblePrompt({ system, systemTokens: meta.tokens, passages: r.passages, view: [{ role: "user", content: "Kettles?" }], maxTokens: 900, contextTokens: 32768 });
  assert.equal(out.inPrompt.length, r.passages.length);
  assert.ok(fitsContext(out.promptTokens, 900, 32768));
});

test("recalled event items: kind passage, entry key, score, preview at most 160 characters", async () => {
  const r = await recall(ON({ minScore: 0.5, k: 64, budgetTokens: 60000 }), 10);
  const items = P.passageEventItems(r.passages);
  assert.ok(items.length >= 1);
  for (const item of items) {
    assert.deepEqual(Object.keys(item).sort(), ["id", "kind", "score", "text"]);
    assert.equal(item.kind, "passage");
    assert.match(item.id, /^(journal|quote|evidence):/);
    assert.ok(item.text.length <= 160);
    assert.equal(typeof item.score, "number");
  }
});

test("inPrompt: sources recalled this turn or compiled as quotes are marked", async () => {
  const r = await recall(ON(), 2);
  const tide = r.passages.find((p) => p.key === "journal:tide");
  assert.ok(tide);
  const reply = "A tide table is a promise the sea makes and mostly keeps, I always say. The compass rose is a flower that only sailors are permitted to pick. Nothing else to add today.";
  const attribution = await A.attributeReply(ID, reply, { embedder: null });
  const ctx = { passages: [{ key: tide.key, start: tide.start, end: tide.end, text: tide.text }], quotes: [LANTERN_QUOTE, COMPASS_QUOTE], evidence: [] };
  P.markInPrompt(attribution, ID, ctx);
  const own = attribution.spans.filter((s) => s.tier === "own");
  assert.equal(own.length, 2);
  for (const s of own) assert.ok(s.sources.some((x) => x.inPrompt === true), s.sources.map((x) => x.key).join());
  assert.deepEqual(attribution.promptTrace, { marked: 2, inPrompt: 2, passages: 1, quotes: 2 });
  // Nothing in the prompt: nothing marked.
  const bare = await A.attributeReply(ID, reply, { embedder: null });
  P.markInPrompt(bare, ID, { passages: [], quotes: [], evidence: [] });
  assert.ok(bare.spans.every((s) => s.sources.every((x) => !x.inPrompt)));
  assert.equal(bare.promptTrace.inPrompt, 0);
  // Never throws on junk.
  assert.equal(P.markInPrompt(null, ID, ctx), null);
});

test("twin-smoke: passages counted apart from notes, promptTrace kept; older streams unchanged", async () => {
  const { parseChatStream, result } = await import("../scripts/twin-smoke.mjs");
  const sse = (...events) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  const body = sse(
    { type: "recalled", speaker: ID, items: [{ kind: "evidence", id: "0", score: 0.6, text: "x" }, { kind: "passage", id: "journal:tide", score: 0.8, text: "y" }, { kind: "passage", id: "journal:gannet", score: 0.75, text: "z" }] },
    { type: "speaker_done", speaker: ID, text: "Hello." },
    { type: "attribution", speaker: ID, attribution: { promptTrace: { marked: 3, inPrompt: 2, passages: 2, quotes: 1 } } },
  );
  const parsed = parseChatStream(body, ID);
  assert.deepEqual(parsed, { reply: "Hello.", recalled: 1, passagesRecalled: 2, promptTrace: { marked: 3, inPrompt: 2, passages: 2, quotes: 1 } });
  const row = result({ id: "p" }, 1, 2, null, parsed);
  assert.equal(row.passagesRecalled, 2);
  assert.deepEqual(row.promptTrace, parsed.promptTrace);
  assert.deepEqual(parseChatStream(sse({ type: "recalled", speaker: ID, items: [{ kind: "evidence" }] }, { type: "speaker_done", speaker: ID, text: "Hi." }), ID), { reply: "Hi.", recalled: 1 });
});

test("attribution-report: share of marked sentences in the prompt, and absent for older runs", () => {
  const smoke = path.join(root, "smoke.json");
  const out = path.join(root, "report.json");
  const results = [
    { probe: "a", run: 1, reply: "A tide table is a promise the sea makes and mostly keeps, I say.", promptTrace: { marked: 1, inPrompt: 1, passages: 2, quotes: 2 } },
    { probe: "b", run: 1, reply: "Nothing of the sort.", promptTrace: { marked: 3, inPrompt: 0, passages: 0, quotes: 2 } },
  ];
  writeFileSync(smoke, JSON.stringify({ specVersion: "v1", voiceModel: "stub", passageRecall: { enabled: true, k: 8, budgetTokens: 1500, minScore: 0.72 }, results }));
  const run = spawnSync(process.execPath, [path.join(REPO, "scripts", "attribution-report.mjs"), "--twin", ID, "--smoke", smoke, "--out", out, "--embedder", "none"], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(readFileSync(out, "utf8"));
  assert.deepEqual(report.aggregate.promptTrace, { replies: 2, marked: 4, inPrompt: 1, share: 0.25, meanPassages: 1 });
  assert.deepEqual(report.header.run.passageRecall, { enabled: true, k: 8, budgetTokens: 1500, minScore: 0.72 });
  writeFileSync(smoke, JSON.stringify({ results: results.map(({ promptTrace, ...r }) => r) }));
  const old = spawnSync(process.execPath, [path.join(REPO, "scripts", "attribution-report.mjs"), "--twin", ID, "--smoke", smoke, "--out", out, "--embedder", "none"], { cwd: root, encoding: "utf8" });
  assert.equal(old.status, 0, old.stderr);
  assert.equal(JSON.parse(readFileSync(out, "utf8")).aggregate.promptTrace, null);
  assert.match(old.stdout, /in prompt not recorded/);
});

test("framing text: second person, no corpus text, no instruction to quote", () => {
  assert.doesNotMatch(P.PASSAGE_FRAMING, /\b(he|she|his|her|him)\b/i);
  assert.doesNotMatch(P.PASSAGE_FRAMING, /quot|verbatim|repeat|recite/i);
  assert.match(P.PASSAGE_FRAMING, /person in front of you/);
});
