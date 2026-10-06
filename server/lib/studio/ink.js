// The ink layer for studio mode: compile, run, and inspect a game headless.
// Everything the studio measures goes through here, so the compiler's own
// verdict is captured whole (errors AND warnings) rather than thrown away by
// inkjs's "Compilation failed." exception, which carries no detail.
//
// inkjs is MIT; `inkjs/full` bundles the compiler with the runtime.
import { Compiler, CompilerOptions, Story } from "inkjs/full";

// inkjs reports issue severity as a numeric enum (Author=0, Warning=1,
// Error=2).
const SEVERITY = { 0: "author", 1: "warning", 2: "error" };

/** The pen may wrap its ink in a Markdown fence, or open with a line of
 * chat. Keep the ink and nothing else. A reply with no fence is taken whole. */
export function extractInk(text) {
  const raw = String(text || "").replace(/\r\n/g, "\n");
  const fenced = raw.match(/```(?:ink)?[ \t]*\n([\s\S]*?)```/);
  return (fenced ? fenced[1] : raw).trim() + "\n";
}

/** Compile ink source. Never throws: a failed compile is a verdict, not a
 * crash. countAllVisits is on because the walker reads visit counts for
 * coverage and the state ledger reads them for gating. */
export function compileInk(source) {
  const issues = [];
  const options = new CompilerOptions(null, [], true, (message, type) => {
    issues.push({ severity: SEVERITY[type] || String(type), message: String(message) });
  });
  let story = null;
  let json = null;
  try {
    const compiler = new Compiler(String(source || ""), options);
    story = compiler.Compile();
    json = story.ToJson();
  } catch (error) {
    // inkjs throws a bare "Compilation failed." after reporting through the
    // handler; anything else is a compiler crash and is recorded as such.
    if (!issues.some((i) => i.severity === "error")) {
      issues.push({ severity: "error", message: `compiler threw: ${error.message}` });
    }
    story = null;
    json = null;
  }
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");
  return { ok: Boolean(story) && errors.length === 0, story, json, errors, warnings, issues };
}

/** A fresh, independent Story from compiled JSON, with runtime errors
 * collected rather than thrown. Running out of content (a loose end) is a
 * RUNTIME error in ink, not a compile error, so this is where dead ends are
 * caught. */
export function storyFromJson(json) {
  const story = new Story(json);
  const runtime = [];
  story.onError = (message, type) => runtime.push({ severity: SEVERITY[type] || String(type), message: String(message) });
  return { story, runtime };
}

/** Every named knot and stitch in a compiled story, as dotted paths
 * ("hall", "hall.inner"). Choice and gather containers are anonymous or
 * auto-named ("c-0", "g-0") and are not design units, so they are skipped. */
export function namedUnits(story) {
  const out = [];
  const visit = (container, prefix) => {
    for (const [name, child] of container.namedContent || []) {
      if (name === "global decl" || /^(c|g)-\d+$/.test(name)) continue;
      if (!child || !child.namedContent) continue;
      const full = prefix ? `${prefix}.${name}` : name;
      out.push(full);
      visit(child, full);
    }
  };
  visit(story.mainContentContainer, "");
  return out;
}

/** Declared global variables (VAR), in declaration order. */
export function globalVariables(story) {
  return [...story.variablesState._globalVariables.keys()];
}
