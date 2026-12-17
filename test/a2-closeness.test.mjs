// A2: the attribution report's closeness measure and prompt-trace split.
// Invented fixtures only (an invented character under os.tmpdir(), a stub
// embedder); no server, no model, no network.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as A from "../server/lib/attribution.js";
import { bestGenuineCosines, closenessAggregate, promptTraceSplit } from "../scripts/lib/closeness.mjs";
import { traceSources } from "../scripts/witness-replay.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT = path.join(REPO, "scripts", "attribution-report.mjs");
let root;

const writeJson = (file, value) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2));
};

before(() => {
  root = mkdtempSync(path.join(tmpdir(), "thespis-close-"));
  const dir = path.join(root, "characters", "wick");
  writeJson(path.join(dir, "manifest.json"), { id: "wick", displayName: "wick", shortName: "wick" });
  writeJson(path.join(dir, "anchor.json"), { identity: "An invented lamplighter whose written profile speaks of lamps and oil at length." });
  writeJson(path.join(dir, "journal", "entries", "e1.json"), { id: "e1", question: "Notebook (own words)", transcript: "The lamp is lit at dusk by the keeper of the harbour wall. The oil is carried in a copper can that never leaks." });
});
after(() => {
  A.setAttributionRoot(null);
  A.setAttributionEmbedder(undefined);
  rmSync(root, { recursive: true, force: true });
});

test("bestGenuineCosines: best over genuine units only, profile units ignored", () => {
  // Two groups: genuine (units 0,1) and spec (unit 2). dims 2.
  const state = { status: "ready", dims: 2, n: 3, matrix: new Float32Array([1, 0, 0.6, 0.8, 0, 1]), unitGroup: new Int32Array([0, 0, 1]), groupSpec: [false, true] };
  const [a, b, c, d] = bestGenuineCosines(state, [[0, 2], [3, 0], [1, 2, 3], null]);
  assert.ok(Math.abs(a - 0.8) < 1e-6, "the spec unit (cosine 1) is not counted");
  assert.ok(Math.abs(b - 1) < 1e-6, "vectors are normalised");
  assert.equal(c, null, "wrong dimension");
  assert.equal(d, null);
  assert.deepEqual(bestGenuineCosines({ ...state, groupSpec: [true, true] }, [[1, 0]]), [null], "no genuine unit");
  assert.deepEqual(bestGenuineCosines(null, [[1, 0]]), [null]);
});

test("closenessAggregate: mean, median and threshold shares; nulls unscored", () => {
  assert.deepEqual(closenessAggregate([0.5, 0.7, 0.75, 0.9, null]), { sentences: 4, unscored: 1, mean: 0.713, median: 0.725, shareAtOrAbove070: 0.75, shareAtOrAbove075: 0.5 });
  assert.deepEqual(closenessAggregate([]), { sentences: 0, unscored: 0, mean: null, median: null, shareAtOrAbove070: null, shareAtOrAbove075: null });
});

test("bestGenuineCosines reads the engine's own index state", async () => {
  A.setAttributionRoot(root);
  const DIMS = 8;
  // Lamp words → axis 0, oil words → axis 1, everything else → axis 7.
  const vec = (t) => {
    const v = new Array(DIMS).fill(0);
    if (/lamp|lit/i.test(t)) v[0] = 1;
    if (/oil|copper/i.test(t)) v[1] = 1;
    if (!v[0] && !v[1]) v[7] = 1;
    return v;
  };
  const stub = { id: "ollama:stub-embed", embed: async (texts) => texts.map(vec) };
  A.setAttributionEmbedder(stub);
  const corpus = A.loadCorpus("wick");
  // The engine waits for a disk load but never for an embedding run, so a
  // first build answers "building" as soon as embedding starts. Poll for it.
  let state = await A.semanticIndex(corpus, stub, { waitMs: 5000 });
  for (let i = 0; i < 400 && state.status === "building"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    state = await A.semanticIndex(corpus, stub, { waitMs: 5000 });
  }
  assert.equal(state.status, "ready");
  assert.ok(state.groupSpec.some(Boolean), "the profile is in the index");
  const [lamp, other] = bestGenuineCosines(state, [vec("a lamp"), vec("the weather")]);
  assert.ok(lamp > 0.6);
  assert.ok(other < 0.01, "a sentence near nothing genuine scores low even though the profile is indexed");
});

test("traceSources: one class per traced sentence, passage first", () => {
  const attribution = {
    spans: [
      { tier: "own", sentence: { start: 0, end: 10 }, sources: [{ kind: "journal", key: "journal:a", inPrompt: true }, { kind: "quote", key: "quote:1", inPrompt: true }] },
      { tier: "near", sentence: { start: 11, end: 20 }, sources: [{ kind: "quote", key: "quote:2", inPrompt: true }] },
      { tier: "near", sentence: { start: 21, end: 30 }, sources: [{ kind: "evidence", key: "evidence:0", inPrompt: true }] },
      { tier: "own", sentence: { start: 31, end: 40 }, sources: [{ kind: "journal", key: "journal:b", inPrompt: true }] },
      { tier: "own", sentence: { start: 41, end: 50 }, sources: [{ kind: "journal", key: "journal:c" }] },
      { tier: "profile", sentence: { start: 51, end: 60 }, sources: [{ kind: "spec", key: "spec:x", inPrompt: true }] },
    ],
  };
  assert.deepEqual(traceSources(attribution, new Set(["journal:a"])), { marked: 5, passage: 1, quote: 1, evidence: 1, quoteOrEvidenceText: 1 });
  assert.equal(traceSources({}, []), null);
});

test("promptTraceSplit: sums rows, null when the run recorded none", () => {
  assert.equal(promptTraceSplit([]), null);
  assert.equal(promptTraceSplit([null, null]), null);
  assert.deepEqual(promptTraceSplit([{ marked: 4, passage: 2, quote: 1, evidence: 0, quoteOrEvidenceText: 0 }, { marked: 2, passage: 0, quote: 0, evidence: 1, quoteOrEvidenceText: 1 }]), {
    replies: 2, marked: 6, passage: 2, quote: 1, evidence: 1, quoteOrEvidenceText: 1, inPrompt: 5, passageShareOfMarked: 0.333, quoteShareOfMarked: 0.167,
  });
});

function replayFixture(name, groupExtra) {
  const dir = path.join(root, "replays", name);
  const session = "abcdef12-0000-0000-0000-00000000000" + (name === "with" ? "1" : "2");
  writeJson(path.join(dir, "summary.json"), { twin: "wick", specVersion: "v0", voiceModel: "stub", groups: [{ group: 1, session, promptTrace: [{ marked: 1, inPrompt: 1, passages: 2, quotes: 3 }], ...groupExtra }] });
  writeJson(path.join(root, "data", "sessions", `${session}.json`), { id: session, characterId: "wick", messages: [{ role: "user", text: "Q?" }, { role: "assistant", speaker: "wick", text: "The lamp is lit at dusk by the keeper of the harbour wall. Nothing else." }] });
  return dir;
}

test("report: existing fields unchanged; closeness null without an embedder; split only when recorded", () => {
  const run = (dir, out) => spawnSync(process.execPath, [REPORT, "--twin", "wick", "--replay", dir, "--out", out, "--embedder", "none"], { cwd: root, encoding: "utf8" });
  const withOut = path.join(root, "with.json");
  const r1 = run(replayFixture("with", { promptTraceSources: [{ marked: 1, passage: 1, quote: 0, evidence: 0, quoteOrEvidenceText: 0 }] }), withOut);
  assert.equal(r1.status, 0, r1.stderr);
  const a1 = JSON.parse(readFileSync(withOut, "utf8")).aggregate;
  assert.equal(a1.closeness, null);
  assert.match(r1.stdout, /closeness not measured/);
  assert.deepEqual(a1.promptTrace.split, { replies: 1, marked: 1, passage: 1, quote: 0, evidence: 0, quoteOrEvidenceText: 0, inPrompt: 1, passageShareOfMarked: 1, quoteShareOfMarked: 0 });
  assert.deepEqual({ replies: a1.promptTrace.replies, marked: a1.promptTrace.marked, inPrompt: a1.promptTrace.inPrompt, share: a1.promptTrace.share, meanPassages: a1.promptTrace.meanPassages }, { replies: 1, marked: 1, inPrompt: 1, share: 1, meanPassages: 2 });
  assert.equal(a1.replies, 1);
  assert.equal(a1.sentences, 2);
  const raw = readFileSync(withOut, "utf8");
  assert.ok(!raw.includes("harbour wall"), "no text in the report");

  const withoutOut = path.join(root, "without.json");
  const r2 = run(replayFixture("without", {}), withoutOut);
  assert.equal(r2.status, 0, r2.stderr);
  const a2 = JSON.parse(readFileSync(withoutOut, "utf8")).aggregate;
  assert.equal("split" in a2.promptTrace, false, "no split when the run did not record one");
});
