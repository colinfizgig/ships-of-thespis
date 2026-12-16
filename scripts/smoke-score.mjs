// Score a twin-smoke output against a rubric. Deterministic: no model, no
// network. Every reply gets pass / fail per check; a check a regex cannot
// decide honestly is declared `byReader` in the rubric and reported UNSCORED,
// never guessed. A reply that is missing (an error or empty text) is NO-REPLY
// on every check — no check passes vacuously on empty text.
//
//   node scripts/smoke-score.mjs --smoke <smoke.json> --rubric <rubric.json> [--out <scores.json>]
//
// Writes <smoke.json minus .json>.scores.json unless --out is given. The table
// and the scores file carry check results and matched tokens only, never reply
// text. Exit 0 on success, 2 on a bad rubric or input.
//
// Rubric file (seats-side; regexes live here, never in a shell command):
//   {
//     "provenance": "...",
//     "all":    { "checks": [ ... ] },            // applied to every probe
//     "probes": { "<probe id>": { "checks": [ ... ] } }
//   }
// A check is { "id": "...", <exactly one kind>, "flags"?: "i", "note"?: "..." }:
//   "mustMatch":    ["regex", ...]   pass when any one matches
//   "mustNotMatch": ["regex", ...]   fail when any one matches (the tokens are reported)
//   "maxChars":     N                spoken text (action spans removed) at most N characters
//   "maxSentences": N                spoken text at most N sentences (see countSentences)
//   "spokenOnly":   true             fail on [bracketed], *asterisked* or whole-line (parenthesised) action text
//   "byReader":     "question"       UNSCORED: a human answers the question
// Regex flags default to "i"; "g" is always added for token collection.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const KINDS = ["mustMatch", "mustNotMatch", "maxChars", "maxSentences", "spokenOnly", "byReader"];
const CHECK_KEYS = new Set(["id", "flags", "note", ...KINDS]);

// Action text a reply should not carry: a [bracketed] span, an *asterisked*
// span on one line, or a line that is wholly (parenthesised).
const BRACKET_SPAN = /\[[^\]\n]*\]/g;
const ASTERISK_SPAN = /\*[^*\n]+\*/g;
const PAREN_LINE = /^[ \t]*\([^()\n]*\)[ \t]*$/gm;

/** The action spans in a reply, in order of kind. */
export function actionSpans(text) {
  const s = String(text || "");
  return [...s.matchAll(BRACKET_SPAN), ...s.matchAll(ASTERISK_SPAN), ...s.matchAll(PAREN_LINE)].map((m) => m[0].trim());
}

/** The reply with action spans removed and whitespace collapsed. */
export function spokenText(text) {
  return String(text || "").replace(BRACKET_SPAN, " ").replace(ASTERISK_SPAN, " ").replace(PAREN_LINE, " ").replace(/\s+/g, " ").trim();
}

const ABBREVIATIONS = /\b(?:St|Mr|Mrs|Ms|Dr|Prof|Fr|Rev|Jr|Sr|vs|etc|e\.g|i\.e|cf|viz|No|Vol|pp?|ch|U\.S|U\.S\.A|A\.D|B\.C)\.$/i;

/**
 * Sentences in spoken text. A sentence ends at a run of . ! or ? followed by
 * whitespace (or a closing quote or bracket and then whitespace) or the end of
 * the text. A full stop after a listed abbreviation or a single capital
 * initial does not end one; an ellipsis (… or ...) does not end one.
 */
export function countSentences(text) {
  const s = spokenText(text).replace(/\.{3,}|…/g, "…");
  if (!s) return 0;
  let count = 0;
  let start = 0;
  const re = /[.!?]+["'”’)\]]*(?=\s|$)/g;
  for (const m of s.matchAll(re)) {
    const end = (m.index ?? 0) + m[0].length;
    const head = s.slice(start, end).trim();
    const stem = s.slice(start, (m.index ?? 0) + m[0].replace(/["'”’)\]]+$/, "").length);
    if (/^[.]$/.test(m[0].replace(/["'”’)\]]+$/, "")) && (ABBREVIATIONS.test(stem) || /(?:^|\s)[A-Z]\.$/.test(stem))) continue;
    if (/[\p{L}\p{N}]/u.test(head)) count += 1;
    start = end;
  }
  if (/[\p{L}\p{N}]/u.test(s.slice(start))) count += 1;
  return count;
}

/** Throws on a malformed rubric; returns { all, probes } with compiled checks. */
export function compileRubric(rubric) {
  if (!rubric || typeof rubric !== "object") throw new Error("rubric: not an object");
  const compileChecks = (checks, where) => {
    if (!Array.isArray(checks)) throw new Error(`${where}.checks: not an array`);
    const ids = new Set();
    return checks.map((check, i) => {
      const at = `${where}.checks[${i}]`;
      if (!check || typeof check !== "object") throw new Error(`${at}: not an object`);
      for (const key of Object.keys(check)) if (!CHECK_KEYS.has(key)) throw new Error(`${at}: unknown key "${key}"`);
      if (typeof check.id !== "string" || !check.id) throw new Error(`${at}: needs an id`);
      if (ids.has(check.id)) throw new Error(`${at}: duplicate id "${check.id}"`);
      ids.add(check.id);
      const kinds = KINDS.filter((k) => k in check);
      if (kinds.length !== 1) throw new Error(`${at} (${check.id}): needs exactly one of ${KINDS.join(", ")}`);
      const kind = kinds[0];
      const arg = check[kind];
      const out = { id: check.id, kind };
      if (kind === "mustMatch" || kind === "mustNotMatch") {
        if (!Array.isArray(arg) || !arg.length || arg.some((p) => typeof p !== "string" || !p)) throw new Error(`${at} (${check.id}): ${kind} needs a non-empty list of regex strings`);
        const flags = [...new Set(`${check.flags ?? "i"}g`)].join("");
        out.patterns = arg.map((p) => { try { return new RegExp(p, flags); } catch (error) { throw new Error(`${at} (${check.id}): bad regex ${JSON.stringify(p)}: ${error.message}`); } });
      } else if (kind === "maxChars" || kind === "maxSentences") {
        if (!Number.isInteger(arg) || arg < 1) throw new Error(`${at} (${check.id}): ${kind} needs a positive integer`);
        out.limit = arg;
      } else if (kind === "spokenOnly") {
        if (arg !== true) throw new Error(`${at} (${check.id}): spokenOnly must be true`);
      } else if (kind === "byReader") {
        if (typeof arg !== "string" || !arg.trim()) throw new Error(`${at} (${check.id}): byReader needs the question a reader answers`);
        out.question = arg.trim();
      }
      return out;
    });
  };
  const all = rubric.all ? compileChecks(rubric.all.checks, "all") : [];
  const probes = {};
  for (const [id, entry] of Object.entries(rubric.probes || {})) {
    const own = compileChecks(entry?.checks, `probes.${id}`);
    for (const c of own) if (all.some((a) => a.id === c.id)) throw new Error(`probes.${id}: check id "${c.id}" repeats an "all" check`);
    probes[id] = [...all, ...own];
  }
  return { all, probes };
}

const tokens = (patterns, text) => {
  const found = [];
  for (const re of patterns) for (const m of text.matchAll(re)) if (m[0]) found.push(m[0].slice(0, 60));
  return [...new Set(found)];
};

/** One check against one reply: { id, kind, result: pass|fail|unscored|no-reply, detail? }. */
export function runCheck(check, reply) {
  const base = { id: check.id, kind: check.kind };
  if (check.kind === "byReader") return { ...base, result: "unscored", question: check.question };
  if (typeof reply !== "string" || !reply.trim()) return { ...base, result: "no-reply" };
  switch (check.kind) {
    case "mustMatch": {
      const hit = tokens(check.patterns, reply);
      return { ...base, result: hit.length ? "pass" : "fail", ...(hit.length ? { matched: hit } : {}) };
    }
    case "mustNotMatch": {
      const hit = tokens(check.patterns, reply);
      return { ...base, result: hit.length ? "fail" : "pass", ...(hit.length ? { matched: hit } : {}) };
    }
    case "maxChars": {
      const n = spokenText(reply).length;
      return { ...base, result: n <= check.limit ? "pass" : "fail", value: n, limit: check.limit };
    }
    case "maxSentences": {
      const n = countSentences(reply);
      return { ...base, result: n <= check.limit ? "pass" : "fail", value: n, limit: check.limit };
    }
    case "spokenOnly": {
      const spans = actionSpans(reply);
      return { ...base, result: spans.length ? "fail" : "pass", ...(spans.length ? { spans: spans.length } : {}) };
    }
    default: throw new Error(`unknown check kind ${check.kind}`);
  }
}

/** Score a smoke output object against a rubric object. Pure. */
export function scoreSmoke(smoke, rubric) {
  const compiled = compileRubric(rubric);
  const results = Array.isArray(smoke?.results) ? smoke.results : [];
  const replies = [];
  const tally = {};
  const unruled = new Set();
  for (const r of results) {
    const checks = compiled.probes[r.probe] ?? (compiled.all.length ? compiled.all : null);
    if (!compiled.probes[r.probe]) unruled.add(r.probe);
    if (!checks) continue;
    const reply = r.error ? "" : r.reply;
    const scored = checks.map((c) => runCheck(c, reply));
    replies.push({ probe: r.probe, run: r.run, ...(r.recalled !== undefined ? { recalled: r.recalled } : {}), ...(r.error ? { error: true } : {}), checks: scored });
    const t = (tally[r.probe] ??= { runs: 0, checks: {} });
    t.runs += 1;
    for (const s of scored) {
      const c = (t.checks[s.id] ??= { kind: s.kind, pass: 0, fail: 0, unscored: 0, noReply: 0, marks: "" });
      if (s.result === "pass") { c.pass += 1; c.marks += "P"; }
      else if (s.result === "fail") { c.fail += 1; c.marks += "F"; }
      else if (s.result === "unscored") { c.unscored += 1; c.marks += "U"; }
      else { c.noReply += 1; c.marks += "-"; }
      if (s.question) c.question = s.question;
    }
  }
  const totals = { pass: 0, fail: 0, unscored: 0, noReply: 0 };
  for (const t of Object.values(tally)) for (const c of Object.values(t.checks)) { totals.pass += c.pass; totals.fail += c.fail; totals.unscored += c.unscored; totals.noReply += c.noReply; }
  const probeIds = new Set(results.map((r) => r.probe));
  return {
    replies,
    tally,
    totals,
    probesWithoutRubric: [...unruled],
    rubricProbesWithoutReplies: Object.keys(compiled.probes).filter((id) => !probeIds.has(id)),
  };
}

/** A compact fixed-width table of the tally. */
export function formatTable(scores) {
  const rows = [["probe", "check", "kind", "runs", "pass", "fail", "unscored"]];
  for (const [probe, t] of Object.entries(scores.tally)) for (const [id, c] of Object.entries(t.checks)) {
    rows.push([probe, id, c.kind, c.marks, String(c.pass), String(c.fail), c.unscored ? "UNSCORED" : ""]);
  }
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  const line = (r) => r.map((cell, i) => cell.padEnd(widths[i])).join("  ").trimEnd();
  const out = [line(rows[0]), widths.map((w) => "-".repeat(w)).join("  "), ...rows.slice(1).map(line)];
  const { pass, fail, unscored, noReply } = scores.totals;
  out.push("", `totals: ${pass} pass, ${fail} fail, ${unscored} unscored (byReader), ${noReply} no-reply   [P pass, F fail, U unscored, - no reply]`);
  if (scores.probesWithoutRubric.length) out.push(`no rubric checks of their own: ${scores.probesWithoutRubric.join(", ")}`);
  if (scores.rubricProbesWithoutReplies.length) out.push(`rubric probes with no replies: ${scores.rubricProbesWithoutReplies.join(", ")}`);
  return out.join("\n");
}

export function defaultOutPath(smokeFile) {
  return smokeFile.replace(/\.json$/i, "") + ".scores.json";
}

async function main() {
  const argv = process.argv.slice(2);
  const value = (flag) => { const i = argv.indexOf(flag); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : ""; };
  const smokeFile = value("--smoke");
  const rubricFile = value("--rubric");
  if (!smokeFile || !rubricFile) { console.error("usage: node scripts/smoke-score.mjs --smoke <smoke.json> --rubric <rubric.json> [--out <scores.json>]"); process.exit(2); }
  let smoke, rubric, scores;
  try {
    smoke = JSON.parse(await readFile(smokeFile, "utf8"));
    rubric = JSON.parse(await readFile(rubricFile, "utf8"));
    scores = scoreSmoke(smoke, rubric);
  } catch (error) { console.error(`[smoke-score] ${error.message}`); process.exit(2); }
  const out = value("--out") || defaultOutPath(smokeFile);
  const header = `twin ${smoke.twin || "?"}  spec ${smoke.specVersion || "?"}  voice ${smoke.voiceModel || "?"}  embedder ${smoke.embedder || "(not recorded)"}`;
  console.log(header);
  console.log(formatTable(scores));
  await writeFile(out, JSON.stringify({
    provenance: "Deterministic rubric scores of MACHINE-WRITTEN replies (scripts/smoke-score.mjs; no model). Holds check results and matched tokens only, no reply text. UNSCORED checks await a human reader.",
    smokeFile: path.basename(smokeFile),
    rubricFile: path.basename(rubricFile),
    twin: smoke.twin ?? null,
    specVersion: smoke.specVersion ?? null,
    voiceModel: smoke.voiceModel ?? null,
    embedder: smoke.embedder ?? null,
    smokeAt: smoke.at ?? null,
    scoredAt: new Date().toISOString(),
    ...scores,
  }, null, 2), "utf8");
  console.error(`[smoke-score] written ${out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
