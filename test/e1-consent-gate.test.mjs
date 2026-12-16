// E1: consent.corpus / cloudVoiceCleared preservation, and the role-aware
// seat gate. Fake provider objects only; no model is ever called.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertSeatAllowed,
  corpusLocalOnly,
  corpusSeatRequiresLocal,
  isLivingTwin,
  normalizeConsent,
  seatRequiresLocal,
  twinRequiresLocal,
} from "../server/lib/twin/consent.js";

const LOCAL = { kind: "ollama", baseUrl: "http://localhost:11434/v1", model: "local-model" };
const LOCAL_LMSTUDIO = { kind: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", model: "x" };
const CLOUD_ANTHROPIC = { kind: "anthropic", model: "cloud-model" };
const CLOUD_OPENAI = { kind: "openai", baseUrl: "https://api.openai.com/v1", model: "cloud-model" };
const CLOUD_CUSTOM = { kind: "custom", baseUrl: "https://example.invalid/v1", model: "cloud-model" };
const CLOUDS = [CLOUD_ANTHROPIC, CLOUD_OPENAI, CLOUD_CUSTOM];
const UTILITY_ROLES = ["utility", "scan", "mint", "absorb", "evaluate", "probe-draft", "world", "interview", "embed"];

const CORPUS = { license: "in-copyright", basis: "invented basis for the test", localOnly: true, authorizedBy: "owner", decided: "2026-12-14" };
const corpusTwin = (extra = {}) => ({ formatVersion: 1, subject: "Invented Subject", authorizedBy: "Invented Subject", relation: "historical", noGo: [], cloudOptIn: false, createdAt: "2026-12-14T00:00:00.000Z", updatedAt: "2026-12-14T00:00:00.000Z", corpus: { ...CORPUS }, ...extra });
// The shape of an existing public-domain historical twin (Wilde's record).
const plainHistorical = { formatVersion: 1, subject: "Invented Poet", authorizedBy: "Invented Poet", relation: "historical", noGo: [], cloudOptIn: false, createdAt: "2026-09-15T00:00:00.000Z", updatedAt: "2026-09-15T00:00:00.000Z" };
const living = { formatVersion: 1, subject: "Invented Person", authorizedBy: "Invented Person", relation: "self", noGo: [], cloudOptIn: false, createdAt: "2026-08-21T00:00:00.000Z", updatedAt: "2026-08-21T00:00:00.000Z" };
const livingOptedIn = { ...living, cloudOptIn: true };

// ---------------------------------------------------------------- normalizeConsent

test("existing twins keep their exact key set (no new keys when the fields are absent)", () => {
  for (const existing of [plainHistorical, living, livingOptedIn]) {
    const out = normalizeConsent({ subject: existing.subject, relation: existing.relation, cloudOptIn: existing.cloudOptIn, noGo: [] }, existing);
    assert.deepEqual(Object.keys(out), ["formatVersion", "subject", "authorizedBy", "relation", "noGo", "cloudOptIn", "createdAt", "updatedAt"]);
    assert.equal(out.createdAt, existing.createdAt);
  }
  const created = normalizeConsent({ subject: "Someone New", relation: "witness" });
  assert.deepEqual(Object.keys(created), ["formatVersion", "subject", "authorizedBy", "relation", "noGo", "cloudOptIn", "createdAt", "updatedAt"]);
});

test("corpus may be supplied at creation, lightly validated", () => {
  const out = normalizeConsent({ subject: "Invented Subject", relation: "historical", corpus: { license: "  in-copyright  ", basis: "b".repeat(500), localOnly: "yes", authorizedBy: "owner", decided: "2026-12-14", extra: "dropped" } });
  assert.deepEqual(Object.keys(out.corpus), ["license", "basis", "localOnly", "authorizedBy", "decided"]);
  assert.equal(out.corpus.license, "in-copyright");
  assert.equal(out.corpus.basis.length, 300);
  assert.equal(out.corpus.localOnly, false, "localOnly must be a real boolean true");
  const exact = normalizeConsent({ subject: "Invented Subject", relation: "historical", corpus: CORPUS });
  assert.deepEqual(exact.corpus, CORPUS);
  assert.equal(normalizeConsent({ subject: "X Y", corpus: "not an object" }).corpus, undefined);
  assert.equal(normalizeConsent({ subject: "X Y", corpus: {} }).corpus, undefined);
});

test("corpus is carried from existing and an update body cannot change or drop it", () => {
  const existing = corpusTwin();
  const dropped = normalizeConsent({ subject: "Invented Subject", relation: "historical" }, existing);
  assert.deepEqual(dropped.corpus, CORPUS);
  const changed = normalizeConsent({ subject: "Invented Subject", relation: "historical", corpus: { license: "public-domain", localOnly: false } }, existing);
  assert.deepEqual(changed.corpus, CORPUS);
});

test("cloudVoiceCleared is carried from existing only, never set from a request body", () => {
  const fromBody = normalizeConsent({ subject: "Invented Subject", relation: "historical", corpus: CORPUS, cloudVoiceCleared: true });
  assert.equal("cloudVoiceCleared" in fromBody, false);
  const onUpdate = normalizeConsent({ subject: "Invented Subject", relation: "historical", cloudVoiceCleared: true }, corpusTwin());
  assert.equal("cloudVoiceCleared" in onUpdate, false);
  const carried = normalizeConsent({ subject: "Invented Subject", relation: "historical", cloudVoiceCleared: false }, corpusTwin({ cloudVoiceCleared: true }));
  assert.equal(carried.cloudVoiceCleared, true);
  const notTrue = normalizeConsent({ subject: "Invented Subject", relation: "historical" }, corpusTwin({ cloudVoiceCleared: "true" }));
  assert.equal("cloudVoiceCleared" in notTrue, false);
});

// ---------------------------------------------------------------- the gate

test("corpus twin: a cloud provider is refused for voice and for every utility seat", () => {
  const consent = corpusTwin();
  assert.equal(corpusLocalOnly(consent), true);
  for (const cloud of CLOUDS) {
    assert.throws(() => assertSeatAllowed(consent, "voice", cloud), (e) => e.statusCode === 403 && e.reason === "corpus-local-only");
    for (const role of UTILITY_ROLES) {
      assert.throws(() => assertSeatAllowed(consent, role, cloud), (e) => e.statusCode === 403 && e.reason === "corpus-local-only");
    }
  }
});

test("corpus twin: a local provider is accepted for every seat", () => {
  const consent = corpusTwin();
  for (const local of [LOCAL, LOCAL_LMSTUDIO]) {
    assert.equal(assertSeatAllowed(consent, "voice", local), local);
    for (const role of UTILITY_ROLES) assert.equal(assertSeatAllowed(consent, role, local), local);
  }
});

test("corpus twin with cloudVoiceCleared: cloud voice accepted, cloud utility still refused", () => {
  const consent = corpusTwin({ cloudVoiceCleared: true });
  assert.equal(corpusSeatRequiresLocal(consent, "voice"), false);
  for (const cloud of CLOUDS) {
    assert.equal(assertSeatAllowed(consent, "voice", cloud), cloud);
    for (const role of UTILITY_ROLES) assert.throws(() => assertSeatAllowed(consent, role, cloud), (e) => e.reason === "corpus-local-only");
  }
});

test("cloudOptIn does not open a corpus twin (only cloudVoiceCleared, and only the voice)", () => {
  const consent = corpusTwin({ cloudOptIn: true });
  assert.throws(() => assertSeatAllowed(consent, "voice", CLOUD_ANTHROPIC), (e) => e.reason === "corpus-local-only");
});

test("a cast: one corpus twin present gates the whole round", () => {
  assert.throws(() => assertSeatAllowed([plainHistorical, corpusTwin()], "utility", CLOUD_OPENAI), (e) => e.reason === "corpus-local-only");
  assert.equal(assertSeatAllowed([plainHistorical, null], "utility", CLOUD_OPENAI), CLOUD_OPENAI);
  assert.equal(assertSeatAllowed([], "voice", CLOUD_OPENAI), CLOUD_OPENAI);
  assert.equal(assertSeatAllowed(null, "voice", CLOUD_OPENAI), CLOUD_OPENAI);
});

test("living and plain historical twins behave exactly as before", () => {
  // The pre-E1 rule, restated: living twins local unless cloudOptIn; historical never gated.
  const before = (consent) => Boolean(consent && consent.relation !== "historical") && !consent.cloudOptIn;
  for (const consent of [living, livingOptedIn, plainHistorical, { ...plainHistorical, cloudOptIn: true }, null]) {
    assert.equal(twinRequiresLocal(consent), before(consent));
    assert.equal(isLivingTwin(consent), Boolean(consent && consent.relation !== "historical"));
    for (const role of ["voice", ...UTILITY_ROLES]) {
      assert.equal(corpusSeatRequiresLocal(consent, role), false);
      assert.equal(seatRequiresLocal(consent, role), before(consent));
      // The new assertion never fires for them; their gate stays where it was.
      for (const provider of [LOCAL, ...CLOUDS]) assert.equal(assertSeatAllowed(consent, role, provider), provider);
    }
  }
});

test("the real McLuhan record's shape gates as specified", () => {
  // Same shape as characters/mcluhan-1969/consent.json (no corpus text involved).
  const record = normalizeConsent({ subject: "Marshall McLuhan", relation: "historical", cloudOptIn: false, corpus: CORPUS });
  assert.equal(record.relation, "historical");
  assert.equal(isLivingTwin(record), false);
  assert.equal(twinRequiresLocal(record), false, "the living-twin rule stays false; the corpus rule does the gating");
  assert.equal(seatRequiresLocal(record, "voice"), true);
  assert.equal(seatRequiresLocal(record, "utility"), true);
});

// ---------------------------------------------------------------- trace privacy
test("an in-copyright twin runs as a private trace; a public-domain historical twin does not", async () => {
  const { tracePrivate } = await import("../server/lib/twin/consent.js");
  assert.equal(tracePrivate(corpusTwin()), true);
  assert.equal(tracePrivate(corpusTwin({ cloudVoiceCleared: true })), true, "clearing a cloud voice does not make its calls trainable");
  assert.equal(tracePrivate(living), true);
  assert.equal(tracePrivate(livingOptedIn), true);
  assert.equal(tracePrivate(plainHistorical), false);
  assert.equal(tracePrivate(null), false);
});
