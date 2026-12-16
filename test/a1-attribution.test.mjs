// A1: source attribution — splitter offsets, own-words runs, the near and
// profile tiers, summaries, the passage index, the passage route's full and
// excerpt modes, the sessions whitelist, the chat-round guard and the report
// script. Every character here is an invented fixture built in a temp dir;
// the embedder is a deterministic stub; nothing touches the network.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  throw new Error(`network refused in tests: ${url}`);
};

const A = await import("../server/lib/attribution.js");

// ---------------------------------------------------------------- fixture
// Invented text. Journal sentences carry a tag word the stub embedder keys on.
const ENTRY_ONE = [
  "The lighthouse keeper counted the gulls every morning before the kettle had boiled.",
  "A tide table is a kind of promise that the sea makes and mostly keeps for us.",
  "Lantern oil smells of winter, and winter smells of everything we failed to mend.",
].join(" ");
const ENTRY_TWO = "Copper kettles sing in a key that no tuning fork has ever managed to find.\n\nThe harbour bell is rung by hand at noon, and the hand belongs to whoever is nearest.";
const QUOTE_STANDALONE = "Ballast is the art of carrying what you do not need so that you may keep what you do.";
const QUOTE_DUP = "counted the gulls every morning before the kettle had boiled";
const EVIDENCE_QUOTE = "Every pier is a sentence that the town never finishes saying out loud.";
const ANCHOR = { chronology: ["He kept the north light at Gannet Point for eleven long winters without leave."], facts: { trade: "A keeper of lights who distrusts almanacs and trusts barometers instead." } };
const PSYCHE = { moralLines: ["He will tell a stranger the weather before he tells them his name."] };
const PROMPT = "You are the keeper. You speak plainly about weather, lamps, and the habits of birds over cold water.";

let root;
const DIMS = 16;
// Tag word -> direction. Queries use the same table, so cosine is controlled.
const unit = (i) => Array.from({ length: DIMS }, (_, k) => (k === i ? 1 : 0));
const mix = (i, j, a) => Array.from({ length: DIMS }, (_, k) => (k === i ? a : k === j ? Math.sqrt(1 - a * a) : 0));
const TABLE = [
  [/tide table/i, unit(1)],
  [/lantern oil/i, unit(2)],
  [/harbour bell/i, unit(3)],
  [/barometers instead/i, unit(5)],
  // Queries:
  [/QNEAR80/, mix(1, 9, 0.8)], // cos 0.80 with the tide-table unit: at threshold
  [/QNEAR79/, mix(2, 9, 0.79)], // cos 0.79 with the lantern unit: below
  [/QPROFILE/, mix(5, 9, 0.85)], // close only to the profile
];
let embedCalls = 0;
const stubEmbedder = {
  id: "ollama:stub-embed",
  async embed(texts) {
    embedCalls += 1;
    return texts.map((t) => {
      for (const [re, v] of TABLE) if (re.test(t)) return v;
      // Anything else: a direction of its own, far from every tag.
      let h = 7;
      for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      const v = new Array(DIMS).fill(0);
      v[10 + (h % 6)] = 1;
      return v;
    });
  },
};

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2));
}

function makeCharacter(id, { journal = [], quotes = [], evidence = [], spec = true, consent = null, badEntry = false } = {}) {
  const dir = path.join(root, "characters", id);
  writeJson(path.join(dir, "manifest.json"), { id, displayName: id, shortName: id });
  if (spec) {
    writeJson(path.join(dir, "anchor.json"), ANCHOR);
    writeJson(path.join(dir, "psyche.json"), PSYCHE);
    writeFileSync(path.join(dir, "prompt.md"), PROMPT);
  }
  if (quotes.length || evidence.length) writeJson(path.join(dir, "dossier.json"), { quotes, evidence });
  journal.forEach((e, i) => writeJson(path.join(dir, "journal", "entries", `${e.id || `e${i}`}.json`), e));
  if (badEntry) {
    mkdirSync(path.join(dir, "journal", "entries"), { recursive: true });
    writeFileSync(path.join(dir, "journal", "entries", "zz-broken.json"), "{ not json");
    writeFileSync(path.join(dir, "journal", "entries", "zz-empty.json"), "");
  }
  if (consent) writeJson(path.join(dir, "consent.json"), consent);
}

before(() => {
  root = mkdtempSync(path.join(tmpdir(), "thespis-attr-"));
  const journal = [
    { id: "entry-one", question: "Logbook — I (imported, own words)", transcript: ENTRY_ONE, tags: ["imported", "own-words", "1891"] },
    { id: "entry-two", question: "spoken, interview, 1890-05 — Harbour talk [B-777] (answer 3)\nInterviewer's question (context, not his words): invented", transcript: ENTRY_TWO, provenance: { sourceId: "B-777", date: "1890-05", register: "spoken", file: "sources/B-777/talk.txt", from: 10, to: 160, page: "pp. 4-5" } },
  ];
  makeCharacter("keeper", { journal, quotes: [QUOTE_STANDALONE, QUOTE_DUP], evidence: [{ note: "He prefers barometers to almanacs, a habit noted in his logbook entries.", quote: EVIDENCE_QUOTE, from: { entryId: "entry-one" } }], badEntry: true });
  writeJson(path.join(root, "characters", "keeper", "sources.json"), { "B-777": { title: "Harbour Talk", year: "1890", kind: "interview", register: "spoken", citation: "Harbour Talk (1890)" } });
  makeCharacter("keeper-copyright", { journal, consent: { relation: "historical", corpus: { license: "in-copyright", localOnly: false } } });
  makeCharacter("keeper-living", { journal, consent: { relation: "self", cloudOptIn: false } });
  makeCharacter("profile-only", { journal: [] });
  makeCharacter("bare", { journal: [], spec: false });
  A.setAttributionRoot(root);
  A.setAttributionEmbedder(stubEmbedder);
});

after(() => {
  A.setAttributionRoot(null);
  A.setAttributionEmbedder(undefined);
  globalThis.fetch = realFetch;
  delete process.env.THESPIS_HOSTED;
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    // temp
  }
});

// ---------------------------------------------------------------- splitter
test("splitter: offsets, abbreviations, quotes and stage business", () => {
  const text = `*He sets down the lamp.* Mr. Hale said "Go home." I did not. (Pause.) The Rev. Dr. Moss came at 4 p.m. and left.`;
  const parts = A.splitSentences(text);
  for (const p of parts) assert.equal(text.slice(p.s, p.e), p.text);
  const stage = parts.filter((p) => p.kind === "stage").map((p) => p.text);
  assert.deepEqual(stage, ["*He sets down the lamp.*", "(Pause.)"]);
  const speech = parts.filter((p) => p.kind === "speech").map((p) => p.text);
  assert.deepEqual(speech, ['Mr. Hale said "Go home."', "I did not.", "The Rev. Dr. Moss came at 4 p.m. and left."]);
});

test("splitter: paragraph breaks and trailing text", () => {
  const text = "First line without a stop\n\nSecond one. third lower-case continues";
  const speech = A.splitSentences(text).filter((p) => p.kind === "speech").map((p) => p.text);
  assert.deepEqual(speech, ["First line without a stop", "Second one. third lower-case continues"]);
});

test("textHash is stable and length-sensitive", () => {
  assert.equal(A.textHash("abc"), A.textHash("abc"));
  assert.notEqual(A.textHash("abc"), A.textHash("abd"));
  assert.match(A.textHash(""), /^0-[0-9a-f]{8}$/);
});

// ---------------------------------------------------------------- own runs
test("own: an 8-word run marks the RUN, with exact offsets on both sides", async () => {
  const run = "a tide table is a kind of promise that the sea makes";
  const reply = `Well now. I always say ${run}, as my father did.`;
  const r = await A.attributeReply("keeper", reply, { embedder: null });
  const own = r.spans.filter((s) => s.tier === "own");
  assert.equal(own.length, 1);
  assert.equal(reply.slice(own[0].start, own[0].end).toLowerCase(), run);
  assert.equal(own[0].words, 12);
  const src = own[0].sources[0];
  assert.equal(src.key, "journal:entry-one");
  assert.equal(src.kind, "journal");
  assert.equal(ENTRY_ONE.slice(src.match.start, src.match.end).toLowerCase(), run);
  assert.equal(src.label, "Logbook — I");
  assert.equal(src.date, "1891");
  assert.equal(r.semantic, "unavailable");
  assert.equal(r.summary.own, 1);
  assert.equal(r.summary.speech, 2);
  assert.equal(r.summary.sourcedShare, 0.5);
});

test("own: seven shared words is not enough", async () => {
  const r = await A.attributeReply("keeper", "Say it: a tide table is a kind of thing.", { embedder: null });
  assert.equal(r.spans.filter((s) => s.tier === "own").length, 0);
});

test("own: catalogue labels and provenance fields reach the source", async () => {
  const reply = "They told me the harbour bell is rung by hand at noon, and that was that.";
  const r = await A.attributeReply("keeper", reply, { embedder: null });
  const src = r.spans.find((s) => s.tier === "own").sources[0];
  assert.equal(src.key, "journal:entry-two");
  assert.equal(src.label, "Harbour Talk (1890)");
  assert.equal(src.title, "Harbour talk");
  assert.equal(src.date, "1890-05");
  assert.equal(src.page, "pp. 4-5");
  assert.equal(src.sourceId, "B-777");
});

test("own: a dossier quote found in the journal is not a second source; a standalone one is", async () => {
  const corpus = A.loadCorpus("keeper");
  assert.ok(!corpus.byKey.has("quote:1"), "duplicate quote folded into its journal entry");
  assert.ok(corpus.byKey.has("quote:0"));
  assert.ok(corpus.byKey.has("evidence:0"));
  assert.equal(corpus.badEntries, 2, "unparseable and empty entries are tolerated and counted");
  const r = await A.attributeReply("keeper", `Remember: ${QUOTE_STANDALONE}`, { embedder: null });
  const own = r.spans.find((s) => s.tier === "own");
  assert.equal(own.sources[0].key, "quote:0");
  const ev = await A.attributeReply("keeper", `I wrote once that ${EVIDENCE_QUOTE}`, { embedder: null });
  const evSrc = ev.spans.find((s) => s.tier === "own").sources[0];
  assert.equal(evSrc.key, "evidence:0");
  assert.equal(evSrc.label, "Logbook — I", "evidence linked to an entry carries its label");
});

test("own: stage business is a barrier and is not counted as speech", async () => {
  const reply = "*A tide table is a kind of promise that the sea makes.* Nothing more to say.";
  const r = await A.attributeReply("keeper", reply, { embedder: null });
  assert.equal(r.spans.length, 0);
  assert.equal(r.summary.stage, 1);
  assert.equal(r.summary.speech, 1);
});

// ---------------------------------------------------------------- near / profile
test("index: built from vectors and offsets only, no text", async () => {
  const corpus = A.loadCorpus("keeper");
  const { state } = await A.buildPassageIndex(corpus, stubEmbedder);
  assert.equal(state.status, "ready");
  const file = path.join(root, "data", "index", "keeper.passages.json");
  const raw = readFileSync(file, "utf8");
  for (const needle of ["lighthouse", "tide table", "Copper kettles", "Ballast", "Gannet", "barometers", "keeper. You speak"]) assert.ok(!raw.includes(needle), `index must not hold text (${needle})`);
  const parsed = JSON.parse(raw);
  assert.equal(parsed.embedder, "ollama:stub-embed");
  assert.ok(parsed.groups["journal:entry-one"].units.length >= 2);
  // Incremental: a second build embeds nothing.
  const calls = embedCalls;
  const again = await A.buildPassageIndex(corpus, stubEmbedder);
  assert.equal(again.embedded, 0);
  assert.equal(embedCalls, calls);
});

test("near: cosine at the threshold marks the sentence; just below does not", async () => {
  const reply = "QNEAR80 the almanac was wrong again this spring. QNEAR79 my lamps burned low all week.";
  const r = await A.attributeReply("keeper", reply, {});
  assert.equal(r.semantic, "ready");
  const near = r.spans.filter((s) => s.tier === "near");
  assert.equal(near.length, 1);
  assert.equal(reply.slice(near[0].start, near[0].end), "QNEAR80 the almanac was wrong again this spring.");
  assert.ok(near[0].score >= 0.8 && near[0].score < 0.81);
  const src = near[0].sources[0];
  assert.equal(src.key, "journal:entry-one");
  assert.match(ENTRY_ONE.slice(src.match.start, src.match.end), /tide table/i);
  assert.equal(r.summary.near, 1);
  assert.equal(r.summary.none, 1);
  assert.equal(r.summary.sourcedShare, 0.5);
});

test("near: an own run inside a near sentence splits it; spans never overlap", async () => {
  const run = "lantern oil smells of winter, and winter smells of everything";
  const reply = `QNEAR80 and also ${run} I ever knew.`;
  const r = await A.attributeReply("keeper", reply, {});
  const tiers = r.spans.map((s) => s.tier);
  assert.deepEqual(tiers, ["near", "own", "near"]);
  for (let i = 1; i < r.spans.length; i++) assert.ok(r.spans[i].start >= r.spans[i - 1].end, "no overlap");
  const own = r.spans.find((s) => s.tier === "own");
  assert.equal(reply.slice(own.start, own.end).toLowerCase(), run);
  assert.equal(r.summary.own, 1, "a sentence with an own run counts as own");
  assert.equal(r.summary.near, 0);
});

test("profile: a sentence close only to the written profile", async () => {
  const r = await A.attributeReply("keeper", "QPROFILE I never did trust the printed forecasts.", {});
  const span = r.spans[0];
  assert.equal(span.tier, "profile");
  assert.equal(span.sources[0].kind, "spec");
  assert.ok(!("match" in span.sources[0]), "a profile source has no passage");
  assert.match(span.sources[0].location, /^anchor\.facts/);
  assert.equal(r.summary.profile, 1);
  assert.equal(r.summary.sourcedShare, 0);
});

test("profile: an 8-word run shared with the profile, on a character with no journal", async () => {
  const reply = "You know I kept the north light at Gannet Point for eleven long winters.";
  const r = await A.attributeReply("profile-only", reply, { embedder: null });
  assert.equal(r.noSources, true);
  const span = r.spans[0];
  assert.equal(span.tier, "profile");
  assert.equal(span.sources[0].location, "anchor.chronology");
  assert.equal(r.summary.profile, 1);
});

test("nothing genuine, nothing written: no marks, every sentence unmarked", async () => {
  const r = await A.attributeReply("bare", "Hello there. Nothing to trace here at all.", { embedder: null });
  assert.equal(r.spans.length, 0);
  assert.equal(r.noSources, true);
  assert.deepEqual(r.summary, { speech: 2, own: 0, near: 0, profile: 0, none: 2, stage: 0, sourcedShare: 0 });
  const status = await A.attributionStatus("bare", { settings: {} });
  assert.equal(status.hasSources, false);
});

test("summary arithmetic and the recorded thresholds", async () => {
  const reply = "QNEAR80 one. *He nods.* Plain words here. QPROFILE more plain. A tide table is a kind of promise that the sea makes.";
  const r = await A.attributeReply("keeper", reply, {});
  const s = r.summary;
  assert.equal(s.speech, s.own + s.near + s.profile + s.none);
  assert.equal(s.stage, 1);
  assert.equal(s.sourcedShare, Math.round(((s.own + s.near) / s.speech) * 1000) / 1000);
  assert.deepEqual(r.thresholds, { ngram: 8, near: 0.8, profile: 0.8 });
  assert.equal(r.v, 1);
  assert.equal(r.textHash, A.textHash(reply));
});

test("semantic unavailable: no embedder gives the verbatim tier only, and says so", async () => {
  A.setAttributionEmbedder(null);
  try {
    const r = await A.attributeReply("keeper", "QNEAR80 the almanac was wrong. A tide table is a kind of promise that the sea makes.", {});
    assert.equal(r.semantic, "unavailable");
    assert.deepEqual(r.spans.map((x) => x.tier), ["own"]);
  } finally {
    A.setAttributionEmbedder(stubEmbedder);
  }
});

test("a cloud embedder is refused for a protected corpus and a living twin", async () => {
  const cloud = { id: "openai:stub", embed: async () => { throw new Error("must not be called"); } };
  A.setAttributionEmbedder(cloud);
  try {
    assert.equal(await A.attributionEmbedder(A.loadCorpus("keeper-copyright")), null);
    assert.equal(await A.attributionEmbedder(A.loadCorpus("keeper-living")), null);
    assert.equal((await A.attributionEmbedder(A.loadCorpus("keeper"))).id, "openai:stub");
  } finally {
    A.setAttributionEmbedder(stubEmbedder);
  }
});

// ---------------------------------------------------------------- passages
test("passage: public domain is always full, with the match highlighted", async () => {
  process.env.THESPIS_HOSTED = "1";
  try {
    const p = A.getPassage("keeper", { key: "journal:entry-two", start: 0, end: 20 }, { hosted: true });
    assert.equal(p.mode, "full");
    assert.equal(p.text, ENTRY_TWO);
    assert.deepEqual(p.highlight, { start: 0, end: 20 });
    assert.equal(p.citation.label, "Harbour Talk (1890)");
    assert.deepEqual(p.citation.locator, { file: "sources/B-777/talk.txt", from: 10, to: 160, page: "pp. 4-5" });
  } finally {
    delete process.env.THESPIS_HOSTED;
  }
});

test("passage: protected corpus is full locally, excerpt when hosted or set to excerpt", async () => {
  const r = await A.attributeReply("keeper-copyright", "Truly, the harbour bell is rung by hand at noon, and the hand belongs to whoever is nearest, always.", { embedder: null });
  const src = r.spans.find((s) => s.tier === "own").sources[0];
  const ask = { key: src.key, start: src.match.start, end: src.match.end, t: src.t };
  assert.equal(A.getPassage("keeper-copyright", ask, {}).mode, "full");
  for (const opts of [{ hosted: true }, { settings: { attribution: { protectedPassages: "excerpt" } } }]) {
    const p = A.getPassage("keeper-copyright", ask, opts);
    assert.equal(p.mode, "excerpt");
    assert.ok(ENTRY_TWO.includes(p.text));
    assert.ok(p.text.split(/\s+/).length <= 40);
    assert.ok(!p.text.includes("Copper"), "no surrounding context");
    assert.deepEqual(p.highlight, { start: 0, end: p.text.length });
  }
  // Excerpts need an issued ticket; a widened range is refused.
  assert.throws(() => A.getPassage("keeper-copyright", { ...ask, start: 0 }, { hosted: true }), (e) => e.statusCode === 403);
  assert.throws(() => A.getPassage("keeper-copyright", { key: src.key }, { hosted: true }), (e) => e.statusCode === 400);
});

test("passage: excerpt is capped at 40 words", () => {
  const long = Array.from({ length: 70 }, (_, i) => `word${i}`).join(" ");
  makeCharacter("long-copyright", { journal: [{ id: "long", question: "x", transcript: long }], consent: { relation: "historical", corpus: { license: "in-copyright" } } });
  const t = A.matchTicket("long-copyright", "journal:long", 0, long.length);
  const p = A.getPassage("long-copyright", { key: "journal:long", start: 0, end: long.length, t }, { hosted: true });
  assert.equal(p.text.split(" ").length, 40);
  assert.equal(p.truncated, true);
});

test("passage: living twin refused when hosted; keys validated strictly", () => {
  assert.equal(A.getPassage("keeper-living", { key: "journal:entry-one" }, {}).mode, "full");
  assert.throws(() => A.getPassage("keeper-living", { key: "journal:entry-one" }, { hosted: true }), (e) => e.statusCode === 403);
  for (const key of ["../consent.json", "journal:../../x", "journal:a/b", "spec:anchor.chronology", "file:x", "", "quote:-1"]) {
    assert.throws(() => A.getPassage("keeper", { key }, {}), (e) => e.statusCode === 400, key);
  }
  assert.throws(() => A.getPassage("keeper", { key: "journal:nope" }, {}), (e) => e.statusCode === 404);
  assert.throws(() => A.getPassage("../keeper", { key: "journal:entry-one" }, {}), (e) => e.statusCode === 400);
});

test("passage route: hosted env switches a protected corpus to excerpt", async () => {
  const { handleGetPassage } = await import("../server/routes/attribution.js");
  const call = async (query) => {
    let status = 0;
    let body = null;
    const res = { setHeader() {}, status(c) { status = c; return this; }, json(b) { body = b; return this; } };
    await handleGetPassage({ params: { id: "keeper-copyright" }, query }, res);
    return { status, body };
  };
  const r = await A.attributeReply("keeper-copyright", "Truly, the harbour bell is rung by hand at noon, and the hand belongs to whoever is nearest.", { embedder: null });
  const src = r.spans.find((s) => s.tier === "own").sources[0];
  const q = { key: src.key, start: String(src.match.start), end: String(src.match.end), t: src.t };
  // The route reads settings from <cwd>/data/settings.json; run it from the fixture root.
  const cwd = process.cwd();
  process.chdir(root);
  try {
    assert.equal((await call(q)).body.mode, "full");
    process.env.THESPIS_HOSTED = "1";
    const hosted = await call(q);
    assert.equal(hosted.status, 200);
    assert.equal(hosted.body.mode, "excerpt");
    assert.equal((await call({ ...q, key: "../../etc" })).status, 400);
  } finally {
    delete process.env.THESPIS_HOSTED;
    process.chdir(cwd);
  }
});

// ---------------------------------------------------------------- integration guards
test("chat round: a throwing attribution never fails the round", async () => {
  const entries = [
    { role: "assistant", speaker: "keeper", text: "First line." },
    { role: "system", kind: "stage", text: "The door bangs." },
    { role: "assistant", speaker: "keeper", text: "Second line." },
  ];
  let calls = 0;
  const out = await A.attributeRound(entries, { attribute: async () => { calls += 1; throw new Error("boom"); } });
  assert.deepEqual(out, []);
  assert.equal(calls, 2);
  const slow = await A.attributeRound(entries, { capMs: 50, attribute: () => new Promise(() => {}) });
  assert.deepEqual(slow, [], "a hung attribution is dropped at the cap");
  const ok = await A.attributeRound(entries, { attribute: async (id, text) => ({ v: 1, textHash: A.textHash(text), spans: [] }) });
  assert.deepEqual(ok.map((x) => x.index), [0, 2]);
  const off = await A.attributeRound(entries, { settings: { attribution: { enabled: false } }, attribute: async () => assert.fail("disabled") });
  assert.deepEqual(off, []);
});

test("chat route wires attribution after the final cut and before done", () => {
  const src = readFileSync(path.join(REPO, "server", "routes", "chat.js"), "utf8");
  const at = src.indexOf("attributeRound(produced");
  assert.ok(at > src.indexOf("const finalCutOn"), "after the final cut");
  assert.ok(at < src.indexOf('type: "done"'), "before done");
});

test("sessions whitelist keeps attribution (size-guarded) on assistant messages", async () => {
  const cwd = process.cwd();
  process.chdir(root);
  try {
    const { handleSaveSession, keepAttribution, MAX_ATTRIBUTION_CHARS } = await import(`../server/routes/sessions.js?fixture=${Date.now()}`);
    const attribution = { v: 1, textHash: A.textHash("Hi."), summary: {}, spans: [] };
    const huge = { v: 1, textHash: "x", spans: [{ big: "x".repeat(MAX_ATTRIBUTION_CHARS) }] };
    assert.equal(keepAttribution(attribution), true);
    assert.equal(keepAttribution(huge), false);
    assert.equal(keepAttribution({ v: 2, textHash: "x", spans: [] }), false);
    const id = "abcdef12-0000-0000-0000-000000000000";
    let status = 0;
    const res = { setHeader() {}, status(c) { status = c; return this; }, json() { return this; } };
    await handleSaveSession({ params: { id }, body: { characterId: "keeper", messages: [{ role: "user", text: "Q", attribution }, { role: "assistant", text: "Hi.", attribution }, { role: "assistant", text: "Big.", attribution: huge }] } }, res);
    assert.equal(status, 200);
    const saved = JSON.parse(readFileSync(path.join(root, "data", "sessions", `${id}.json`), "utf8"));
    assert.equal(saved.messages[0].attribution, undefined, "user messages carry none");
    assert.deepEqual(saved.messages[1].attribution, attribution);
    assert.equal(saved.messages[2].attribution, undefined, "oversized dropped");
  } finally {
    process.chdir(cwd);
  }
});

test("report script: counts and scores only, never text", () => {
  const smoke = path.join(root, "smoke.json");
  const replies = [
    "A tide table is a kind of promise that the sea makes. Then something else entirely.",
    "*He shrugs.* Nothing I can trace here.",
  ];
  writeJson(smoke, { twin: "keeper", specVersion: "v0-test", voiceModel: "stub-voice", results: replies.map((reply, i) => ({ probe: `p${i}`, reply })) });
  const out = path.join(root, "report.json");
  const run = spawnSync(process.execPath, [path.join(REPO, "scripts", "attribution-report.mjs"), "--twin", "keeper", "--smoke", smoke, "--out", out, "--embedder", "none"], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const raw = readFileSync(out, "utf8");
  for (const needle of ["tide table", "promise", "something else", "shrugs", "Nothing I can", "lighthouse", "Copper"]) assert.ok(!raw.includes(needle), `report holds no text (${needle})`);
  assert.ok(!run.stdout.includes("tide table") && !run.stderr.includes("tide table"));
  const report = JSON.parse(raw);
  assert.equal(report.header.twin, "keeper");
  assert.equal(report.header.voiceModel, "stub-voice");
  assert.equal(report.replies.length, 2);
  assert.equal(report.replies[0].own, 1);
  assert.equal(report.aggregate.replies, 2);
  assert.equal(report.aggregate.stageRate, 0.5);
  assert.equal(report.aggregate.nothingMarked, 1);
  assert.ok(existsSync(out));
});

test("catalogue: a register override labels a second work under one source id", async () => {
  const journal = [
    { id: "w-prose", question: "prose, report, 1880 — A Report [C-001]", transcript: "The report on the northern lamps was filed in triplicate and lost in duplicate by the board.", provenance: { sourceId: "C-001", date: "1880", register: "prose" } },
    { id: "w-spoken", question: "spoken, dialogue, 1880 — A Dialogue [C-001] (answer 2)", transcript: "We argued about the northern lamps until the board went home without a single decision made.", provenance: { sourceId: "C-001", date: "1880", register: "spoken" } },
  ];
  makeCharacter("two-works", { journal });
  writeJson(path.join(root, "characters", "two-works", "sources.json"), { _note: "ignored", "C-001": { title: "A Report", year: "1880", register: "prose", citation: "A Report (1880)", registers: { spoken: { title: "A Dialogue", citation: "A Dialogue (1880)" } } } });
  const prose = await A.attributeReply("two-works", "Yes, the report on the northern lamps was filed in triplicate, of course.", { embedder: null });
  const spoken = await A.attributeReply("two-works", "We argued about the northern lamps until the board went home, I recall.", { embedder: null });
  assert.equal(prose.spans[0].sources[0].label, "A Report (1880)");
  assert.equal(spoken.spans[0].sources[0].label, "A Dialogue (1880)");
  assert.equal(spoken.spans[0].sources[0].title, "A Dialogue", "entry label kept as the title only when it differs");
});
