// G0 acceptance check for studio mode (docs/experiments/game-designer-studio.md,
// Part H): ink compiles and runs headless; the walker explores a game
// exhaustively; an empty draft is rejected BEFORE the compiler (which would
// otherwise pass it vacuously); provenance headers keep a file compilable;
// unsafe ids are refused; the guard runs clean.
//
//   node scripts/studio-g0.mjs
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { compileInk, extractInk } from "../server/lib/studio/ink.js";
import { validateDraft } from "../server/lib/studio/validate.js";
import { exploreExhaustive } from "../server/lib/studio/walk.js";
import { gameDir, writeGeneratedInk } from "../server/lib/studio/files.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIX = path.join(ROOT, "scripts", "studio-fixtures");
const fixture = (name) => readFile(path.join(FIX, name), "utf8");

let failed = 0;
const check = (label, cond, detail = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${detail ? `  — ${detail}` : ""}`);
  if (!cond) failed += 1;
};

// 1. The empty draft: the compiler alone would accept it.
{
  const vacuous = compileInk("");
  check("the compiler alone passes an empty file (the hazard validateDraft exists for)", vacuous.ok);
  check("validateDraft rejects an empty draft", !validateDraft("").ok, validateDraft("").why);
  const headerOnly = "/* GENERATED TEXT — WRITTEN BY A MACHINE. */\n// nothing else\n";
  check("validateDraft rejects a provenance header over nothing", !validateDraft(headerOnly).ok, validateDraft(headerOnly).why);
}

// 2. The good fixture: compile, then walk every reachable choice.
const lighthouse = await fixture("lighthouse.ink");
{
  check("validateDraft accepts the lighthouse fixture", validateDraft(lighthouse).ok, validateDraft(lighthouse).why || "");
  const compiled = compileInk(lighthouse);
  check("lighthouse compiles with no errors", compiled.ok, compiled.errors.map((e) => e.message).join("; "));
  const walk = exploreExhaustive(compiled.json);
  check("walker finds all five knots", walk.units.length === 5 && walk.unreachable.length === 0, `units ${walk.units.join(", ")}; unreachable ${walk.unreachable.join(", ") || "none"}`);
  check("walker finds no dead ends", walk.deadEnds.length === 0, walk.deadEnds.map((d) => d.at).join(", "));
  const ids = walk.endings.map((e) => e.id).sort();
  check("walker finds both tagged endings", ids.join(",") === "home,lit", `endings ${walk.endings.map((e) => `${e.id}×${e.endStates} end states (depth ${e.minDepth}–${e.maxDepth})`).join("; ")}`);
  check("walk is complete (not truncated)", walk.complete, `${walk.states} states`);
  check("the gated lamp room is reachable (the key is findable before the lock)", walk.reachedUnits.includes("lamp_room"));
  console.log(`      stats: ${walk.states} states, ${walk.choicePoints.total} choice points, mean ${walk.choicePoints.meanOptions} options, agency ${walk.choicePoints.agency}`);
}

// 3. A truncated reply is caught before the compiler.
{
  const at = lighthouse.indexOf("{has_key} [Unlock");
  if (at < 0) throw new Error("fixture changed: the truncation point is gone");
  const cut = lighthouse.slice(0, at + 14); // "... {has_key} [Unl"
  const v = validateDraft(cut);
  check("validateDraft rejects a reply cut off mid-flow", !v.ok, v.why);
}

// 4. The broken fixtures: each failure is caught by the right instrument.
{
  const dead = compileInk(await fixture("dead-end.ink"));
  check("a loose end compiles (warning only) — so the compiler alone would miss it", dead.ok && dead.warnings.length > 0, dead.warnings[0]?.message);
  const deadWalk = exploreExhaustive(dead.json);
  check("the walker catches the dead end at runtime", deadWalk.deadEnds.length === 1 && deadWalk.deadEnds[0].at === "right", deadWalk.deadEnds.map((d) => `${d.at}: ${d.error}`).join("; "));

  const orphan = compileInk(await fixture("orphan.ink"));
  check("an orphaned knot compiles with no complaint at all", orphan.ok && orphan.warnings.length === 0);
  const orphanWalk = exploreExhaustive(orphan.json);
  check("the walker reports the orphan unreachable", orphanWalk.unreachable.join(",") === "cellar", `unreachable ${orphanWalk.unreachable.join(", ")}`);

  const dangling = compileInk(await fixture("dangling.ink"));
  check("a dangling divert fails the compile gate", !dangling.ok && /divert target not found/i.test(dangling.errors[0]?.message || ""), dangling.errors[0]?.message);
}

// 5. Fenced pen output is unwrapped.
{
  const reply = "Here is the unit.\n\n```ink\n" + lighthouse + "```\n";
  check("extractInk strips a Markdown fence and chat preamble", compileInk(extractInk(reply)).ok);
}

// 6. Output layout: provenance header keeps the file compilable; ids are safe.
{
  const file = await writeGeneratedInk(ROOT, "g0-selftest", "game.ink", lighthouse, { seats: { pen: "none (fixture copy)" }, specVersions: { designer: "d0" }, note: "G0 self-test copy of a hand-written fixture." });
  const written = await readFile(file, "utf8");
  check("generated file opens with the provenance header", written.startsWith("/* GENERATED TEXT — WRITTEN BY A MACHINE."));
  check("a file with its provenance header still compiles", compileInk(written).ok);
  let refused = false;
  try { gameDir(ROOT, "../characters"); } catch { refused = true; }
  check("an unsafe game id is refused", refused);

  let guardOk = true;
  let guardOut = "";
  try { guardOut = execFileSync(process.execPath, [path.join(ROOT, "scripts", "studio-guard.mjs")], { cwd: ROOT, encoding: "utf8" }); }
  catch (error) { guardOk = false; guardOut = String(error.stdout || "") + String(error.stderr || ""); }
  check("studio guard runs clean", guardOk, guardOut.trim().split("\n").at(-1));

  // A guard that has never been seen to fail proves nothing. Plant one line
  // of the generated game in a scratch "protected" directory (inside the
  // gitignored data/, never in a real protected place) and require a FAIL.
  const probeDir = path.join(ROOT, "data", "studio-guard-probe");
  await mkdir(probeDir, { recursive: true });
  await writeFile(path.join(probeDir, "persona.md"), "A planted line: Nets, a broken oar, and a brass key on a nail.\n", "utf8");
  let caught = false;
  try {
    execFileSync(process.execPath, [path.join(ROOT, "scripts", "studio-guard.mjs")], { cwd: ROOT, encoding: "utf8", stdio: "pipe", env: { ...process.env, STUDIO_GUARD_PROTECTED: probeDir } });
  } catch (error) { caught = error.status === 1 && /generated text in/.test(String(error.stderr)); }
  check("studio guard FAILS when generated text is planted in a protected place", caught);
  await rm(probeDir, { recursive: true, force: true });
  await rm(path.dirname(file), { recursive: true, force: true });
}

console.log(failed ? `\nG0: ${failed} check(s) FAILED` : "\nG0: all checks pass");
process.exit(failed ? 1 : 0);
