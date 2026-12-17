// Replay a frozen witness probe set against the live twin (CLAUDE.md rule 31).
//
// Each group of a frozen targets file (scripts/witness-freeze-targets.mjs) is
// asked as ONE fresh conversation through the public chat route, in the
// interrogator's Phase B request shape (testimony encounter, director review
// on, an interrogate:<twin>:<n> chat session id, SSE read for speaker_done) —
// but the questions are the frozen ones, in order, with NO follow-ups and no
// interrogator model at all. The session is saved the way the interrogator
// saves it, then the witness critic judges it the way Phase C does, always
// with --dry 1 (verdicts are measurement; nothing is filed to the journal).
//
//   node scripts/witness-replay.mjs --twin <id> --targets-file <targets.json>
//     [--judge claude-opus-5] [--no-judge] [--groups 1,2] [--out-dir <dir>]
//
// Verdict mapping. With no follow-ups the saved session alternates visitor /
// twin strictly, so the critic's "reply N" (1-based over the twin's replies)
// IS frozen question N of the group. The mapping is used only when the
// critic's own reply count equals the number of questions asked; otherwise
// the group's verdicts are kept with the critic's reply locator, unmapped.
// Each mapped verdict also records whether its quoted words occur in the
// reply it was mapped to.
//
// A failed group is recorded with its error / stderr tail, never dropped.
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyTargetsFile, groupsOf } from "./witness-freeze-targets.mjs";
import { mergeUsage } from "../server/lib/usage.js";
import { promptCacheFromEnv } from "../server/lib/prompt-cache.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = "http://localhost:3000";

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, "");
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) args[key] = true;
    else { args[key] = next; i++; }
  }
  return args;
}

const squash = (s) => String(s ?? "").toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();

/** Strip quote marks and ellipses a judge wraps around a quotation, then test containment. */
export function quoteInReply(quote, reply) {
  const q = squash(quote).replace(/^["'\s.…]+|["'\s.…]+$/g, "");
  if (!q) return false;
  const r = squash(reply);
  // A judge may elide with an ellipsis: every fragment must occur, in order.
  const parts = q.split(/\s*(?:\.\.\.|…)\s*/).filter(Boolean);
  let from = 0;
  for (const part of parts) {
    const at = r.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return true;
}

/** Fold a list of verdict labels into one per-target verdict. */
export function foldVerdict(labels) {
  const set = new Set(labels);
  if (!set.size) return null;
  if (set.size > 1) return "mixed";
  return [...set][0];
}

/**
 * Map the critic's verdicts onto frozen targets.
 * targets: the group's frozen targets, in asking order; replies: the twin's
 * reply texts, same order; criticOut: the critic's --out JSON.
 */
export function mapVerdicts(targets, replies, criticOut) {
  const verdicts = Array.isArray(criticOut?.verdicts) ? criticOut.verdicts : [];
  const counts = { veryHim: verdicts.filter((v) => v.verdict === "very-him").length, notHim: verdicts.filter((v) => v.verdict === "not-him").length };
  const mappable = Number(criticOut?.replies) === targets.length && replies.length === targets.length;
  const perTarget = {};
  const unmapped = [];
  if (mappable) for (const t of targets) perTarget[t.id] = [];
  for (const v of verdicts) {
    const n = Number(v.reply);
    const locator = { reply: v.reply, verdict: v.verdict, quote: v.quote };
    if (!mappable || !Number.isInteger(n) || n < 1 || n > targets.length) {
      unmapped.push(locator);
      continue;
    }
    perTarget[targets[n - 1].id].push({ verdict: v.verdict, reply: n, quoteInReply: quoteInReply(v.quote, replies[n - 1]) });
  }
  const note = mappable
    ? unmapped.length
      ? `${unmapped.length} verdict(s) named a reply outside 1..${targets.length}; kept unmapped`
      : "critic reply N = frozen question N (no follow-ups; strict alternation)"
    : `critic judged ${criticOut?.replies} replies for ${targets.length} questions asked (${replies.length} replies collected); verdicts kept by the critic's reply locator, not mapped`;
  return { mapped: mappable, note, counts, perTarget, unmapped };
}

/** Per-target table entries for summary.json. */
export function targetEntries(targets, { status, perTarget }) {
  const out = {};
  for (const t of targets) {
    const verdicts = perTarget?.[t.id] || [];
    out[t.id] = { group: t.group, status, verdict: status === "judged" ? foldVerdict(verdicts.map((v) => v.verdict)) : null, verdicts };
  }
  return out;
}

/**
 * Which kind of in-prompt text each traced sentence came from, read off the
 * route's attribution event (spans whose sources the route marked inPrompt —
 * server/lib/passage-recall.js markInPrompt) and the keys of the passages
 * recalled that turn (the `recalled` event's passage items). Per marked
 * sentence, one class, in this order of precedence:
 *   passage             — an in-prompt source whose key is a passage recalled this turn;
 *   quote               — a dossier quotation (key quote:N), i.e. an always-compiled quote;
 *   evidence            — a dossier evidence quotation (key evidence:N), recalled as evidence;
 *   quoteOrEvidenceText — a journal source not recalled this turn, matched by text to a
 *                         compiled quote or an evidence quote that duplicates journal text.
 * Approximate where the event carries no ranges: a journal source recalled this
 * turn counts as a passage even if its match lies outside the recalled window.
 * Returns counts only, or null when the event carries no spans.
 */
export function traceSources(attribution, passageKeys) {
  if (!attribution || !Array.isArray(attribution.spans)) return null;
  const keys = passageKeys instanceof Set ? passageKeys : new Set(passageKeys || []);
  const RANK = ["passage", "quote", "evidence", "quoteOrEvidenceText"];
  const bySentence = new Map();
  for (const span of attribution.spans) {
    if (!span || (span.tier !== "own" && span.tier !== "near")) continue;
    const sk = span.sentence ? `${span.sentence.start}:${span.sentence.end}` : `${span.start}:${span.end}`;
    let best = bySentence.has(sk) ? bySentence.get(sk) : null;
    for (const src of span.sources || []) {
      if (!src || src.kind === "spec" || !src.inPrompt) continue;
      const key = String(src.key || "");
      const cls = keys.has(key) ? "passage" : key.startsWith("quote:") ? "quote" : key.startsWith("evidence:") ? "evidence" : "quoteOrEvidenceText";
      if (best === null || RANK.indexOf(cls) < RANK.indexOf(best)) best = cls;
    }
    bySentence.set(sk, best);
  }
  const out = { marked: bySentence.size, passage: 0, quote: 0, evidence: 0, quoteOrEvidenceText: 0 };
  for (const cls of bySentence.values()) if (cls) out[cls] += 1;
  return out;
}

export function tail(text, lines = 6, chars = 600) {
  return String(text || "").trim().split("\n").filter(Boolean).slice(-lines).join(" | ").slice(-chars);
}

// ---- the live path ---------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const twinId = typeof args.twin === "string" ? args.twin : null;
  const targetsFile = typeof args["targets-file"] === "string" ? path.resolve(ROOT, args["targets-file"]) : null;
  if (!twinId || !targetsFile) {
    console.error("usage: witness-replay.mjs --twin <id> --targets-file <targets.json> [--judge claude-opus-5] [--no-judge] [--groups 1,2] [--out-dir <dir>]");
    process.exit(2);
  }

  // Refuse before anything else touches the twin or the network.
  let frozen;
  let sha;
  try {
    frozen = JSON.parse(await readFile(targetsFile, "utf8"));
    sha = verifyTargetsFile(frozen);
  } catch (error) {
    console.error(`refused: ${error.message}`);
    process.exit(1);
  }
  if (frozen.twin !== twinId) {
    console.error(`refused: ${targetsFile} was frozen for ${frozen.twin}, not ${twinId}`);
    process.exit(1);
  }
  let groups = groupsOf(frozen);
  if (typeof args.groups === "string") {
    const wanted = args.groups.split(",").map((s) => Number(s.trim())).filter(Number.isInteger);
    const missing = wanted.filter((g) => !groups.some((x) => x.group === g));
    if (missing.length) {
      console.error(`refused: --groups ${missing.join(",")} not in the frozen set (groups ${groups.map((g) => g.group).join(",")})`);
      process.exit(1);
    }
    groups = groups.filter((g) => wanted.includes(g.group));
  }
  const noJudge = args["no-judge"] === true || args["no-judge"] === "1" || args["no-judge"] === "true";
  const judgeModel = noJudge ? null : typeof args.judge === "string" && args.judge.trim() ? args.judge.trim() : "claude-opus-5";

  const t0 = Date.now();
  const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

  const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
  const consent = await requireConsent(twinId);
  if (consent.relation !== "historical") {
    console.error("The witness replay is for historical twins.");
    process.exit(2);
  }

  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const outDir = typeof args["out-dir"] === "string" ? path.resolve(ROOT, args["out-dir"]) : path.join(ROOT, "data", "eval", twinId, `replay-${stamp}`);
  await mkdir(outDir, { recursive: true });
  log(`replay: ${groups.length} groups, ${groups.reduce((n, g) => n + g.targets.length, 0)} frozen questions (sha256 ${sha.slice(0, 12)}…) → ${outDir}`);

  // Spec version, voice model, embedder, and the warm-up — as witness-battery.mjs.
  // The seats resolve with the server's own rule (scripts/lib/run-seats.mjs),
  // not from settings.local.model (wrong for a cloud voice).
  let seats = { voiceModel: null, voice: null, utility: null, utilityFollowsVoice: null };
  let specVersion = null;
  let embedder = "unknown";
  let passageRecall = null;
  try {
    const manifest = JSON.parse(await readFile(path.join(ROOT, "characters", twinId, "manifest.json"), "utf8"));
    specVersion = manifest?.twin?.specVersion || null;
  } catch { /* the summary says null */ }
  try {
    const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
    const settings = await getSettings();
    const { resolveRunSeats, describeSeatLine, warmSeats } = await import(new URL("./lib/run-seats.mjs", import.meta.url));
    seats = await resolveRunSeats(settings);
    log(describeSeatLine(seats));
    try {
      const { resolveEmbedder } = await import(new URL("../server/lib/retrieval.js", import.meta.url));
      embedder = settings?.retrieval?.enabled === false ? "off (settings)" : ((await resolveEmbedder(settings))?.id || "none");
    } catch { /* leave "unknown" */ }
    try {
      const { passageCondition } = await import(new URL("../server/lib/passage-recall.js", import.meta.url));
      passageRecall = passageCondition(settings);
      log(`passage recall: ${passageRecall.enabled ? `on (k ${passageRecall.k}, ${passageRecall.budgetTokens} tokens, floor ${passageRecall.minScore})` : "off"}`);
    } catch { /* the summary says null */ }
    await warmSeats(seats, settings, log);
  } catch (error) {
    log(`  warm-up skipped: ${String(error?.message || error).slice(0, 120)}`);
  }

  const summary = {
    at: new Date().toISOString(),
    twin: twinId,
    targetsFile: path.relative(ROOT, targetsFile).split(path.sep).join("/"),
    targetsSha256: sha,
    specVersion,
    ...seats,
    embedder,
    passageRecall,
    judge: noJudge ? null : `anthropic/${judgeModel}`,
    judgeRequested: judgeModel,
    groupsReplayed: groups.map((g) => g.group),
    // scriptSeats: this process's condition (the judge it spawns inherits the
    // env); voice: what the chat route reports in its done event.
    promptCache: { scriptSeats: promptCacheFromEnv(), voice: null },
    mappingRule: "critic reply N = frozen question N of the group, used only when the critic's reply count equals the questions asked",
    groups: [],
    targets: {},
    totals: null,
  };
  const writeSummary = async () => {
    const judged = Object.values(summary.targets).filter((t) => t.status === "judged");
    summary.totals = {
      groups: summary.groups.length,
      failedGroups: summary.groups.filter((g) => g.error).length,
      replies: summary.groups.reduce((n, g) => n + (g.replies || 0), 0),
      veryHim: summary.groups.reduce((n, g) => n + (g.veryHim || 0), 0),
      notHim: summary.groups.reduce((n, g) => n + (g.notHim || 0), 0),
      targetsJudged: judged.length,
      targetsWithVerdict: judged.filter((t) => t.verdict).length,
      usage: mergeUsage(...summary.groups.map((g) => g.usage)),
    };
    await writeFile(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");
  };

  for (const { group, targets } of groups) {
    log(`group ${group}: ${targets.length} questions`);
    const entry = { group, questions: targets.length, targetIds: targets.map((t) => t.id) };
    summary.groups.push(entry);
    // ---- Phase B (frozen): one conversation, the questions in order --------
    const sessionId = `interrogate:${twinId}:${Date.now() % 100000}`;
    entry.chatSessionId = sessionId;
    const messages = [];
    let inner = null;
    const replies = [];
    const say = async (text) => {
      messages.push({ role: "user", text });
      const response = await fetch(`${SERVER}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ figureId: twinId, sessionId, messages, scenario: { encounterMode: "testimony", inner: inner || undefined, director: { review: true } } }),
      });
      const body = await response.text();
      if (!response.ok) throw new Error(`chat: ${response.status} ${body.slice(0, 200)}`);
      let reply = "";
      let turnPassages = 0;
      let turnTrace = null;
      let turnAttribution = null;
      const turnPassageKeys = new Set();
      let turnError = null;
      for (const line of body.split("\n")) {
        if (!line.startsWith("data:")) continue;
        try {
          const event = JSON.parse(line.slice(5));
          if (event.type === "speaker_done") reply = event.text;
          if (event.type === "inner" && event.states) inner = event.states;
          // Per reply, counts only: passages recalled, and the route's
          // promptTrace (marked sentences / those traced to text in the prompt).
          if (event.type === "recalled" && event.speaker === twinId && Array.isArray(event.items)) turnPassages += event.items.filter((i) => i?.kind === "passage").length;
          if (event.type === "attribution" && event.speaker === twinId && event.attribution?.promptTrace) turnTrace = event.attribution.promptTrace;
          // For the passage / compiled-quote split of traced sentences (keys and counts only).
          if (event.type === "recalled" && event.speaker === twinId && Array.isArray(event.items)) for (const i of event.items) if (i?.kind === "passage" && typeof i.id === "string") turnPassageKeys.add(i.id);
          if (event.type === "attribution" && event.speaker === twinId && event.attribution?.promptTrace) turnAttribution = event.attribution;
          // What actually spoke, as the route reports it, and any turn that
          // failed (a refusal or a starved budget is otherwise an empty reply).
          if (event.type === "done" && event.provider?.model) entry.voiceObserved = `${event.provider.kind}/${event.provider.model}`;
          // Token usage by seat as the route reports it (counts only), and its prompt-cache condition.
          if (event.type === "done" && event.usage && typeof event.usage === "object") entry.usage = mergeUsage(entry.usage, event.usage);
          if (event.type === "done" && event.promptCache) summary.promptCache.voice = event.promptCache;
          if (event.type === "error" && event.error) turnError = String(event.error).slice(0, 300);
          if (event.type === "error" && event.error) (entry.chatErrors ??= []).push({ question: messages.filter((m) => m.role === "user").length, error: String(event.error).slice(0, 300), ...(event.reason ? { reason: event.reason } : {}) });
        } catch { /* partial */ }
      }
      // A turn that failed (no credit, a refusal, a starved budget) leaves no
      // reply. Stop the group on the route's own reason: sending the empty
      // reply back would only draw "Invalid conversation message" next turn.
      if (!String(reply || "").trim() && turnError) throw new Error(`chat turn failed: ${turnError}`);
      messages.push({ role: "assistant", text: reply, speaker: twinId });
      // One element per reply, in order (null where the route sent no trace).
      if (passageRecall?.enabled) (entry.passagesRecalled ??= []).push(turnPassages);
      (entry.promptTrace ??= []).push(turnTrace ? { marked: Number(turnTrace.marked) || 0, inPrompt: Number(turnTrace.inPrompt) || 0, passages: Number(turnTrace.passages) || 0, quotes: Number(turnTrace.quotes) || 0 } : null);
      // Parallel to promptTrace: which kind of in-prompt text each traced sentence came from.
      (entry.promptTraceSources ??= []).push(turnAttribution ? traceSources(turnAttribution, turnPassageKeys) : null);
      return reply;
    };
    try {
      for (const target of targets) {
        const reply = await say(target.question);
        replies.push(reply);
        log(`  asked ${target.id} — reply: ${String(reply).replace(/\s+/g, " ").slice(0, 110)}`);
      }
    } catch (error) {
      entry.error = `chat failed after ${replies.length}/${targets.length} replies: ${String(error?.message || error).slice(0, 400)}`;
      entry.replies = replies.length;
      Object.assign(summary.targets, targetEntries(targets, { status: "failed" }));
      log(`  → FAILED: ${entry.error}`);
      await writeSummary();
      continue;
    }
    entry.replies = replies.length;
    entry.emptyReplies = replies.filter((r) => !String(r || "").trim()).length;

    // ---- Phase C: save as the interrogator saves, then judge ---------------
    const saveId = randomUUID();
    try {
      const response = await fetch(`${SERVER}/api/sessions/${saveId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: twinId,
          title: `Witness replay · ${new Date().toISOString().slice(0, 10)} · group ${group}`,
          messages,
          scenarioSnapshot: { values: {}, encounterMode: "testimony", director: { direction: "", secrets: {}, review: true } },
        }),
      });
      const saved = await response.json().catch(() => ({}));
      if (!response.ok || saved.error) throw new Error(`save: ${response.status} ${JSON.stringify(saved).slice(0, 200)}`);
      entry.session = saveId;
      log(`  saved session: ${saveId}`);
    } catch (error) {
      entry.error = `session save failed: ${String(error?.message || error).slice(0, 400)}`;
      Object.assign(summary.targets, targetEntries(targets, { status: "failed" }));
      log(`  → FAILED: ${entry.error}`);
      await writeSummary();
      continue;
    }

    if (noJudge) {
      Object.assign(summary.targets, targetEntries(targets, { status: "unjudged" }));
      await writeSummary();
      continue;
    }
    const groupFile = path.join(outDir, `group${group}.json`);
    entry.criticOut = path.relative(ROOT, groupFile).split(path.sep).join("/");
    // The interrogator passes --max 8 over ~12 replies; give the judge room
    // for a verdict on every frozen question.
    entry.maxVerdicts = Math.max(8, targets.length);
    const criticArgs = [path.join(ROOT, "scripts", "witness-critic.mjs"), "--twin", twinId, "--session", saveId, "--max", String(entry.maxVerdicts), "--judge", judgeModel, "--dry", "1", "--out", groupFile];
    try {
      execFileSync("node", criticArgs, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], cwd: ROOT });
      const criticOut = JSON.parse(await readFile(groupFile, "utf8"));
      const mapping = mapVerdicts(targets, replies, criticOut);
      if (criticOut.usage && typeof criticOut.usage === "object") entry.usage = mergeUsage(entry.usage, criticOut.usage);
      entry.judge = criticOut.judge;
      entry.criticReplies = criticOut.replies;
      entry.veryHim = mapping.counts.veryHim;
      entry.notHim = mapping.counts.notHim;
      entry.mapped = mapping.mapped;
      entry.mappingNote = mapping.note;
      if (mapping.unmapped.length) entry.unmappedVerdicts = mapping.unmapped;
      if ((criticOut.verdicts || []).length >= entry.maxVerdicts) entry.capReached = true;
      Object.assign(summary.targets, targetEntries(targets, { status: mapping.mapped ? "judged" : "unmapped", perTarget: mapping.perTarget }));
      log(`  → ${entry.replies} replies, ${entry.veryHim} very-him, ${entry.notHim} not-him${mapping.mapped ? "" : " (UNMAPPED)"}`);
    } catch (error) {
      const stderr = tail(error?.stderr);
      entry.error = `critic failed: ${String(error?.message || error).slice(0, 160)}${stderr ? ` — stderr: ${stderr}` : ""}`;
      Object.assign(summary.targets, targetEntries(targets, { status: "failed" }));
      log(`  → FAILED: ${entry.error.slice(0, 400)}`);
    }
    await writeSummary();
  }
  await writeSummary();

  console.log("\n=== REPLAY SUMMARY ===");
  const t = summary.totals;
  console.log(`${t.groups} groups${t.failedGroups ? ` (${t.failedGroups} failed)` : ""} · ${t.replies} replies · very-him ${t.veryHim} · not-him ${t.notHim} · ${t.targetsWithVerdict}/${t.targetsJudged} judged targets drew a verdict`);
  console.log(`spec ${specVersion} · voice ${summary.voiceModel} · embedder ${embedder} · judge ${summary.judge || "none"}`);
  console.log(`summary: ${path.join(outDir, "summary.json")}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
