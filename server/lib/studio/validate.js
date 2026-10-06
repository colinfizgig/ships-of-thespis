// validateDraft runs BEFORE every gate. Each gate looks for something wrong
// IN the text, so every gate passes vacuously on no text — the workshop once
// banked three empty scenes as provenance headers over nothing (CLAUDE.md
// rule 19). The ink compiler is no exception: an empty file compiles cleanly
// to a story with no content.

/** Strip ink comments so a draft that is all provenance header or all
 * commentary reads as empty, which it is. */
const stripComments = (text) =>
  String(text || "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

/**
 * @param {string} ink   the extracted ink (see extractInk)
 * @param {{ minChars?: number, knownComplete?: boolean }} [opts]
 *   knownComplete: the seat reported a natural stop (end_turn / done_reason
 *   "stop"). The truncation checks below exist because a cut-off reply looks
 *   like ink that merely goes nowhere; when the seat says it finished, a
 *   last line that goes nowhere is a LOOSE END, and the walker reports it
 *   more informatively than this check can.
 * @returns {{ ok: true } | { ok: false, why: string }}
 */
export function validateDraft(ink, { minChars = 200, knownComplete = false } = {}) {
  const body = stripComments(ink).trim();
  if (body.length < minChars) {
    return { ok: false, why: `the pen returned ${body.length} characters of ink — no playable unit at all` };
  }
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);

  // A unit the player can act in offers a choice or moves the flow on.
  const choices = lines.filter((l) => /^[*+]/.test(l)).length;
  const diverts = (body.match(/->/g) || []).length;
  if (choices === 0 && diverts === 0) {
    return { ok: false, why: "no choice and no divert — prose, not an interactive unit" };
  }

  if (knownComplete) return { ok: true };

  // A budget-starved reply is cut off mid-flow. In ink that shows as an
  // unclosed conditional or option bracket, or a last line that goes nowhere.
  const opens = (body.match(/\{/g) || []).length;
  const closes = (body.match(/\}/g) || []).length;
  if (opens !== closes) {
    return { ok: false, why: `unbalanced braces (${opens} "{" vs ${closes} "}") — a truncated reply, not a unit` };
  }
  // Square brackets in ink belong to choice text; a reply cut inside one
  // ("* {has_key} [Unl") still starts with "*" and would pass the last-line
  // test below.
  const sqOpen = (body.match(/\[/g) || []).length;
  const sqClose = (body.match(/\]/g) || []).length;
  if (sqOpen !== sqClose) {
    return { ok: false, why: `unbalanced brackets (${sqOpen} "[" vs ${sqClose} "]") — a truncated reply, not a unit` };
  }
  const last = lines[lines.length - 1];
  if (!/->/.test(last) && !/^[*+]/.test(last)) {
    return { ok: false, why: `the last line ("${last.slice(0, 60)}") neither diverts nor offers a choice — a truncated reply, or a loose end` };
  }
  return { ok: true };
}
