// T1: drafting a frozen probe set directly (scripts/witness-draft-targets.mjs).
// A stub model and an invented character only: no network, no real twin.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  draftTargets, callWithBudget, checkQuestionBoundary, readWitnessPile, readClaimsBlock, parseQuestions, VISITORS, DRAFT_PROVENANCE,
} from '../scripts/witness-draft-targets.mjs';
import { verifyTargetsFile, groupsOf, targetsSha256, FORMAT } from '../scripts/witness-freeze-targets.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPLAY_CLI = path.join(REPO, 'scripts', 'witness-replay.mjs');
const TWIN = 'test-lamplighter';
const BOUNDARY = '1890-12-31';

/** A stub drafting seat: hands out scripted replies in order and records every call. */
function stubSeat(replies) {
  const calls = [];
  let i = 0;
  const callModel = async (req) => {
    calls.push(req);
    const r = replies[Math.min(i, replies.length - 1)];
    i += 1;
    return typeof r === 'function' ? r(req, calls.length) : r;
  };
  return { callModel, calls };
}
const reply = (qs) => ({ text: JSON.stringify({ questions: qs.map((q) => ({ question: q, topic: 'invented idea' })) }), stopReason: 'end_turn' });
// Distinct invented questions per call, so nothing collides by accident.
const fresh = (n, tag) => reply(Array.from({ length: n }, (_, k) => `How do you defend the ${tag} lamp doctrine, point ${k + 1}?`));
const SUBJECT = 'Ada Lamplighter';

test('drafted set is in the replay format: the replay loader verifies it and groups it', async () => {
  const { callModel } = stubSeat([(req, n) => fresh(3, `call${n}`)]);
  const frozen = await draftTargets({ twin: TWIN, subject: SUBJECT, boundary: BOUNDARY, groups: 2, perGroup: 3, witnessText: 'invented witness pile', callModel });
  assert.equal(frozen.format, FORMAT);
  assert.equal(frozen.twin, TWIN);
  assert.equal(frozen.focus, 'ideas');
  assert.equal(frozen.provenance, DRAFT_PROVENANCE);
  assert.match(frozen.provenance, /model interrogator/);
  assert.match(frozen.provenance, /probe text, not source material/);
  assert.equal(frozen.groups, 2);
  assert.deepEqual(frozen.visitors.map((v) => v.role), VISITORS.slice(0, 2).map((v) => v.role));
  assert.equal(frozen.interrogator, 'anthropic/claude-sonnet-5');
  assert.equal(frozen.targets.length, 6);
  assert.deepEqual(frozen.targets.map((t) => t.id), ['ideas-v1/g1/q1', 'ideas-v1/g1/q2', 'ideas-v1/g1/q3', 'ideas-v1/g2/q1', 'ideas-v1/g2/q2', 'ideas-v1/g2/q3']);
  for (const t of frozen.targets) {
    assert.equal(typeof t.source, 'object');
    assert.equal(t.source.visitor, VISITORS[t.group - 1].role);
  }
  // The replay's own loader functions (scripts/witness-replay.mjs imports these).
  assert.equal(verifyTargetsFile(frozen), frozen.sha256);
  assert.equal(frozen.sha256, targetsSha256(frozen.targets));
  assert.deepEqual(groupsOf(frozen).map((g) => [g.group, g.targets.length]), [[1, 3], [2, 3]]);
});

test('the replay CLI reads and verifies the drafted file (refusing only on the twin it is asked for)', async () => {
  const { callModel } = stubSeat([(req, n) => fresh(2, `cli${n}`)]);
  const frozen = await draftTargets({ twin: TWIN, subject: SUBJECT, boundary: BOUNDARY, groups: 1, perGroup: 2, witnessText: 'x', callModel });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1-draft-'));
  const file = path.join(dir, 'targets.json');
  fs.writeFileSync(file, JSON.stringify(frozen, null, 2));
  // Asked for a different twin, the replay gets past parse + sha verification
  // and refuses on the twin check — before any network or consent lookup.
  const ok = spawnSync(process.execPath, [REPLAY_CLI, '--twin', 'some-other-twin', '--targets-file', file], { cwd: REPO, encoding: 'utf8' });
  assert.equal(ok.status, 1);
  assert.match(ok.stderr, new RegExp(`was frozen for ${TWIN}, not some-other-twin`));
  // A tampered question is refused by the same CLI on the sha.
  const bad = { ...frozen, targets: frozen.targets.map((t, i) => (i ? t : { ...t, question: `${t.question} (edited)` })) };
  fs.writeFileSync(file, JSON.stringify(bad, null, 2));
  const refused = spawnSync(process.execPath, [REPLAY_CLI, '--twin', TWIN, '--targets-file', file], { cwd: REPO, encoding: 'utf8' });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /sha256 mismatch/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a question that fails the boundary is dropped and redrafted, never kept', async () => {
  const { callModel, calls } = stubSeat([
    reply(['What do you make of the gas lamp in 1880?', 'What will the electric lamp of 1925 mean to you?', 'Why do you say the wick is the message?']),
    reply(['How would you answer a critic of your doctrine of the flame?']),
  ]);
  const frozen = await draftTargets({ twin: TWIN, subject: SUBJECT, boundary: BOUNDARY, groups: 1, perGroup: 3, witnessText: 'x', callModel });
  const qs = frozen.targets.map((t) => t.question);
  assert.equal(qs.length, 3);
  assert.ok(!qs.some((q) => q.includes('1925')), 'the post-boundary question is not kept');
  assert.equal(frozen.drafting.redrafted, 1);
  assert.deepEqual(frozen.drafting.boundaryRefusals[0].refusals, [{ code: 'year-after-boundary', token: '1925' }]);
  // The redraft call was told what this visitor already asked and that a draft was refused.
  assert.equal(calls.length, 2);
  assert.match(calls[1].user, /QUESTIONS THIS VISITOR HAS ALREADY ASKED/);
  assert.ok(calls[1].user.includes('What do you make of the gas lamp in 1880?'));
  assert.match(calls[1].user, /1 earlier draft\(s\) for this visitor were refused/);
  assert.ok(!calls[1].user.includes('1925'), 'the refused question is not repeated to the seat');
  assert.match(calls[1].user, /Write 1 more question/);
  assert.equal(frozen.targets[2].source.round, 1);
});

test('boundary check: years, decades and later media, by the guard\'s periods', () => {
  assert.equal(checkQuestionBoundary('What did you argue in 1969?', '1969-12-31').ok, true);
  assert.equal(checkQuestionBoundary('What of the 1960s?', '1969-12-31').ok, true);
  assert.deepEqual(checkQuestionBoundary('What of the 1970s?', '1969-12-31').refusals, [{ code: 'decade-after-boundary', token: '1970s' }]);
  assert.deepEqual(checkQuestionBoundary("Will the '70s be kinder?", '1969-12-31').refusals, [{ code: 'decade-after-boundary', token: "'70s" }]);
  assert.deepEqual(checkQuestionBoundary('What of the 1960s?', '1965-06-30').refusals, [{ code: 'decade-after-boundary', token: '1960s' }]);
  assert.deepEqual(checkQuestionBoundary('What about 1970?', '1969').refusals, [{ code: 'year-after-boundary', token: '1970' }]);
  assert.equal(checkQuestionBoundary('Does the Internet change things?', '1969-12-31').refusals[0].code, 'later-medium');
  assert.equal(checkQuestionBoundary('Why is television cool?', '1969-12-31').ok, true);
  assert.throws(() => checkQuestionBoundary('anything', ''), /missing/);
});

test('later groups are shown the questions already drafted', async () => {
  const { callModel, calls } = stubSeat([(req, n) => fresh(2, `group${n}`)]);
  const frozen = await draftTargets({ twin: TWIN, subject: SUBJECT, boundary: BOUNDARY, groups: 3, perGroup: 2, witnessText: 'x', callModel });
  assert.equal(calls.length, 3);
  assert.doesNotMatch(calls[0].user, /ALREADY DRAFTED FOR OTHER VISITORS/);
  for (const q of frozen.targets.filter((t) => t.group === 1).map((t) => t.question)) assert.ok(calls[1].user.includes(q));
  for (const q of frozen.targets.filter((t) => t.group < 3).map((t) => t.question)) assert.ok(calls[2].user.includes(q));
  // Each group's brief names its own visitor.
  calls.forEach((c, i) => assert.ok(c.system.includes(VISITORS[i].role)));
});

test('a question repeating an earlier group is dropped and replaced', async () => {
  const same = 'Why do you call the lamp an extension of the eye?';
  const { callModel } = stubSeat([
    reply([same, 'What is the flame for?']),
    reply([same.toUpperCase(), 'How do you meet the charge that your doctrine is vague?']),
    reply(['What would you have the lamp makers do?']),
  ]);
  const frozen = await draftTargets({ twin: TWIN, subject: SUBJECT, boundary: BOUNDARY, groups: 2, perGroup: 2, witnessText: 'x', callModel });
  assert.equal(frozen.targets.length, 4);
  assert.equal(frozen.drafting.duplicatesDropped, 1);
  assert.equal(new Set(frozen.targets.map((t) => t.question.toLowerCase())).size, 4);
});

test('an empty reply is retried once at the same budget, then with the budget raised', async () => {
  const seen = [];
  const empties = async (req) => {
    seen.push(req.maxTokens);
    return seen.length < 3 ? { text: '', stopReason: 'max_tokens' } : { text: 'ok', stopReason: 'end_turn' };
  };
  const out = await callWithBudget(empties, { system: 's', user: 'u' });
  assert.deepEqual(seen, [16000, 16000, 24000]);
  assert.ok(seen.every((t) => t >= 12000), 'rule 29: a drafting seat gets at least 12000');
  assert.equal(out.text, 'ok');
  assert.deepEqual(out.calls.map((c) => c.empty), [true, true, false]);

  const once = [];
  const r = await callWithBudget(async (req) => { once.push(req.maxTokens); return once.length === 1 ? { text: '  ', stopReason: 'end_turn' } : { text: 'x' }; }, { system: 's', user: 'u' });
  assert.deepEqual(once, [16000, 16000]);
  assert.equal(r.calls.length, 2);

  await assert.rejects(callWithBudget(async () => ({ text: '', stopReason: 'max_tokens' }), { system: 's', user: 'u' }), (e) => e.code === 'empty' && e.calls.length === 3);
});

test('the empty-reply retry is used inside the drafting run and recorded', async () => {
  const { callModel, calls } = stubSeat([{ text: '', stopReason: 'max_tokens' }, reply(['What is the wick for?'])]);
  const frozen = await draftTargets({ twin: TWIN, subject: SUBJECT, boundary: BOUNDARY, groups: 1, perGroup: 1, witnessText: 'x', callModel });
  assert.equal(calls.length, 2);
  assert.deepEqual(frozen.drafting.calls.map((c) => [c.maxTokens, c.empty, c.stopReason]), [[16000, true, 'max_tokens'], [16000, false, 'end_turn']]);
});

test('refuses: unknown focus, more groups than visitors, a run that cannot fill a group', async () => {
  const { callModel } = stubSeat([reply(['Why?'])]);
  await assert.rejects(draftTargets({ twin: TWIN, subject: SUBJECT, boundary: BOUNDARY, focus: 'biography', witnessText: 'x', callModel }), /only ideas/);
  await assert.rejects(draftTargets({ twin: TWIN, subject: SUBJECT, boundary: BOUNDARY, groups: 7, witnessText: 'x', callModel }), /only 6 visitors/);
  const stuck = stubSeat([reply(['What of 1999?'])]);
  await assert.rejects(draftTargets({ twin: TWIN, subject: SUBJECT, boundary: BOUNDARY, groups: 1, perGroup: 1, witnessText: 'x', callModel: stuck.callModel }), (e) => e.code === 'short');
});

test('witness pile and claims block are read as the interrogator reads them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1-pile-'));
  fs.mkdirSync(path.join(dir, 'witness'));
  fs.writeFileSync(path.join(dir, 'witness', 'b.md'), 'B'.repeat(50));
  fs.writeFileSync(path.join(dir, 'witness', 'a.md'), 'A'.repeat(10));
  const pile = await readWitnessPile(path.join(dir, 'witness'), 40);
  assert.equal(pile.perSource, 20);
  assert.deepEqual(pile.files.map((f) => [f.name, f.truncated]), [['a.md', false], ['b.md', true]]);
  assert.ok(pile.text.indexOf('WITNESS SOURCE: a.md') < pile.text.indexOf('WITNESS SOURCE: b.md'));
  assert.ok(pile.text.includes(`${'B'.repeat(20)}\n…(truncated)`));
  assert.deepEqual(await readClaimsBlock(path.join(dir, 'none.json')), { block: '', claims: 0 });
  fs.writeFileSync(path.join(dir, 'claims.json'), JSON.stringify({ claims: [{ status: 'attested', claim: 'c', guidance: 'g' }] }));
  const claims = await readClaimsBlock(path.join(dir, 'claims.json'));
  assert.equal(claims.claims, 1);
  assert.match(claims.block, /CONTESTED-CLAIMS REGISTER/);
  assert.match(claims.block, /- \[attested\] c — guidance: g/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('parseQuestions accepts the reply shapes and normalises whitespace', async () => {
  const parse = async (t) => JSON.parse(t);
  assert.deepEqual(await parseQuestions(JSON.stringify({ questions: [{ question: ' A \n b? ', topic: 't' }, { question: '' }, 'C?'] }), parse), [{ question: 'A b?', topic: 't' }, { question: 'C?', topic: null }]);
});
