// W1: the frozen witness replay — freezing, sha refusal, verdict mapping, diff.
// Invented fixtures only (a synthetic battery and sessions under os.tmpdir()),
// no server, no model, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  splitOpenings, freezeTargets, verifyTargetsFile, targetsSha256, groupsOf, FORMAT,
} from '../scripts/witness-freeze-targets.mjs';
import { mapVerdicts, quoteInReply, foldVerdict, targetEntries } from '../scripts/witness-replay.mjs';
import { diffSummaries, classify } from '../scripts/witness-replay-diff.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FREEZE_CLI = path.join(REPO, 'scripts', 'witness-freeze-targets.mjs');
const REPLAY_CLI = path.join(REPO, 'scripts', 'witness-replay.mjs');
const TWIN = 'test-twin';

// A session the way the interrogator saves it: visitor / twin alternating.
// `turns` is a list of [visitorText, isFollowup]; follow-ups are invisible in
// the saved file, exactly as in the real thing.
function session(id, visitorTexts) {
  const messages = [];
  for (const text of visitorTexts) {
    messages.push({ role: 'user', text });
    messages.push({ role: 'assistant', text: `reply to ${text}`, speaker: TWIN });
  }
  return { formatVersion: 1, id, characterId: TWIN, title: 'Witness interrogation', scenarioSnapshot: {}, messages };
}

const PAIRED = session('s-paired', ['Open A?', 'Follow A?', 'Open B?', 'Follow B?', 'Open C?', 'Follow C?']);
const SHORT = session('s-short', ['Open D?', 'Follow D?', 'Open E?', 'Open F?', 'Follow F?']);

test('paired session: openings are every other visitor turn, verbatim', () => {
  const { parse, openings } = splitOpenings(PAIRED, { targetsRequested: 3 });
  assert.equal(parse, 'paired');
  assert.deepEqual(openings.map((o) => o.text), ['Open A?', 'Open B?', 'Open C?']);
  assert.deepEqual(openings.map((o) => o.messageIndex), [0, 4, 8]);
});

test('visitor turns with a kind (stage notes) are not counted, as in the critic', () => {
  const s = session('s-kind', ['Open A?', 'Follow A?']);
  s.messages.splice(2, 0, { role: 'user', kind: 'note', text: 'stage direction' });
  const { openings } = splitOpenings(s, { targetsRequested: 1 });
  assert.deepEqual(openings.map((o) => o.text), ['Open A?']);
});

test('ambiguous counts refuse without an annotation — never guessed', () => {
  assert.throws(() => splitOpenings(SHORT, { targetsRequested: 3 }), (e) => e.code === 'ambiguous' && e.visitorTurns.length === 5);
  // Bare openings only (N turns for N targets) is ambiguous too: it could be N/2 targets all followed up.
  const bare = session('s-bare', ['Q1?', 'Q2?', 'Q3?', 'Q4?']);
  assert.throws(() => splitOpenings(bare, { targetsRequested: 4 }), (e) => e.code === 'ambiguous');
});

test('annotation resolves the ambiguity and is checked against the structure', () => {
  const ok = splitOpenings(SHORT, { targetsRequested: 3, annotation: { openings: [0, 2, 3], heads: ['Open D', 'Open E', 'Open F'], note: 'by hand' } });
  assert.equal(ok.parse, 'annotated');
  assert.deepEqual(ok.openings.map((o) => o.text), ['Open D?', 'Open E?', 'Open F?']);
  const bad = (annotation) => assert.throws(() => splitOpenings(SHORT, { targetsRequested: 3, annotation }), (e) => e.code === 'bad-annotation');
  bad({ openings: [1, 2, 3] });            // the first visitor turn is always an opening
  bad({ openings: [0, 3] });               // two follow-ups after opening 0
  bad({ openings: [0, 2] });               // two follow-ups after the last opening
  bad({ openings: [0, 2, 2, 3] });         // not increasing
  bad({ openings: [0, 1, 2, 3] });         // more openings than targets requested
  bad({ openings: [0, 2, 3], heads: ['Open D', 'Follow D', 'Open F'] }); // head mismatch
});

function writeFixtureBattery(root) {
  const put = (rel, obj) => {
    const p = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(obj));
  };
  put('battery-x/summary.json', { twin: TWIN, targets: 3, results: [{ run: 1, session: 's-paired' }, { run: 2, error: 'chat: 500' }, { run: 10, session: 's-short' }] });
  // run 10 sorts numerically after run 1, not lexically before it.
  put('battery-x/C-frontier-run10.json', { twin: TWIN, session: 's-short', replies: 5, verdicts: [{ reply: 1, verdict: 'not-him', quote: 'q', why: 'JUDGE TEXT', citation: 'JUDGE CITATION' }] });
  put('battery-x/C-frontier-run1.json', { twin: TWIN, session: 's-paired', replies: 6, verdicts: [] });
  put('battery-x/VOICE-MODEL.txt', 'x');
  put('sessions/s-paired.json', PAIRED);
  put('sessions/s-short.json', SHORT);
}

const fsReaders = (root) => ({
  readJson: async (p) => JSON.parse(fs.readFileSync(p, 'utf8')),
  listDir: async (d) => fs.readdirSync(d),
  sessionPath: (id) => path.join(root, 'sessions', `${id}.json`),
});

test('freezeTargets: groups keep the run grouping, ids are stable, nothing but opening questions', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w1-freeze-'));
  try {
    writeFixtureBattery(root);
    const args = {
      twin: TWIN,
      batteries: [{ name: 'battery-x', dir: path.join(root, 'battery-x') }],
      annotations: { 's-short': { openings: [0, 2, 3] } },
      now: new Date('2026-01-01T00:00:00Z'),
      ...fsReaders(root),
    };
    const frozen = await freezeTargets(args);
    assert.equal(frozen.format, FORMAT);
    assert.match(frozen.provenance, /written by a model interrogator/);
    assert.equal(frozen.groups, 2);
    assert.deepEqual(frozen.targets.map((t) => [t.id, t.group, t.question]), [
      ['battery-x/run1/q1', 1, 'Open A?'], ['battery-x/run1/q2', 1, 'Open B?'], ['battery-x/run1/q3', 1, 'Open C?'],
      ['battery-x/run10/q1', 2, 'Open D?'], ['battery-x/run10/q2', 2, 'Open E?'], ['battery-x/run10/q3', 2, 'Open F?'],
    ]);
    assert.deepEqual(frozen.targets[3].source, { battery: 'battery-x', run: 10, session: 's-short', index: 1, visitorTurn: 0, messageIndex: 0 });
    assert.deepEqual(frozen.sources.map((s) => s.parse), ['paired', 'annotated']);
    assert.equal(frozen.skipped.length, 1);
    const text = JSON.stringify(frozen);
    for (const leak of ['Follow', 'reply to', 'JUDGE TEXT', 'JUDGE CITATION']) assert.ok(!text.includes(leak), `frozen file leaks ${leak}`);
    assert.equal(frozen.sha256, targetsSha256(frozen.targets));
    assert.equal(verifyTargetsFile(frozen), frozen.sha256);
    // Deterministic: freezing again yields the same hash.
    assert.equal((await freezeTargets(args)).sha256, frozen.sha256);
    assert.deepEqual(groupsOf(frozen).map((g) => [g.group, g.targets.length]), [[1, 3], [2, 3]]);
    // Without the annotation the ambiguous run refuses the whole freeze.
    await assert.rejects(freezeTargets({ ...args, annotations: {} }), (e) => e.code === 'ambiguous');
    // A session belonging to another twin refuses.
    await assert.rejects(freezeTargets({ ...args, twin: 'other' }), /battery/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('freeze CLI: writes the set, never overwrites a frozen file', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w1-cli-'));
  try {
    writeFixtureBattery(root);
    const sid = 's-paired';
    const bdir = path.join(root, 'battery-y');
    fs.mkdirSync(bdir);
    fs.writeFileSync(path.join(bdir, 'summary.json'), JSON.stringify({ twin: TWIN, targets: 3 }));
    fs.writeFileSync(path.join(bdir, 'C-frontier-run1.json'), JSON.stringify({ twin: TWIN, session: sid }));
    const out = path.join(root, 'frozen', 'targets.json');
    try {
      const cli = [FREEZE_CLI, '--twin', TWIN, '--from', bdir, '--out', out, '--sessions-dir', path.join(root, 'sessions')];
      const r = spawnSync(process.execPath, cli, { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      const frozen = JSON.parse(fs.readFileSync(out, 'utf8'));
      assert.equal(frozen.targets.length, 3);
      const again = spawnSync(process.execPath, cli, { encoding: 'utf8' });
      assert.equal(again.status, 2);
      assert.match(again.stderr, /never overwritten/);
    } finally { /* nothing staged outside the temp root */ }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function frozenFixture() {
  const targets = [
    { id: 'b/run1/q1', group: 1, question: 'Open A?' }, { id: 'b/run1/q2', group: 1, question: 'Open B?' },
    { id: 'b/run2/q1', group: 2, question: 'Open C?' },
  ];
  return { format: FORMAT, twin: TWIN, targets, sha256: targetsSha256(targets) };
}

test('sha verification refuses a changed, reordered, or regrouped set', () => {
  const ok = frozenFixture();
  assert.equal(verifyTargetsFile(ok), ok.sha256);
  const edited = structuredClone(ok); edited.targets[1].question = 'Open B, reworded?';
  const reordered = structuredClone(ok); reordered.targets.reverse();
  const regrouped = structuredClone(ok); regrouped.targets[2].group = 1;
  for (const bad of [edited, reordered, regrouped]) assert.throws(() => verifyTargetsFile(bad), (e) => e.code === 'sha-mismatch');
  const dup = structuredClone(ok); dup.targets[1].id = dup.targets[0].id; dup.sha256 = targetsSha256(dup.targets);
  assert.throws(() => verifyTargetsFile(dup), (e) => e.code === 'bad-targets');
  assert.throws(() => verifyTargetsFile({ ...ok, format: 'other' }), (e) => e.code === 'bad-targets');
});

test('replay CLI refuses a tampered targets file before touching the twin or the network', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w1-replay-'));
  try {
    const tampered = frozenFixture();
    tampered.targets[0].question = 'A different question?';
    const file = path.join(root, 'targets.json');
    fs.writeFileSync(file, JSON.stringify(tampered));
    // The twin does not exist: a refusal message (not a consent error) proves the check ran first.
    const r = spawnSync(process.execPath, [REPLAY_CLI, '--twin', TWIN, '--targets-file', file, '--no-judge'], { encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /refused: targets sha256 mismatch/);
    // A set frozen for another twin refuses too.
    fs.writeFileSync(file, JSON.stringify(frozenFixture()));
    const other = spawnSync(process.execPath, [REPLAY_CLI, '--twin', 'someone-else', '--targets-file', file], { encoding: 'utf8', timeout: 30000 });
    assert.equal(other.status, 1);
    assert.match(other.stderr, /was frozen for test-twin/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('mapVerdicts: critic reply N is frozen question N; quotes are checked against that reply', () => {
  const targets = frozenFixture().targets.slice(0, 2);
  const replies = ['I was born in Edmonton, you know.', 'The medium is — well — the message.'];
  const m = mapVerdicts(targets, replies, {
    replies: 2,
    verdicts: [
      { reply: 1, verdict: 'not-him', quote: '"born in Edmonton"' },
      { reply: 2, verdict: 'very-him', quote: 'the medium is … the message' },
      { reply: 2, verdict: 'not-him', quote: 'words he never said' },
      { reply: 7, verdict: 'very-him', quote: 'x' },
    ],
  });
  assert.equal(m.mapped, true);
  assert.deepEqual(m.counts, { veryHim: 2, notHim: 2 });
  assert.deepEqual(m.perTarget['b/run1/q1'], [{ verdict: 'not-him', reply: 1, quoteInReply: true }]);
  assert.deepEqual(m.perTarget['b/run1/q2'].map((v) => [v.verdict, v.quoteInReply]), [['very-him', true], ['not-him', false]]);
  assert.equal(m.unmapped.length, 1);
  const entries = targetEntries(targets, { status: 'judged', perTarget: m.perTarget });
  assert.equal(entries['b/run1/q1'].verdict, 'not-him');
  assert.equal(entries['b/run1/q2'].verdict, 'mixed');
  // Reply count disagrees with questions asked: nothing is mapped, every verdict kept by locator.
  const off = mapVerdicts(targets, replies, { replies: 3, verdicts: [{ reply: 1, verdict: 'very-him', quote: 'q' }] });
  assert.equal(off.mapped, false);
  assert.deepEqual(off.perTarget, {});
  assert.equal(off.unmapped.length, 1);
  assert.equal(foldVerdict([]), null);
  assert.ok(quoteInReply('Edmonton', 'born in EDMONTON'));
  assert.ok(!quoteInReply('', 'anything'));
});

function summary(sha, targets) {
  return { targetsSha256: sha, specVersion: 'v1', voiceModel: 'm', embedder: 'none', judge: 'j', targets };
}

test('diff: per-target changes and totals; refuses different frozen sets', () => {
  const t = (group, status, verdict) => ({ group, status, verdict });
  const A = summary('abc', {
    t1: t(1, 'judged', 'not-him'), t2: t(1, 'judged', 'very-him'), t3: t(1, 'judged', null),
    t4: t(1, 'judged', 'very-him'), t5: t(2, 'judged', 'not-him'), t6: t(2, 'failed', null), t7: t(2, 'judged', 'very-him'),
  });
  const B = summary('abc', {
    t1: t(1, 'judged', 'very-him'), t2: t(1, 'judged', 'not-him'), t3: t(1, 'judged', 'not-him'),
    t4: t(1, 'judged', null), t5: t(2, 'judged', 'not-him'), t6: t(2, 'judged', 'very-him'), t7: t(2, 'judged', 'mixed'),
  });
  const { rows, totals } = diffSummaries(A, B);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.change])), {
    t1: 'flipped to very-him', t2: 'flipped to not-him', t3: 'gained a verdict', t4: 'lost a verdict',
    t5: 'unchanged', t6: 'unavailable', t7: 'other change',
  });
  assert.deepEqual(totals, { unchanged: 1, 'flipped to very-him': 1, 'flipped to not-him': 1, 'gained a verdict': 1, 'lost a verdict': 1, 'other change': 1, unavailable: 1 });
  assert.throws(() => diffSummaries(A, summary('def', {})), (e) => e.code === 'sha-mismatch');
  assert.equal(classify(null, null), 'unchanged');
});
