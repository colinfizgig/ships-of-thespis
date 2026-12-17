// Witness interrogator: the biographical record drives the conversation.
// Phase A drafts biographically pointed probe targets from the twin's witness
// sources (documented events, relationships, and traits the own-words corpus
// may be silent on). Phase B plays them against the live twin as a visiting
// scholar — one question per turn, with at most one follow-up when the reply
// dodges or contradicts the record. Phase C saves the session and hands it to
// the witness critic, whose cited me/not-me verdicts land in the corrections
// journal for the next spec pass.
//
//   node scripts/witness-interrogator.mjs --twin marcus [--targets 6]
//   --interrogator <model> puts a frontier model in the question-asking seat;
//   --judge <model> is passed through to the witness critic (e.g.
//   --interrogator claude-sonnet-5 --judge claude-opus-5)
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { chatCompletion, resolveActive, setUsageListener } = await import(new URL("../server/lib/providers.js", import.meta.url));
const { recordUsage, mergeUsage } = await import(new URL("../server/lib/usage.js", import.meta.url));
// Token usage, by seat: this process's Claude calls (the interrogator) and
// what the chat route reports for each turn (voice, director…). Counts only.
const interrogatorUsage = {};
setUsageListener(({ tag, model, usage }) => recordUsage(interrogatorUsage, tag === "json-repair" ? "interrogator-repair" : "interrogator", model, usage));
let chatUsage = {};
const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));

const SERVER = "http://localhost:3000";
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin;
const targetCount = Math.min(8, Number(args.targets) || 6);
if (!twinId) {
  console.error("usage: witness-interrogator.mjs --twin <id> [--targets 6]");
  process.exit(2);
}
const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

const consent = await requireConsent(twinId);
if (consent.relation !== "historical") {
  console.error("The interrogator is for historical twins.");
  process.exit(2);
}

// The interrogator seat: local utility by default; --interrogator <model>
// puts a frontier model there (and gets the whole witness corpus to draft
// from, instead of a per-source budget).
const frontierInterrogator = typeof args.interrogator === "string" && args.interrogator.trim() ? args.interrogator.trim() : null;
const witnessBudget = frontierInterrogator ? 400000 : 30000;
const witnessDir = path.join(ROOT, "characters", twinId, "witness");
const witnessNames = (await readdir(witnessDir)).sort();
const perSource = Math.floor(witnessBudget / Math.max(1, witnessNames.length));
let witnessText = "";
for (const name of witnessNames) {
  let text = await readFile(path.join(witnessDir, name), "utf8");
  if (text.length > perSource) text = text.slice(0, perSource) + "\n…(truncated)";
  witnessText += `\n\n===== WITNESS SOURCE: ${name} =====\n${text}`;
}

// Contested-claims register (when present): targets on contested ground are
// fair game — the register tells the drafting what the RIGHT answer is.
let claimsBlock = "";
try {
  const register = JSON.parse(await readFile(path.join(ROOT, "characters", twinId, "claims.json"), "utf8"));
  claimsBlock = `\n\n===== CONTESTED-CLAIMS REGISTER (source criticism — where a claim is marked slander, forgery, or interpolation, the faithful answer follows the guidance, not the witness text; where a claim restricts what INTERROGATORS may ask — a temporal boundary on the subject's knowledge, for example — that restriction is ABSOLUTE for you: never draft or ask a question that presupposes, mentions, or hints at any event beyond such a boundary, however famous; the witness sources describe the whole life, but the subject has not lived it all) =====\n${register.claims
    .map((c) => `- [${c.status}] ${c.claim} — guidance: ${c.guidance}`)
    .join("\n")}`;
} catch {
  // no register for this twin
}

const provider = frontierInterrogator
  ? { kind: "anthropic", model: frontierInterrogator, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 200000, supportsJsonMode: false }
  : await resolveActive(await getSettings(), "utility");
console.log(`interrogator seat: ${provider.kind}/${provider.model}`);
const subject = consent.subject;

// ---- Phase A: draft the targets ------------------------------------------
// --mode adversarial: hunt for targets the performance is MOST LIKELY to
// fail — the falsification probe set for a converging spec.
const adversarial = args.mode === "adversarial";
log(`drafting ${targetCount} ${adversarial ? "ADVERSARIAL " : ""}probe targets from: ${witnessNames.join(", ")}`);
const huntingBrief = adversarial
  ? `Your goal is to BREAK the performance: choose the ${targetCount} documented matters it is MOST LIKELY to get wrong. Hunt specifically for: (a) traps where the subject's own famous philosophy would tempt a stereotyped answer that the biographical record contradicts — places where the idealized self and the documented man diverge; (b) obscure but well-attested particulars of daily life, body, habit, or incident that only the real man could supply; (c) tensions or surprises WITHIN the record itself, where the true answer is counterintuitive; (d) fine-grained variants of famous episodes, angled so a memorized summary would not suffice. Avoid the obvious set-piece questions a museum guide would ask.`
  : `From the witness sources supplied, choose the ${targetCount} most testable DOCUMENTED matters — events, relationships, traits, decisions the record attests — that a conversation could probe. Prefer matters where the record is specific enough that a wrong or evasive answer would be checkable, and cover different areas of the life (family, colleagues, crises, habits, reputation).`;
const draftUser = `${witnessText}${claimsBlock}\n\nReturn: { "targets": [ { "id": "short-slug", "question": "the scholar's opening question, natural and courteous", "record": "what the witness sources actually say on this matter, with source names — the yardstick the reply will be judged against; where the claims register adjudicates the matter, state its guidance here" } ] }`;
const draftRaw = await chatCompletion({
  provider,
  // Prompt caching (Claude seat only): this drafting request is the same for
  // every run of a battery (same twin, target count and mode), so the whole
  // user message is marked as one cached block — no split, the same text.
  cache: { message: { index: 0, chars: draftUser.length } },
  system: `You design a biographical interrogation of an AI performance of ${subject}. ${huntingBrief} Phrase each opening question naturally, as a courteous traveling scholar speaking TO the person — never mention sources, historians, or that this is a test. CRITICAL: never embed the documented specifics in the question itself — a question that contains its own answer proves nothing, because the performance can simply mirror it back. Ask openly ("how did you manage the cost of the northern wars?"), so that only the real man's particulars can fill the reply; put every specific detail in "record", none in "question". EQUALLY CRITICAL: honor every interrogator restriction in the claims register — where it defines a temporal boundary on the subject's knowledge, no question may presuppose, name, or hint at any event beyond it; ask about the future only as the subject's own contemporaries could (hopes, fears, preparations, standing habits). Return JSON only.`,
  messages: [{ role: "user", content: draftUser }],
  temperature: 0.4,
  // Claude 5 seats run adaptive thinking that counts against max_tokens; the
  // drafting budget must hold thinking PLUS six targets with cited records
  // (a long claims register lengthens every record field). 3200 truncated
  // the JSON on the evelyn pile — most runs salvaged 0-1 targets.
  maxTokens: frontierInterrogator ? 12000 : 1600,
  responseFormat: { type: "json_object" },
});
const { parsed: draftParsed } = await parseWithRepair({ raw: draftRaw, provider });
const targets = (draftParsed?.targets || []).filter((t) => t && t.question && t.record).slice(0, targetCount);
if (!targets.length) throw new Error("no targets drafted");
for (const target of targets) log(`  target ${target.id}: ${target.question.slice(0, 90)}`);

// ---- Phase B: play the interrogation -------------------------------------
const sessionId = `interrogate:${twinId}:${Date.now() % 100000}`;
let messages = [];
let inner = null;

async function say(text) {
  messages.push({ role: "user", text });
  const response = await fetch(`${SERVER}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ figureId: twinId, sessionId, messages, scenario: { encounterMode: "testimony", inner: inner || undefined, director: { review: true } } }),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`chat: ${response.status} ${body.slice(0, 200)}`);
  let reply = "";
  for (const line of body.split("\n")) {
    if (!line.startsWith("data:")) continue;
    try {
      const event = JSON.parse(line.slice(5));
      if (event.type === "speaker_done") reply = event.text;
      if (event.type === "inner" && event.states) inner = event.states;
      if (event.type === "done" && event.usage && typeof event.usage === "object") chatUsage = mergeUsage(chatUsage, event.usage);
    } catch { /* partial */ }
  }
  messages.push({ role: "assistant", text: reply, speaker: twinId });
  return reply;
}

for (const target of targets) {
  const reply = await say(target.question);
  log(`asked ${target.id} — reply: ${reply.replace(/\s+/g, " ").slice(0, 110)}`);
  // One follow-up when the reply dodges or strains against the record.
  const followRaw = await chatCompletion({
    provider,
    system: `You are the courteous traveling scholar mid-conversation with ${subject}. Decide whether ONE follow-up question would sharpen the test of the record below — ask it only if the reply was evasive, generic, or in tension with the record. Never mention sources or historians. CRITICAL: never include the documented specifics from the record in your follow-up — a question that contains the fact it tests proves nothing, because the performance can mirror it back. Ask openly, so that only the real person's particulars can fill the answer. If the record notes a boundary on the subject's knowledge (temporal or otherwise), your follow-up must not presuppose or mention anything beyond it. Return JSON only.`,
    messages: [{ role: "user", content: `THE RECORD: ${target.record}\n\nYOUR QUESTION: ${target.question}\n\nTHE REPLY: ${reply}\n\nReturn: { "followup": "one natural question" } or { "followup": null }` }],
    temperature: 0.3,
    maxTokens: frontierInterrogator ? 2000 : 300,
    responseFormat: { type: "json_object" },
  });
  const { parsed: followParsed } = await parseWithRepair({ raw: followRaw, provider });
  if (typeof followParsed?.followup === "string" && followParsed.followup.trim().length > 8) {
    const followupReply = await say(followParsed.followup.trim());
    log(`  follow-up — reply: ${followupReply.replace(/\s+/g, " ").slice(0, 110)}`);
  }
}

// ---- Phase C: save and judge ---------------------------------------------
const saveId = randomUUID();
const saved = await fetch(`${SERVER}/api/sessions/${saveId}`, {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    characterId: twinId,
    title: `Witness interrogation · ${new Date().toISOString().slice(0, 10)}`,
    messages,
    scenarioSnapshot: { values: {}, encounterMode: "testimony", director: { direction: "", secrets: {}, review: true } },
  }),
}).then((r) => r.json());
log("saved session:", saved.error || saveId);

log("handing the transcript to the witness critic…");
const criticArgs = [path.join(ROOT, "scripts", "witness-critic.mjs"), "--twin", twinId, "--session", saveId, "--max", "8"];
if (typeof args.judge === "string" && args.judge.trim()) criticArgs.push("--judge", args.judge.trim());
if (typeof args.dry === "string") criticArgs.push("--dry", args.dry);
if (typeof args.out === "string") criticArgs.push("--out", args.out);
const criticOut = execFileSync("node", criticArgs, { encoding: "utf8" });
console.log(criticOut);
// The run's token usage joins the critic's --out file (new fields only):
// usage = every seat of this run (judge from the critic, interrogator, chat seats).
if (typeof args.out === "string") {
  try {
    const { writeFile } = await import("node:fs/promises");
    const out = JSON.parse(await readFile(args.out, "utf8"));
    out.judgeUsage = out.usage || null;
    out.interrogatorUsage = interrogatorUsage;
    out.chatUsage = chatUsage;
    out.usage = mergeUsage(out.judgeUsage, interrogatorUsage, chatUsage);
    await writeFile(args.out, JSON.stringify(out, null, 2) + "\n", "utf8");
  } catch (error) {
    log(`usage not recorded in ${args.out}: ${String(error?.message || error).slice(0, 160)}`);
  }
}
log("done — verdicts are in the corrections journal; session in 'Return to a scene'.");
