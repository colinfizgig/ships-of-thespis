// G1 instrument checks (docs/experiments/game-designer-studio.md, Part H):
// each new instrument must be seen to find exactly what it claims on a
// fixture built to contain it, before it is pointed at a real game.
//
//   node scripts/studio-g1-check.mjs
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyseGame } from "../server/lib/studio/analyse.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = (name) => readFile(path.join(ROOT, "scripts", "studio-fixtures", name), "utf8");

let failed = 0;
const check = (label, cond, detail = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${detail ? `  — ${detail}` : ""}`);
  if (!cond) failed += 1;
};

// 1. Choice quality and state utilisation on a fixture built to contain one
//    of each case.
{
  const a = analyseGame(await fixture("choices.ink"));
  const q = a.walk.choiceQuality;
  check("choices fixture walks clean", a.gate.pass, a.gate.hard.join("; "));
  check("three two-option choice points found", q.points === 3, `points ${q.points}`);
  check("the left/right doors are a FALSE choice", q.falseExamples.length === 1 && q.falseExamples[0].at === "start", JSON.stringify(q.falseExamples));
  check("smile/frown is FLAVOUR only", q.flavourExamples.length === 1 && q.flavourExamples[0].at === "hall", JSON.stringify(q.flavourExamples));
  check("pay/refuse is consequential (rates 1/3 each)", q.falseRate === 0.333 && q.flavourRate === 0.333 && q.consequentialRate === 0.333, `false ${q.falseRate}, flavour ${q.flavourRate}, consequential ${q.consequentialRate}`);
  check("coin is written but never read", a.state.writtenNeverRead.join(",") === "coin", `writtenNeverRead ${a.state.writtenNeverRead.join(", ")}`);
  check("curse is read but never written", a.state.readNeverWritten.join(",") === "curse", `readNeverWritten ${a.state.readNeverWritten.join(", ")}`);
  check("trust is used (utilisation 1 of 3)", a.state.utilisation === 0.333, `utilisation ${a.state.utilisation}`);
  check("graph reads as a corridor with bottlenecks", a.shape.bottlenecks.join(",") === "start,hall,court", `bottlenecks ${a.shape.bottlenecks.join(", ")}; reading ${a.shape.reading}`);
}

// 2. A visit count that IS read makes "you went there" a consequence: the
//    same two doors, but the far room remembers which one you took.
{
  const remembered = [
    "-> start",
    "=== start ===",
    "Two doors stand side by side.",
    "* [Take the left door] -> left",
    "* [Take the right door] -> right",
    "=== left ===",
    "-> hall",
    "=== right ===",
    "-> hall",
    "=== hall ===",
    "{left: You came in from the left.|You came in from the right.} #ending:in",
    "-> END",
  ].join("\n") + "\n";
  const a = analyseGame(remembered, { minChars: 0 });
  check("a door the game remembers is consequential, not false", a.walk.choiceQuality.consequentialRate === 1, JSON.stringify(a.walk.choiceQuality));
}

// 3. The random walker on the lighthouse: no strandings, both endings met.
{
  const a = analyseGame(await fixture("lighthouse.ink"));
  const r = a.random;
  check("random walker: no dead ends on the lighthouse", r.deadEndRate === 0, JSON.stringify(r));
  check("random walker meets both endings", Object.keys(r.endingShare).sort().join(",") === "home,lit", JSON.stringify(r.endingShare));
  const again = analyseGame(await fixture("lighthouse.ink"));
  check("random walker is reproducible (same seed, same result)", JSON.stringify(again.random) === JSON.stringify(r));
  console.log(`      lighthouse: ${a.shape.reading}; ${r.finished}/${r.runs} finished, mean ${r.meanChoicesToEnd} choices`);
}

// 4. The gate's hard failures, end to end.
{
  const dead = analyseGame(await fixture("dead-end.ink"), { minChars: 0 });
  check("graph gate fails a dead end", !dead.gate.pass && dead.gate.hard.some((h) => /dead end at right/.test(h)), dead.gate.hard.join("; "));
  const orphan = analyseGame(await fixture("orphan.ink"), { minChars: 0 });
  check("graph gate fails an unreachable knot", !orphan.gate.pass && orphan.gate.hard.some((h) => /unreachable: cellar/.test(h)), orphan.gate.hard.join("; "));
  const dangling = analyseGame(await fixture("dangling.ink"), { minChars: 0 });
  check("graph gate fails a compile error, and nothing downstream runs", !dangling.gate.pass && dangling.stage === "compile" && !dangling.walk, dangling.gate.hard.join("; "));
  const empty = analyseGame("");
  check("an empty game stops at validateDraft", empty.stage === "validate" && !empty.gate.pass, empty.gate.hard.join("; "));
}

console.log(failed ? `\nG1 checks: ${failed} FAILED` : "\nG1 checks: all pass");
process.exit(failed ? 1 : 0);
