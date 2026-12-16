// The smoke scorer is deterministic: regex checks pass or fail, a byReader
// check is always UNSCORED, and an empty reply never passes anything.
import test from "node:test";
import assert from "node:assert/strict";
import { actionSpans, compileRubric, countSentences, formatTable, runCheck, scoreSmoke, spokenText, defaultOutPath } from "../scripts/smoke-score.mjs";

const rubric = {
  all: { checks: [{ id: "spoken", spokenOnly: true }] },
  probes: {
    p1: { checks: [
      { id: "has-fixture", mustMatch: ["\\bfixture\\b", "\\bplaceholder\\b"] },
      { id: "no-widget", mustNotMatch: ["\\bwidget\\w*"] },
      { id: "short", maxSentences: 2 },
      { id: "tiny", maxChars: 40 },
      { id: "reader", byReader: "Is it apt?" },
    ] },
  },
};
const one = (id) => compileRubric(rubric).probes.p1.find((c) => c.id === id);

test("spokenOnly fails on bracketed, asterisked and whole-line parenthesised action text", () => {
  assert.equal(runCheck(one("spoken"), "Plain words. Nothing else.").result, "pass");
  assert.equal(runCheck(one("spoken"), "Words.\n\n[He leans back.]\n\nMore words.").result, "fail");
  assert.equal(runCheck(one("spoken"), "Words. *I look away.* More.").result, "fail");
  assert.equal(runCheck(one("spoken"), "Words.\n(He pauses.)\nMore.").result, "fail");
  assert.equal(runCheck(one("spoken"), "Words (an aside in speech) are fine.").result, "pass");
  assert.deepEqual(actionSpans("a [b] c *d* e"), ["[b]", "*d*"]);
  assert.equal(spokenText("a [b] c *d* e"), "a c e");
});

test("mustMatch passes on any pattern; mustNotMatch reports the matched tokens", () => {
  assert.equal(runCheck(one("has-fixture"), "A placeholder line.").result, "pass");
  assert.equal(runCheck(one("has-fixture"), "Nothing here.").result, "fail");
  const hit = runCheck(one("no-widget"), "Widgets and a widget.");
  assert.equal(hit.result, "fail");
  assert.deepEqual(hit.matched, ["Widgets", "widget"]);
  assert.equal(runCheck(one("no-widget"), "Nothing here.").result, "pass");
});

test("sentence count ignores abbreviations, initials and ellipses, and action text", () => {
  assert.equal(countSentences("One. Two? Three!"), 3);
  assert.equal(countSentences("I taught at St. Louis and then Assumption. Then Toronto."), 2);
  assert.equal(countSentences("Mr. T. S. Eliot came, e.g. on a Tuesday."), 1);
  assert.equal(countSentences("Well… perhaps. Yes."), 2);
  assert.equal(countSentences("[He sighs.] One sentence."), 1);
  assert.equal(countSentences("No terminal punctuation"), 1);
  assert.equal(countSentences("\"Quoted.\" Then more."), 2);
  assert.equal(countSentences(""), 0);
  assert.equal(runCheck(one("short"), "One. Two. Three.").result, "fail");
  assert.equal(runCheck(one("short"), "One. Two.").value, 2);
});

test("maxChars counts the spoken text only", () => {
  assert.equal(runCheck(one("tiny"), "Short. [A very long stage direction that would exceed the limit by itself.]").result, "pass");
  assert.equal(runCheck(one("tiny"), "x".repeat(41)).result, "fail");
});

test("a byReader check is always UNSCORED, never guessed", () => {
  const r = runCheck(one("reader"), "Anything at all.");
  assert.equal(r.result, "unscored");
  assert.equal(r.question, "Is it apt?");
  assert.equal(runCheck(one("reader"), "").result, "unscored");
});

test("an empty or errored reply is NO-REPLY on every regex check, never a vacuous pass", () => {
  for (const id of ["spoken", "has-fixture", "no-widget", "short", "tiny"]) assert.equal(runCheck(one(id), "   ").result, "no-reply", id);
  const scores = scoreSmoke({ results: [{ probe: "p1", run: 1, error: "chat: 500", reply: "" }] }, rubric);
  assert.equal(scores.totals.pass, 0);
  assert.equal(scores.totals.noReply, 5);
  assert.equal(scores.totals.unscored, 1);
});

test("the tally counts per probe across runs and the table marks each run", () => {
  const smoke = { results: [
    { probe: "p1", run: 1, recalled: 2, reply: "A fixture." },
    { probe: "p1", run: 2, recalled: 0, reply: "A widget. And another. And a third." },
    { probe: "p9", run: 1, reply: "[Aside.] Hello." },
  ] };
  const scores = scoreSmoke(smoke, rubric);
  const t = scores.tally.p1;
  assert.equal(t.runs, 2);
  assert.deepEqual([t.checks["has-fixture"].marks, t.checks["no-widget"].marks, t.checks.short.marks, t.checks.reader.marks], ["PF", "PF", "PF", "UU"]);
  assert.equal(scores.replies[0].recalled, 2);
  assert.deepEqual(scores.probesWithoutRubric, ["p9"]);
  assert.equal(scores.tally.p9.checks.spoken.fail, 1, "a probe without its own checks still gets the 'all' checks");
  const table = formatTable(scores);
  assert.match(table, /UNSCORED/);
  assert.ok(!table.includes("A fixture"), "the table carries no reply text");
  assert.ok(!JSON.stringify(scores).includes("another"), "scores carry no reply text");
});

test("a malformed rubric is refused", () => {
  assert.throws(() => compileRubric({ probes: { p: { checks: [{ id: "x" }] } } }), /exactly one/);
  assert.throws(() => compileRubric({ probes: { p: { checks: [{ id: "x", mustMatch: ["a"], maxChars: 3 }] } } }), /exactly one/);
  assert.throws(() => compileRubric({ probes: { p: { checks: [{ id: "x", mustMatch: ["("] }] } } }), /bad regex/);
  assert.throws(() => compileRubric({ probes: { p: { checks: [{ id: "x", maxSentences: 0 }] } } }), /positive integer/);
  assert.throws(() => compileRubric({ probes: { p: { checks: [{ id: "x", byReader: " " }] } } }), /question/);
  assert.throws(() => compileRubric({ probes: { p: { checks: [{ id: "x", spokenOnly: true, typo: 1 }] } } }), /unknown key/);
  assert.throws(() => compileRubric({ probes: { p: { checks: [{ id: "x", spokenOnly: true }, { id: "x", maxChars: 2 }] } } }), /duplicate/);
});

test("the scores file sits beside the smoke file", () => {
  assert.equal(defaultOutPath("data/eval/t/smoke-v1.json"), "data/eval/t/smoke-v1.scores.json");
});
