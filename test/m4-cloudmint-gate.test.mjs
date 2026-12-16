// M4: the owner's corpus.cloudMint flag opens the scan and mint seats, and
// only those, to the one model it names. Fake providers only; no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertSeatAllowed,
  cloudMintFlag,
  cloudMintProvider,
  corpusSeatRequiresLocal,
  normalizeCloudMint,
  normalizeConsent,
  seatRequiresLocal,
} from "../server/lib/twin/consent.js";

const CLOUD_MINT = { provider: "anthropic", model: "claude-opus-5-5", authorizedBy: "owner", decided: "2026-12-15" };
const CORPUS = { license: "in-copyright", basis: "an invented basis", localOnly: true, authorizedBy: "owner", decided: "2026-12-14" };
const corpusTwin = (corpusExtra = {}, extra = {}) => ({
  formatVersion: 1, subject: "Invented Subject", authorizedBy: "Invented Subject", relation: "historical", noGo: [], cloudOptIn: false,
  createdAt: "2026-12-14T00:00:00.000Z", updatedAt: "2026-12-14T00:00:00.000Z", corpus: { ...CORPUS, ...corpusExtra }, ...extra,
});
const flagged = () => corpusTwin({ cloudMint: { ...CLOUD_MINT } });
const ANTHROPIC = { kind: "anthropic", model: "claude-opus-5-5" };
const LOCAL = { kind: "ollama", baseUrl: "http://localhost:11434/v1", model: "local" };
const STAYS_LOCAL = ["voice", "utility", "world", "absorb", "evaluate", "interview", "embed", "spec", "probe-draft", "director", "review"];
const KEY_ENV = { ANTHROPIC_API_KEY: "test-key-not-real" };

test("cloudMint opens scan and mint, and nothing else", () => {
  const consent = flagged();
  for (const role of ["scan", "mint"]) {
    assert.equal(corpusSeatRequiresLocal(consent, role), false, role);
    assert.equal(seatRequiresLocal(consent, role), false, role);
    assert.equal(assertSeatAllowed(consent, role, ANTHROPIC), ANTHROPIC);
  }
  for (const role of STAYS_LOCAL) {
    assert.equal(corpusSeatRequiresLocal(consent, role), true, role);
    assert.throws(() => assertSeatAllowed(consent, role, ANTHROPIC), (e) => e.statusCode === 403 && e.reason === "corpus-local-only", role);
    assert.equal(assertSeatAllowed(consent, role, LOCAL), LOCAL);
  }
});

test("a corpus twin without the flag is unchanged: scan and mint stay local", () => {
  for (const role of ["scan", "mint", ...STAYS_LOCAL]) assert.equal(corpusSeatRequiresLocal(corpusTwin(), role), true, role);
  assert.equal(cloudMintProvider(corpusTwin(), { twinId: "m4-twin", env: KEY_ENV }), null);
});

test("cloudMint does not loosen cloudVoiceCleared's rule in either direction", () => {
  const both = corpusTwin({ cloudMint: { ...CLOUD_MINT } }, { cloudVoiceCleared: true });
  assert.equal(corpusSeatRequiresLocal(both, "voice"), false);
  assert.equal(corpusSeatRequiresLocal(both, "utility"), true);
  assert.equal(corpusSeatRequiresLocal(flagged(), "voice"), true);
});

test("malformed flags open nothing", () => {
  const bad = [
    null, "yes", true, [], {},
    { ...CLOUD_MINT, provider: "openai" },
    { ...CLOUD_MINT, model: "gpt-5" },
    { ...CLOUD_MINT, model: "" },
    { ...CLOUD_MINT, authorizedBy: "Invented Subject" },
    { ...CLOUD_MINT, decided: "" },
    { ...CLOUD_MINT, decided: "yesterday" },
    { provider: "anthropic", model: "claude-opus-5-5" },
  ];
  for (const flag of bad) {
    const consent = corpusTwin({ cloudMint: flag });
    assert.equal(normalizeCloudMint(flag), null, JSON.stringify(flag));
    assert.equal(cloudMintFlag(consent), null);
    assert.equal(corpusSeatRequiresLocal(consent, "scan"), true);
    assert.equal(corpusSeatRequiresLocal(consent, "mint"), true);
    assert.equal(cloudMintProvider(consent, { twinId: "m4-twin", env: KEY_ENV }), null);
  }
  // On the top level (not inside corpus) it is not a flag either.
  const misplaced = corpusTwin({}, { cloudMint: { ...CLOUD_MINT } });
  assert.equal(corpusSeatRequiresLocal(misplaced, "mint"), true);
});

test("a request body cannot set or alter the flag", () => {
  const atCreation = normalizeConsent({ subject: "Invented Subject", relation: "historical", corpus: { ...CORPUS, cloudMint: CLOUD_MINT } });
  assert.equal("cloudMint" in atCreation.corpus, false);
  assert.deepEqual(Object.keys(atCreation.corpus), ["license", "basis", "localOnly", "authorizedBy", "decided"]);
  assert.equal("cloudMint" in normalizeConsent({ subject: "Invented Subject", cloudMint: CLOUD_MINT }), false);

  // Update without a flag on file: the body cannot add one.
  const added = normalizeConsent({ subject: "Invented Subject", relation: "historical", corpus: { ...CORPUS, cloudMint: CLOUD_MINT } }, corpusTwin());
  assert.equal("cloudMint" in added.corpus, false);

  // Update with a flag on file: carried as-is; the body cannot change or drop it.
  const carried = normalizeConsent({ subject: "Invented Subject", relation: "historical" }, flagged());
  assert.deepEqual(carried.corpus.cloudMint, CLOUD_MINT);
  const altered = normalizeConsent({ subject: "Invented Subject", relation: "historical", corpus: { ...CORPUS, cloudMint: { ...CLOUD_MINT, model: "claude-other-model" } } }, flagged());
  assert.deepEqual(altered.corpus.cloudMint, CLOUD_MINT);
  const dropped = normalizeConsent({ subject: "Invented Subject", relation: "historical", corpus: { ...CORPUS } }, flagged());
  assert.deepEqual(dropped.corpus.cloudMint, CLOUD_MINT);
});

test("cloudMintProvider builds the anthropic provider, keyed from the environment only", () => {
  const provider = cloudMintProvider(flagged(), { twinId: "m4-twin", env: KEY_ENV });
  assert.equal(provider.kind, "anthropic");
  assert.equal(provider.model, "claude-opus-5-5");
  assert.equal(provider.apiKey, "test-key-not-real");
  assert.equal(provider.supportsJsonMode, false);
  assert.deepEqual(provider.cloudMint, { twinId: "m4-twin", effort: "high", authorizedBy: "owner", decided: "2026-12-15" });
});

test("flag set but no key in the environment: a clear 4xx, nothing built", () => {
  for (const env of [{}, { ANTHROPIC_API_KEY: "" }, { ANTHROPIC_API_KEY: "   " }]) {
    assert.throws(
      () => cloudMintProvider(flagged(), { twinId: "m4-twin", env }),
      (e) => e.statusCode >= 400 && e.statusCode < 500 && e.reason === "cloud-mint-no-key" && /ANTHROPIC_API_KEY/.test(e.message),
    );
  }
});

test("a living twin never gets a cloud-mint provider from the flag", () => {
  const living = corpusTwin({ cloudMint: { ...CLOUD_MINT } }, { relation: "self" });
  assert.equal(cloudMintProvider(living, { twinId: "m4-twin", env: KEY_ENV }), null);
});
