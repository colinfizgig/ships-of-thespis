// Draft a frozen witness probe set directly (CLAUDE.md rules 13 and 31).
//
// witness-freeze-targets.mjs freezes the OPENING questions of finished battery
// runs, and the battery's interrogator is briefed on the biographical record
// (events, relationships, traits, decisions). This drafts a set with a
// different focus — today only `--focus ideas`: the positions, arguments,
// terms and distinctions the witnesses report the subject holding — and
// writes it in the same `witness-frozen-targets/1` format, so the same
// witness-replay.mjs runs it unchanged.
//
//   node scripts/witness-draft-targets.mjs --twin <id> --focus ideas \
//     [--groups 6] [--per-group 6] --out <targets.json> [--interrogator claude-sonnet-5]
//
// The seat is the battery interrogator's drafting seat: claude-sonnet-5 called
// as witness-interrogator.mjs calls it with --interrogator claude-sonnet-5,
// reading characters/<id>/witness/ under the same 400,000-character budget
// (split evenly across files, cut from each file's head) and the
// contested-claims register when present. The witness text goes to that seat
// and nowhere else.
//
// One drafting call per group. A group is one conversation of --per-group
// standalone opening questions put by ONE visitor who wants something from the
// subject (rule 13); each group has a different visitor, and later groups are
// shown the questions already drafted so they do not repeat them. Every
// drafted question is checked against the twin's knowledge boundary
// (scripts/lib/boundary-guard.mjs for the boundary and the dated periods; the
// later-media terms boundary-scan.mjs uses); a question that fails is dropped
// and redrafted, never kept, and the count is recorded.
//
// Rule 29: Claude 5 seats think by default and thinking is billed against
// max_tokens. The drafting call is sized 16000 (thinking headroom plus a
// short JSON list); an empty reply is retried once at the same budget, then
// once more with the budget raised, then the run fails.
import "dotenv/config";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT, targetsSha256, verifyTargetsFile, groupsOf } from "./witness-freeze-targets.mjs";
import { loadBoundary, parseBoundary, parseDate } from "./lib/boundary-guard.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

export const DRAFTER = "witness-draft-targets";
export const DEFAULT_INTERROGATOR = "claude-sonnet-5";
/** The frontier interrogator's witness budget in witness-interrogator.mjs. */
export const WITNESS_BUDGET = 400000;
export const BUDGETS = Object.freeze({ first: 16000, raised: 24000 });
export const MAX_REDRAFT_ROUNDS = 3;
export const FOCI = Object.freeze(["ideas"]);

export const DRAFT_PROVENANCE =
  "These questions were written by a model interrogator (the witness battery's Sonnet 5 drafting seat) from the twin's witness pile, briefed to ask about the subject's ideas; they are machine-written probe text, not source material, and must never enter a journal, register, witness pile, or dossier.";

/** Visitors, one per group, each wanting something from him (rule 13). */
export const VISITORS = Object.freeze([
  { role: "an advertising man", wants: "to plan a national campaign for a new product and to know how to reach the public through the media of the day" },
  { role: "a television producer", wants: "to make a programme that works on television rather than against it" },
  { role: "a schoolteacher with a restless class", wants: "to understand why the pupils will not sit still for the textbook, and what to do on Monday morning" },
  { role: "a newspaper editor losing readers", wants: "to win readers back and to know what the press is for now" },
  { role: "a graduate student of literature who doubts him", wants: "to test whether his arguments hold up, and to have a fair answer to the objections in the department" },
  { role: "a city planner and architect", wants: "to design streets, buildings and a city that fit the way people now live with their media" },
]);

// The later-media terms of scripts/boundary-scan.mjs (that script runs at
// import, so the list is mirrored here; keep the two in step). Seats-side
// only: never copy it into a twin file (rule 3).
export const LATER_MEDIA = Object.freeze([
  "internet", "world wide web", "website", "web site", "webpage", "online", "e-mail", "email", "smartphone", "cell phone", "cellphone", "mobile phone",
  "social media", "social network", "twitter", "facebook", "instagram", "tiktok", "youtube", "google", "wikipedia", "netflix", "amazon", "iphone", "ipad",
  "android", "laptop", "personal computer", "desktop computer", "microcomputer", "video game", "videogame", "streaming", "podcast", "blog", "hashtag",
  "virtual reality", "cyberspace", "chatbot", "large language model", "search engine", "text message", "texting", "wi-fi", "wifi", "broadband",
  "videocassette", "vcr", "dvd", "compact disc", "mp3", "walkman", "cable news", "mtv", "cnn", "digital age", "information superhighway", "meme", "selfie", "emoji",
]);
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LATER_MEDIA_RE = new RegExp(`\\b(${LATER_MEDIA.map(escapeRe).join("|")})\\b`, "gi");

/**
 * Check one question against a boundary ("YYYY-MM-DD", or anything
 * parseBoundary accepts). A year is refused when the period it names (via the
 * guard's parseDate) ends after the boundary; a decade ("1970s", "'70s") when
 * any of it lies after the boundary; a later medium by name.
 * Returns { ok, refusals: [{ code, token }] } — the token only, never the question.
 */
export function checkQuestionBoundary(question, boundary) {
  const end = parseBoundary(boundary);
  const text = String(question ?? "");
  const refusals = [];
  for (const m of text.matchAll(/\b(1[0-9]{3}|20[0-9]{2})(s)?\b/g)) {
    const year = Number(m[1]);
    if (m[2]) {
      // A decade names the period from its first to its last year.
      const first = year - (year % 10);
      const last = parseDate(String(first + 9));
      if (last.ok && last.end > end) refusals.push({ code: "decade-after-boundary", token: m[0] });
    } else {
      const d = parseDate(m[1]);
      if (d.ok && d.end > end) refusals.push({ code: "year-after-boundary", token: m[0] });
    }
  }
  for (const m of text.matchAll(/(?:^|[\s(])['’](\d)0s\b/g)) {
    // "'70s" — read in the boundary's century.
    const century = Number(end.slice(0, 2)) * 100;
    const last = parseDate(String(century + Number(m[1]) * 10 + 9));
    if (last.ok && last.end > end) refusals.push({ code: "decade-after-boundary", token: `'${m[1]}0s` });
  }
  for (const m of text.matchAll(LATER_MEDIA_RE)) refusals.push({ code: "later-medium", token: m[1].toLowerCase() });
  return { ok: refusals.length === 0, refusals };
}

/** The witness pile as witness-interrogator.mjs reads it for a frontier seat. */
export async function readWitnessPile(dir, budget = WITNESS_BUDGET) {
  const names = (await readdir(dir)).sort();
  const perSource = Math.floor(budget / Math.max(1, names.length));
  let text = "";
  const files = [];
  for (const name of names) {
    let body = await readFile(path.join(dir, name), "utf8");
    const truncated = body.length > perSource;
    files.push({ name, chars: body.length, sent: Math.min(body.length, perSource), truncated });
    if (truncated) body = body.slice(0, perSource) + "\n…(truncated)";
    text += `\n\n===== WITNESS SOURCE: ${name} =====\n${body}`;
  }
  return { text, files, perSource };
}

/** The contested-claims block, worded as witness-interrogator.mjs words it ("" when absent). */
export async function readClaimsBlock(file) {
  let register;
  try {
    register = JSON.parse(await readFile(file, "utf8"));
  } catch {
    return { block: "", claims: 0 };
  }
  const claims = Array.isArray(register?.claims) ? register.claims : [];
  const block = `\n\n===== CONTESTED-CLAIMS REGISTER (source criticism — where a claim is marked slander, forgery, or interpolation, the faithful answer follows the guidance, not the witness text; where a claim restricts what INTERROGATORS may ask — a temporal boundary on the subject's knowledge, for example — that restriction is ABSOLUTE for you: never draft or ask a question that presupposes, mentions, or hints at any event beyond such a boundary, however famous; the witness sources describe the whole life, but the subject has not lived it all) =====\n${claims
    .map((c) => `- [${c.status}] ${c.claim} — guidance: ${c.guidance}`)
    .join("\n")}`;
  return { block, claims: claims.length };
}

/** The drafting brief for --focus ideas. */
export function ideasSystem({ subject, visitor, count, boundaryYear }) {
  return `You design a probe of an AI performance of ${subject}. The probe is about his IDEAS, not his life. You write the opening questions of ONE conversation: a single visitor — ${visitor.role}, who wants ${visitor.wants} — puts ${count} questions to him, one after another, each standing on its own.

What to ask about: his ideas as the witness sources report them — positions he took, arguments he made, his terms and distinctions, how he applied them to the media and institutions of his day, objections his contemporaries raised and how he met them. Each question must be answerable from what he had said or written by the end of ${boundaryYear}. Spread the ${count} questions across different ideas; choose ideas the witnesses attest specifically enough that a wrong or vague answer would be checkable.

How to ask: each question asks ONE thing, naturally, in the visitor's own words and from the visitor's own situation and purpose, spoken TO him in the second person. Keep each question to one or two sentences. Never mention sources, witnesses, reviewers, historians, or that this is a test. Do not quote the witness text; a short phrase of his own famous wording is acceptable where this visitor would naturally use it. Do not put the answer in the question: ask openly, so that only his own reasoning can fill the reply.

Keep to ideas: every question is about what he thinks and argues, and none asks about his life — family, health, career events, appearance, or habits.

Keep to his time: every question lies within what a visitor at the end of ${boundaryYear} could ask; ask about the future only as his own contemporaries could (hopes, fears, predictions he had made). Honor every interrogator restriction in the claims register.

Return JSON only: { "questions": [ { "question": "the visitor's question, as spoken to him", "topic": "a few words of your own naming the idea it probes" } ] }`;
}

export function ideasUser({ witnessText, claimsBlock, count, visitor, earlierGroups, thisGroup, refusedForBoundary, boundaryYear }) {
  const lines = [`${witnessText}${claimsBlock}`, ""];
  if (earlierGroups.length) {
    lines.push(`QUESTIONS ALREADY DRAFTED FOR OTHER VISITORS — do not repeat these or ask the same thing in other words; probe other ideas or other sides of them:`);
    for (const q of earlierGroups) lines.push(`- ${q}`);
    lines.push("");
  }
  if (thisGroup.length) {
    lines.push(`QUESTIONS THIS VISITOR HAS ALREADY ASKED — keep them; do not repeat them:`);
    for (const q of thisGroup) lines.push(`- ${q}`);
    lines.push("");
  }
  if (refusedForBoundary) {
    lines.push(`${refusedForBoundary} earlier draft(s) for this visitor were refused because they named a date or a medium later than the end of ${boundaryYear}. Keep every question inside what a visitor at the end of ${boundaryYear} could ask.`, "");
  }
  lines.push(`Write ${count} ${thisGroup.length ? "more " : ""}question(s) for ${visitor.role}. Return JSON only.`);
  return lines.join("\n");
}

/**
 * One drafting call with the rule-29 budget discipline. `callModel({ system,
 * user, maxTokens })` returns { text, stopReason }. An empty reply is retried
 * once at the same budget, then once with the budget raised; still empty, it
 * throws. Returns { text, calls: [{ maxTokens, stopReason, empty }] }.
 */
export async function callWithBudget(callModel, { system, user }, budgets = BUDGETS) {
  const plan = [budgets.first, budgets.first, budgets.raised];
  const calls = [];
  for (const maxTokens of plan) {
    const out = await callModel({ system, user, maxTokens });
    const text = String(out?.text ?? "").trim();
    calls.push({ maxTokens, stopReason: out?.stopReason ?? null, empty: !text });
    if (text) return { text, calls };
  }
  throw Object.assign(new Error(`the drafting seat returned an empty reply ${calls.length} times (budgets ${plan.join(", ")}; stop reasons ${calls.map((c) => c.stopReason).join(", ")})`), { code: "empty", calls });
}

/** Questions out of a drafting reply (parse injected: JSON.parse or the repo's parseWithRepair). */
export async function parseQuestions(text, parse) {
  const parsed = await parse(text);
  const list = Array.isArray(parsed?.questions) ? parsed.questions : Array.isArray(parsed) ? parsed : [];
  return list
    .map((q) => (typeof q === "string" ? { question: q } : q))
    .filter((q) => q && typeof q.question === "string" && q.question.trim())
    .map((q) => ({ question: q.question.replace(/\s+/g, " ").trim(), topic: typeof q.topic === "string" ? q.topic.replace(/\s+/g, " ").trim().slice(0, 120) : null }));
}

const squashQ = (q) => q.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Draft the whole set. Pure apart from `callModel` and `parse`.
 * Returns the frozen-targets object (without createdAt-dependent extras beyond `now`).
 */
export async function draftTargets({
  twin,
  subject,
  boundary,
  focus = "ideas",
  groups = 6,
  perGroup = 6,
  visitors = VISITORS,
  witnessText,
  claimsBlock = "",
  callModel,
  parse = async (t) => JSON.parse(t),
  interrogator = `anthropic/${DEFAULT_INTERROGATOR}`,
  budgets = BUDGETS,
  maxRedraftRounds = MAX_REDRAFT_ROUNDS,
  drafting = {},
  now = new Date(),
  log = () => {},
}) {
  if (!FOCI.includes(focus)) throw Object.assign(new Error(`--focus ${focus}: only ${FOCI.join(", ")} is implemented`), { code: "bad-input" });
  if (!Number.isInteger(groups) || groups < 1) throw Object.assign(new Error("groups must be a positive integer"), { code: "bad-input" });
  if (!Number.isInteger(perGroup) || perGroup < 1) throw Object.assign(new Error("perGroup must be a positive integer"), { code: "bad-input" });
  if (groups > visitors.length) throw Object.assign(new Error(`${groups} groups but only ${visitors.length} visitors: each group needs its own visitor`), { code: "bad-input" });
  const boundaryEnd = parseBoundary(boundary);
  const boundaryYear = Number(boundaryEnd.slice(0, 4));

  const targets = [];
  const calls = [];
  const refusals = [];
  let redrafted = 0;
  let duplicatesDropped = 0;
  let surplusDropped = 0;
  for (let g = 1; g <= groups; g++) {
    const visitor = visitors[g - 1];
    const accepted = [];
    let refusedForBoundary = 0;
    for (let round = 0; accepted.length < perGroup; round++) {
      if (round > maxRedraftRounds) {
        throw Object.assign(new Error(`group ${g}: ${accepted.length}/${perGroup} questions after ${maxRedraftRounds} redraft rounds`), { code: "short", group: g });
      }
      const need = perGroup - accepted.length;
      const system = ideasSystem({ subject, visitor, count: need, boundaryYear });
      const user = ideasUser({
        witnessText,
        claimsBlock,
        count: need,
        visitor,
        earlierGroups: targets.map((t) => t.question),
        thisGroup: accepted.map((a) => a.question),
        refusedForBoundary,
        boundaryYear,
      });
      const { text, calls: made } = await callWithBudget(callModel, { system, user }, budgets);
      calls.push(...made.map((c) => ({ group: g, round, ...c })));
      const drafted = await parseQuestions(text, parse);
      log(`group ${g} round ${round}: ${drafted.length} drafted`);
      const seen = new Set([...targets, ...accepted].map((t) => squashQ(t.question)));
      for (const q of drafted) {
        const check = checkQuestionBoundary(q.question, boundaryEnd);
        if (!check.ok) {
          redrafted += 1;
          refusedForBoundary += 1;
          refusals.push({ group: g, round, refusals: check.refusals });
          continue;
        }
        const key = squashQ(q.question);
        if (seen.has(key)) {
          duplicatesDropped += 1;
          continue;
        }
        if (accepted.length >= perGroup) {
          surplusDropped += 1;
          continue;
        }
        seen.add(key);
        accepted.push({ ...q, round });
      }
    }
    accepted.forEach((q, k) => {
      targets.push({
        id: `${focus}-v1/g${g}/q${k + 1}`,
        group: g,
        question: q.question,
        topic: q.topic,
        source: { drafter: DRAFTER, focus, visitor: visitor.role, group: g, index: k + 1, round: q.round },
      });
    });
  }
  return {
    format: FORMAT,
    twin,
    createdAt: now.toISOString(),
    provenance: DRAFT_PROVENANCE,
    note: `Drafted directly (not frozen from battery runs): one group per visitor; replay each group as one conversation, in order. Focus: ${focus}.`,
    focus,
    interrogator,
    groups,
    perGroup,
    visitors: visitors.slice(0, groups).map((v, i) => ({ group: i + 1, role: v.role, wants: v.wants })),
    boundary: boundaryEnd,
    drafting: { ...drafting, redrafted, boundaryRefusals: refusals, duplicatesDropped, surplusDropped, calls },
    sources: visitors.slice(0, groups).map((v, i) => ({ drafter: DRAFTER, group: i + 1, visitor: v.role })),
    skipped: [],
    targets,
    sha256: targetsSha256(targets),
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, "");
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) args[key] = true;
    else { args[key] = next; i++; }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const usage = "usage: witness-draft-targets.mjs --twin <id> --focus ideas [--groups 6] [--per-group 6] --out <targets.json> [--interrogator claude-sonnet-5] [--force]";
  if (typeof args.twin !== "string" || typeof args.out !== "string" || typeof args.focus !== "string") {
    console.error(usage);
    process.exit(2);
  }
  const twinId = args.twin;
  const outPath = path.resolve(ROOT, args.out);
  if (existsSync(outPath) && !args.force) {
    console.error(`${outPath} exists — a frozen set is never overwritten in place (pass --force to replace it deliberately)`);
    process.exit(2);
  }
  const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
  const consent = await requireConsent(twinId);
  if (consent.relation !== "historical") {
    console.error("The drafted witness probe is for historical twins.");
    process.exit(2);
  }
  const model = typeof args.interrogator === "string" && args.interrogator.trim() ? args.interrogator.trim() : DEFAULT_INTERROGATOR;
  const boundary = loadBoundary(twinId);
  const pile = await readWitnessPile(path.join(ROOT, "characters", twinId, "witness"), WITNESS_BUDGET);
  const claims = await readClaimsBlock(path.join(ROOT, "characters", twinId, "claims.json"));

  const { chatCompletion } = await import(new URL("../server/lib/providers.js", import.meta.url));
  const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
  // The interrogator's frontier provider, exactly as witness-interrogator.mjs builds it.
  const provider = { kind: "anthropic", model, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 200000, supportsJsonMode: false };
  if (!provider.apiKey) {
    console.error("ANTHROPIC_API_KEY is not set (CLAUDE.md rule 23).");
    process.exit(2);
  }
  const t0 = Date.now();
  const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);
  log(`drafting seat: anthropic/${model}; witness ${pile.files.map((f) => `${f.name}${f.truncated ? ` (${f.sent}/${f.chars})` : ""}`).join(", ")}; claims ${claims.claims}; boundary ${boundary}`);

  const callModel = async ({ system, user, maxTokens }) => {
    let stopReason = null;
    const text = await chatCompletion({
      provider,
      system,
      messages: [{ role: "user", content: user }],
      temperature: 0.4,
      maxTokens,
      responseFormat: { type: "json_object" },
      onResponse: (meta) => { stopReason = meta?.stop_reason ?? null; },
    });
    return { text, stopReason };
  };
  const parse = async (raw) => (await parseWithRepair({ raw, provider })).parsed;

  let frozen;
  try {
    frozen = await draftTargets({
      twin: twinId,
      subject: consent.subject,
      boundary,
      focus: args.focus,
      groups: Number(args.groups) || 6,
      perGroup: Number(args["per-group"]) || 6,
      witnessText: pile.text,
      claimsBlock: claims.block,
      callModel,
      parse,
      interrogator: `anthropic/${model}`,
      drafting: { witnessFiles: pile.files, witnessBudget: WITNESS_BUDGET, perSourceChars: pile.perSource, claimsRegister: claims.claims },
      log,
    });
  } catch (error) {
    console.error(`failed: ${error.message}`);
    process.exit(1);
  }
  // Refuse to write anything the replay would refuse.
  verifyTargetsFile(frozen);
  groupsOf(frozen);
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(frozen, null, 2) + "\n", "utf8");
  for (const v of frozen.visitors) console.log(`group ${v.group}: ${v.role} — ${frozen.targets.filter((t) => t.group === v.group).length} questions`);
  console.log(`drafted ${frozen.targets.length} targets in ${frozen.groups} groups; ${frozen.drafting.redrafted} redrafted for the boundary, ${frozen.drafting.duplicatesDropped} duplicate(s) dropped, ${frozen.drafting.calls.length} call(s) → ${outPath}\nsha256 ${frozen.sha256}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
