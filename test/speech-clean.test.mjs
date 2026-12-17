// Speech: text cleaning, id validation, voice.json validation and cache naming.
// Every voice here is an invented fixture in a temp dir; nothing is spawned and
// nothing touches the network.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

globalThis.fetch = async (url) => {
  throw new Error(`network refused in tests: ${url}`);
};

const T = await import("../server/lib/tts.js");

let root;
function writeVoice(id, service) {
  const dir = path.join(root, "data", "voice", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "voice.json"), JSON.stringify({ service }, null, 2));
  return dir;
}
function baseService(overrides = {}) {
  return {
    engine: "stub-tts",
    python: process.execPath,
    script: "stub/service.mjs",
    port: 18999,
    idleMinutes: 1,
    seed: 7,
    notice: "Synthetic voice. Test fixture.",
    reference: { clip: "fixture/ref.wav", textFile: "fixture/ref.json", textPath: ["clips", "a", "text"] },
    settings: { speed: 0.9, nfe_step: 8 },
    ...overrides,
  };
}

before(() => {
  root = mkdtempSync(path.join(tmpdir(), "speech-clean-"));
  mkdirSync(path.join(root, "stub"), { recursive: true });
  mkdirSync(path.join(root, "fixture"), { recursive: true });
  writeFileSync(path.join(root, "stub", "service.mjs"), "// not run in this file\n");
  writeFileSync(path.join(root, "fixture", "ref.wav"), Buffer.from("RIFF-fixture-bytes"));
  writeFileSync(path.join(root, "fixture", "ref.json"), JSON.stringify({ clips: { a: { text: "An invented reference line." } } }));
  T.configureTts({ root });
  writeVoice("test-voice", baseService());
});
after(() => {
  T.configureTts();
  rmSync(root, { recursive: true, force: true });
});

// ---------------------------------------------------------------- cleaning
test("action beats in single asterisks are dropped", () => {
  assert.equal(T.cleanForSpeech("*leans back* The harbour is quiet today."), "The harbour is quiet today.");
  assert.equal(T.cleanForSpeech("Well. *taps the table twice* Go on."), "Well. Go on.");
});

test("double-asterisk bold keeps its words; underscores and strike too", () => {
  assert.equal(T.cleanForSpeech("This is **very** plain."), "This is very plain.");
  assert.equal(T.cleanForSpeech("A __strong__ and _soft_ word, ~~gone~~ kept."), "A strong and soft word, gone kept.");
});

test("a reply that is only an action beat has nothing to speak", () => {
  assert.equal(T.cleanForSpeech("*nods slowly*"), "");
  assert.equal(T.cleanForSpeech("  *shrugs*  \n *smiles* "), "");
  assert.equal(T.cleanForSpeech("--- ... !!"), "");
  assert.equal(T.cleanForSpeech(""), "");
  assert.equal(T.cleanForSpeech(undefined), "");
});

test("markdown structure is stripped and lines do not run on", () => {
  const md = "# A heading\n> quoted line\n- first item\n2. second item\n\nLast line here";
  assert.equal(T.cleanForSpeech(md), "A heading. quoted line. first item. second item. Last line here.");
  assert.equal(T.cleanForSpeech("Use `the kettle` now."), "Use the kettle now.");
  assert.equal(T.cleanForSpeech("See [the chart](http://example.invalid/x) and www.example.invalid too."), "See the chart and too.");
  assert.equal(T.cleanForSpeech("Before\n```\ncode here\n```\nafter."), "Before. after.");
});

test("typography the model reads badly is normalised", () => {
  assert.equal(T.cleanForSpeech("“It’s late” — she said…"), "\"It's late\", she said...");
  assert.equal(T.cleanForSpeech("Salt & pepper, 40% off / today"), "Salt and pepper, 40 percent off today.");
  assert.equal(T.cleanForSpeech("Tea time ☃ now."), "Tea time now.");
  assert.equal(T.cleanForSpeech("Café crème."), "Café crème.");
});

test("whitespace collapses and stray punctuation before words goes", () => {
  assert.equal(T.cleanForSpeech("  , The   tide \n\n turns .  "), "The tide. turns.");
});

// ---------------------------------------------------------------- ids and config
test("bad ids are refused before any file is read", () => {
  for (const bad of ["../etc", "..", "a/b", "A-Upper", "", "x".repeat(70), "a\\b", "voice.json", null, 3]) {
    assert.throws(() => T.assertVoiceId(bad), (e) => e.statusCode === 400, String(bad));
  }
  assert.equal(T.assertVoiceId("test-voice"), "test-voice");
});

test("no voice.json means no voice; a broken one is misconfigured", () => {
  assert.deepEqual(T.loadVoice("nobody-here"), { ok: false, reason: "no-voice" });
  const dir = path.join(root, "data", "voice", "broken-json");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "voice.json"), "{ not json");
  assert.equal(T.loadVoice("broken-json").reason, "misconfigured");
  writeVoice("no-service", undefined);
  assert.equal(T.loadVoice("no-service").reason, "no-voice");
  writeVoice("bad-port", baseService({ port: 80 }));
  assert.equal(T.loadVoice("bad-port").reason, "misconfigured");
  writeVoice("missing-clip", baseService({ reference: { clip: "fixture/none.wav", textFile: "fixture/ref.json", textPath: [] } }));
  const missing = T.loadVoice("missing-clip");
  assert.equal(missing.reason, "misconfigured");
  assert.ok(!missing.detail.includes(root), "detail does not leak the path");
  writeVoice("bad-engine", baseService({ engine: "../x" }));
  assert.equal(T.loadVoice("bad-engine").reason, "misconfigured");
});

test("voiceStatus reports no-voice and hosted without spawning", async () => {
  assert.deepEqual(await T.voiceStatus("nobody-here"), { available: false, reason: "no-voice" });
  assert.deepEqual(await T.voiceStatus("test-voice", { hosted: true }), { available: false, reason: "hosted" });
  await assert.rejects(T.speak("test-voice", "Hello there.", { hosted: true }), (e) => e.statusCode === 409);
  await assert.rejects(T.speak("nobody-here", "Hello there."), (e) => e.statusCode === 404);
  await assert.rejects(T.warm("nobody-here"), (e) => e.statusCode === 404);
});

test("speak: empty after cleaning and over-length are decided before any service", async () => {
  assert.deepEqual(await T.speak("test-voice", "*sighs*"), { empty: true });
  const long = "word ".repeat(130); // 650 characters after cleaning
  await assert.rejects(T.speak("test-voice", long), (e) => e.statusCode === 400);
});

// ---------------------------------------------------------------- cache naming
test("clip names are SYNTHETIC_, stable, and change with anything that changes the audio", () => {
  const v = T.loadVoice("test-voice").voice;
  const a = T.clipFileName(v, "The tide turns.");
  assert.match(a, /^SYNTHETIC_stub-tts_[0-9a-f]{32}\.wav$/);
  assert.equal(T.clipFileName(v, "The tide turns."), a, "stable");
  assert.notEqual(T.clipFileName(v, "The tide turns!"), a, "text");
  assert.notEqual(T.clipFileName({ ...v, seed: 8 }, "The tide turns."), a, "seed");
  assert.notEqual(T.clipFileName({ ...v, settings: { ...v.settings, speed: 1 } }, "The tide turns."), a, "settings");
  assert.equal(T.clipFileName({ ...v, settings: { nfe_step: 8, speed: 0.9 } }, "The tide turns."), a, "settings order does not matter");
  writeFileSync(path.join(root, "fixture", "ref.json"), JSON.stringify({ clips: { a: { text: "A different invented line." } } }));
  assert.notEqual(T.clipFileName(v, "The tide turns."), a, "reference text");
  writeFileSync(path.join(root, "fixture", "ref.json"), JSON.stringify({ clips: { a: { text: "An invented reference line." } } }));
});

test("a cached clip is served without a service", async () => {
  const v = T.loadVoice("test-voice").voice;
  const cleaned = T.cleanForSpeech("*waves* A cached sentence for the fixture.");
  const file = T.clipFileName(v, cleaned);
  mkdirSync(v.paths.spoken, { recursive: true });
  const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), Buffer.alloc(40)]);
  writeFileSync(path.join(v.paths.spoken, file), wav);
  const out = await T.speak("test-voice", "*waves* A cached sentence for the fixture.");
  assert.equal(out.cache, "hit");
  assert.equal(out.file, file);
  assert.deepEqual(out.audio, wav);
});

test("the service inherits the environment without credentials", () => {
  const env = T.serviceBaseEnv({ PATH: "x", SystemRoot: "y", SOME_API_KEY: "k", HF_TOKEN: "t", DB_PASSWORD: "p", APP_SECRET: "s", KEYBOARD: "us" });
  assert.deepEqual(env, { PATH: "x", SystemRoot: "y", KEYBOARD: "us" });
});
