// C2: the corpus-protection helper (flywheel privacy and journal filing stay
// shut when an in-copyright corpus opens cloud seats), twin-smoke error
// events, and the seat metadata measurement runs record. Pure functions; no
// server, no model, no network. Consent shapes are invented fixtures.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { corpusProtected, corpusSeatRequiresLocal, tracePrivate, assertSeatAllowed, twinRequiresLocal } from "../server/lib/twin/consent.js";
import { corpusExcluded } from "../scripts/lib/flywheel-exclusions.mjs";
import { parseChatStream, result, smokeTotals } from "../scripts/twin-smoke.mjs";
import { seatFields, describeSeatLine, warmTargets } from "../scripts/lib/run-seats.mjs";
import { diffSummaries } from "../scripts/witness-replay-diff.mjs";

const CLOUD = { kind: "anthropic", model: "claude-sonnet-5-5" };
const LOCAL = { kind: "ollama", model: "gemma4:26b", baseUrl: "http://localhost:11434/v1" };

const SHAPES = {
  localOnlyInCopyright: { subject: "Fixture A", relation: "historical", corpus: { license: "in-copyright", localOnly: true } },
  cloudOpenedInCopyright: { subject: "Fixture B", relation: "historical", corpus: { license: "in-copyright", localOnly: false } },
  localOnlyNoLicense: { subject: "Fixture C", relation: "historical", corpus: { localOnly: true } },
  publicDomainHistorical: { subject: "Fixture D", relation: "historical", corpus: { license: "public-domain", localOnly: false } },
  plainHistorical: { subject: "Fixture E", relation: "historical" },
  living: { subject: "Fixture F", relation: "self", cloudOptIn: false },
  livingOptedIn: { subject: "Fixture G", relation: "self", cloudOptIn: true },
};

test("corpusProtected: localOnly OR a non-public-domain license; the same notion as the flywheel exclusion", () => {
  assert.equal(corpusProtected(SHAPES.localOnlyInCopyright), true);
  assert.equal(corpusProtected(SHAPES.cloudOpenedInCopyright), true, "opening cloud seats does not unprotect the corpus");
  assert.equal(corpusProtected(SHAPES.localOnlyNoLicense), true);
  assert.equal(corpusProtected(SHAPES.publicDomainHistorical), false);
  assert.equal(corpusProtected(SHAPES.plainHistorical), false);
  assert.equal(corpusProtected(SHAPES.living), false, "a living twin's protection is the living-twin rule, not this one");
  assert.equal(corpusProtected({ relation: "historical", corpus: { license: "  public-domain " } }), false);
  assert.equal(corpusProtected(null), false);
  assert.equal(corpusProtected({ corpus: "nonsense" }), false);
  for (const [name, consent] of Object.entries(SHAPES)) assert.equal(corpusProtected(consent), corpusExcluded(consent), name);
});

test("tracePrivate keys on protection: a cloud-opened in-copyright corpus stays out of the flywheel", () => {
  assert.equal(tracePrivate(SHAPES.cloudOpenedInCopyright), true);
  assert.equal(tracePrivate(SHAPES.localOnlyInCopyright), true);
  assert.equal(tracePrivate(SHAPES.living), true);
  assert.equal(tracePrivate(SHAPES.livingOptedIn), true);
  assert.equal(tracePrivate(SHAPES.publicDomainHistorical), false, "public-domain historical twins stay trainable");
  assert.equal(tracePrivate(SHAPES.plainHistorical), false);
});

test("cloud seats stay open for a localOnly:false corpus (corpusSeatRequiresLocal is NOT keyed on protection)", () => {
  for (const role of ["voice", "utility", "embed", "scan", "mint", "evaluate"]) {
    assert.equal(corpusSeatRequiresLocal(SHAPES.cloudOpenedInCopyright, role), false, role);
    assert.equal(assertSeatAllowed(SHAPES.cloudOpenedInCopyright, role, CLOUD), CLOUD, role);
  }
  // localOnly:true still closes them, exactly as before.
  assert.equal(corpusSeatRequiresLocal(SHAPES.localOnlyInCopyright, "voice"), true);
  assert.throws(() => assertSeatAllowed(SHAPES.localOnlyInCopyright, "utility", CLOUD), (e) => e.reason === "corpus-local-only");
  assert.equal(assertSeatAllowed(SHAPES.localOnlyInCopyright, "utility", LOCAL), LOCAL);
  // Historical and living twins as before.
  assert.equal(corpusSeatRequiresLocal(SHAPES.publicDomainHistorical, "voice"), false);
  assert.equal(twinRequiresLocal(SHAPES.living), true);
  assert.equal(twinRequiresLocal(SHAPES.livingOptedIn), false);
  assert.equal(twinRequiresLocal(SHAPES.publicDomainHistorical), false);
});

test("the witness critic's journal filing is keyed on corpusProtected", () => {
  const source = readFileSync(new URL("../scripts/witness-critic.mjs", import.meta.url), "utf8");
  assert.match(source, /neverFile = corpusProtected\(consent\);/);
  assert.match(source, /if \(!dryRun && !neverFile\)/);
  assert.doesNotMatch(source, /corpusLocalOnly/);
});

// ---- twin-smoke error events ---------------------------------------------------

const sse = (...events) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");

test("an error event with no reply becomes the probe's error, with the route's message", () => {
  const body = sse(
    { type: "speaker_start", speaker: "twin-a" },
    { type: "error", speaker: "twin-a", error: "Fixture: claude-sonnet-5-5 declined to answer (stop_reason \"refusal\")", reason: "anthropic-refusal" },
    { type: "done", messages: [], provider: { kind: "anthropic", model: "claude-sonnet-5-5" } },
  );
  const parsed = parseChatStream(body, "twin-a");
  assert.equal(parsed.reply, "");
  assert.equal(parsed.recalled, null);
  assert.match(parsed.error, /refusal/);
  assert.equal(parsed.voice, "anthropic/claude-sonnet-5-5");
  const row = result({ id: "p1" }, 1, 3, null, parsed);
  assert.match(row.error, /refusal/);
  assert.equal(row.recalled, null);
  assert.equal(row.voice, "anthropic/claude-sonnet-5-5");
});

test("a top-level error event (no speaker) is the probe's error too; a recovered take keeps its reply", () => {
  assert.equal(parseChatStream(sse({ type: "error", error: "The figure could not answer just now" }), "twin-a").error, "The figure could not answer just now");
  const recovered = parseChatStream(sse({ type: "error", speaker: "twin-a", error: "take one failed" }, { type: "speaker_done", speaker: "twin-a", text: "A reply." }), "twin-a");
  assert.equal(recovered.reply, "A reply.");
  assert.equal(recovered.error, undefined);
  assert.deepEqual(recovered.turnErrors, ["take one failed"]);
  assert.equal(parseChatStream(sse({ type: "error", speaker: "other", error: "not ours" }), "twin-a").error, undefined);
});

test("smoke totals count failed and empty probes separately (the run exits non-zero on either)", () => {
  const rows = [
    { probe: "a", reply: "Fine.", error: null },
    { probe: "b", reply: "", error: "refused" },
    { probe: "c", reply: "  ", error: null },
  ];
  assert.deepEqual(smokeTotals(rows), { results: 3, replies: 1, errors: 1, empty: 1 });
  assert.deepEqual(smokeTotals([]), { results: 0, replies: 0, errors: 0, empty: 0 });
  const source = readFileSync(new URL("../scripts/twin-smoke.mjs", import.meta.url), "utf8");
  assert.match(source, /if \(totals\.errors \|\| totals\.empty\) process\.exitCode = 1;/);
});

// ---- run metadata ----------------------------------------------------------------

test("seat fields: voiceModel stays a plain model id; voice/utility record kind, model, effort and max_tokens", () => {
  const fields = seatFields({
    voice: { kind: "anthropic", model: "claude-opus-5-5", contextTokens: 200000, effort: "low", maxTokens: 12000 },
    utility: { kind: "ollama", model: "gemma4:26b", contextTokens: 32768 },
    utilityFollowsVoice: false,
  });
  assert.equal(fields.voiceModel, "claude-opus-5-5");
  assert.equal(fields.voice.effort, "low");
  assert.equal(fields.voice.maxTokens, 12000);
  assert.equal(fields.utility.model, "gemma4:26b");
  assert.equal(fields.utilityFollowsVoice, false);
  assert.ok(!("seatsError" in fields));
  assert.deepEqual(warmTargets(fields), ["gemma4:26b"], "only the local seat is warmed");
  assert.match(describeSeatLine(fields), /voice anthropic\/claude-opus-5-5 \(effort low, max_tokens 12000\) · utility ollama\/gemma4:26b/);
  const local = seatFields({ voice: { kind: "ollama", model: "gemma4:26b", contextTokens: 32768 }, utility: { kind: "ollama", model: "gemma4:26b", contextTokens: 32768 }, utilityFollowsVoice: true });
  assert.deepEqual(warmTargets(local), ["gemma4:26b"]);
  assert.match(describeSeatLine(local), /follows voice/);
  const failed = seatFields({ voice: null, utility: null, utilityFollowsVoice: null, error: "The ollama server is not reachable." });
  assert.equal(failed.voiceModel, null);
  assert.match(failed.seatsError, /not reachable/);
  assert.deepEqual(warmTargets(failed), []);
});

test("the replay diff reads old and new summaries alike and flags a voice change", () => {
  const targets = { t1: { group: 1, status: "judged", verdict: "very-him" } };
  const old = { targetsSha256: "abc", voiceModel: "gemma4:26b", embedder: "none", judge: "j", targets };
  const fresh = { targetsSha256: "abc", ...seatFields({ voice: { kind: "anthropic", model: "claude-sonnet-5-5", contextTokens: 200000, effort: "low", maxTokens: 12000 }, utility: { kind: "ollama", model: "gemma4:26b", contextTokens: 32768 }, utilityFollowsVoice: false }), embedder: "none", judge: "j", targets };
  const { totals } = diffSummaries(old, fresh);
  assert.equal(totals.unchanged, 1);
  assert.notEqual(old.voiceModel, fresh.voiceModel, "the diff's instrument warning compares voiceModel, which now differs");
});
