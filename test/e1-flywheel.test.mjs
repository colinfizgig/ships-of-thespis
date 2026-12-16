// E1: the flywheel's in-copyright exclusion, as pure functions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyTwins, corpusExcluded, dropInCopyright, exclusionReason } from "../scripts/lib/flywheel-exclusions.mjs";

const corpus = (license, localOnly = true) => ({ relation: "historical", corpus: { license, localOnly } });

test("license present and not public-domain is excluded; public-domain and absent are not", () => {
  assert.equal(corpusExcluded(corpus("in-copyright")), true);
  assert.equal(corpusExcluded(corpus("unknown", false)), true);
  assert.equal(corpusExcluded(corpus("public-domain", false)), false);
  assert.equal(corpusExcluded({ relation: "historical" }), false);
  assert.equal(corpusExcluded(null), false);
  // localOnly alone also excludes (belt and braces when the license is blank).
  assert.equal(corpusExcluded(corpus("", true)), true);
});

test("living and in-copyright are distinct reasons", () => {
  assert.equal(exclusionReason({ relation: "self" }), "living");
  assert.equal(exclusionReason({ relation: "witness", corpus: { license: "in-copyright" } }), "living");
  assert.equal(exclusionReason(corpus("in-copyright")), "in-copyright");
  assert.equal(exclusionReason({ relation: "historical" }), null);
  const { living, inCopyright } = classifyTwins([
    ["alive", { relation: "self" }],
    ["poet", { relation: "historical" }],
    ["mcluhan-1969", corpus("in-copyright")],
  ]);
  assert.deepEqual([...living], ["alive"]);
  assert.deepEqual([...inCopyright], ["mcluhan-1969"]);
});

test("rounds with an in-copyright speaker go, with their calls and sessions", () => {
  const rounds = [
    { roundId: "r1", sessionId: "s1", speakers: [{ speaker: "poet" }] },
    { roundId: "r2", sessionId: "s2", speakers: [{ speaker: "poet" }, { speaker: "mcluhan-1969" }] },
    { roundId: "r3", sessionId: "s3", speakers: [{ speaker: "mcluhan-1969" }] },
  ];
  const calls = [
    { roundId: "r1", sessionId: "s1", tag: "director" },
    { roundId: "r2", sessionId: "s2", tag: "director" },
    { roundId: null, sessionId: "s3", tag: "memories" },
    { roundId: null, sessionId: null, tag: "wizard-step" },
  ];
  const out = dropInCopyright(rounds, calls, new Set(["mcluhan-1969"]));
  assert.deepEqual(out.rounds.map((r) => r.roundId), ["r1"]);
  assert.deepEqual(out.calls.map((c) => c.tag), ["director", "wizard-step"]);
  assert.equal(out.excludedRounds, 2);
  assert.equal(out.excludedCalls, 2);
  assert.deepEqual(out.byTwin, { "mcluhan-1969": 2 });
});
