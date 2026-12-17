// Witness critic: interrogate a historical twin's performance against the
// biographical record. Reads a saved session's (visitor, reply) turns plus
// the twin's witness sources (third-person biographical texts under
// characters/<id>/witness/), asks the utility model to judge each reply as
// the biographers would, and files confident verdicts into the SAME
// corrections channel the subject's own me/not-me buttons use — so the next
// spec pass reads scholarly verdicts and human verdicts identically.
//
// Honesty rules, enforced in the prompt and the filter below:
//   - a "not-him" verdict requires a citation from the witness text;
//   - silence is not error: where the sources say nothing, no verdict.
//
//   node scripts/witness-critic.mjs --twin marcus --session <sessionId>
//   add --judge claude-opus-5 to put a frontier model in the judge seat
//   (historical twins only — no privacy gate; the key comes from .env)
import "dotenv/config";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { chatCompletion, resolveActive, setUsageListener } = await import(new URL("../server/lib/providers.js", import.meta.url));
const { promptCacheFromEnv, stableLeadChars } = await import(new URL("../server/lib/prompt-cache.js", import.meta.url));
const { recordUsage } = await import(new URL("../server/lib/usage.js", import.meta.url));
// Token usage of this process's Claude calls (the judge, and any JSON repair it needs), by seat.
const usage = {};
setUsageListener(({ tag, model, usage: u }) => recordUsage(usage, tag === "json-repair" ? "judge-repair" : "judge", model, u));
const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { addEntry } = await import(new URL("../server/lib/twin/journal.js", import.meta.url));
const { requireConsent, corpusProtected } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { heldOutIds } = await import(new URL("../server/lib/twin/split.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin;
const sessionId = args.session;
if (!twinId || !sessionId) {
  console.error("usage: witness-critic.mjs --twin <id> --session <sessionId> [--max 6]");
  process.exit(2);
}
const maxVerdicts = Number(args.max) || 6;
// --dry: report verdicts without filing them into the corrections journal
// (battery runs measure; the spec pass reads the battery file instead).
// --out <path>: also write the verdicts as JSON.
const dryRun = "dry" in args || process.argv.includes("--dry");
// A twin whose corpus is in copyright keeps a journal of genuine source text
// only: a judge's verdict (model-written, citing the witness pile) is never
// filed there, with or without --dry. Keyed on the corpus being protected
// (localOnly OR a non-public-domain license), not on localOnly alone, so
// opening cloud seats for the corpus does not open its journal to filing.
let neverFile = false;
const outPath = typeof args.out === "string" ? args.out : null;

const consent = await requireConsent(twinId);
neverFile = corpusProtected(consent);
if (consent.relation !== "historical") {
  console.error("The witness critic is for historical twins; a living subject files their own verdicts.");
  process.exit(2);
}

// The judge seat: local utility by default; --judge <model> puts a frontier
// model there via the first-class anthropic provider. A frontier judge gets
// the ENTIRE witness corpus (its window can hold it); the local judge gets a
// per-source budget so one long text cannot starve the others.
const frontierJudge = typeof args.judge === "string" && args.judge.trim() ? args.judge.trim() : null;
const witnessBudget = frontierJudge ? 400000 : 30000;
const witnessDir = path.join(ROOT, "characters", twinId, "witness");
const witnessNames = (await readdir(witnessDir)).sort();
const perSource = Math.floor(witnessBudget / Math.max(1, witnessNames.length));
let witnessText = "";
for (const name of witnessNames) {
  let text = await readFile(path.join(witnessDir, name), "utf8");
  if (text.length > perSource) text = text.slice(0, perSource) + "\n…(truncated)";
  witnessText += `\n\n===== WITNESS SOURCE: ${name} =====\n${text}`;
}

const session = JSON.parse(await readFile(path.join(ROOT, "data", "sessions", `${sessionId}.json`), "utf8"));
if (session.characterId !== twinId) throw new Error(`session ${sessionId} is a ${session.characterId} session`);
const turns = [];
let lastVisitor = "";
for (const message of session.messages) {
  if (message.role === "user" && !message.kind) lastVisitor = message.text;
  if (message.role === "assistant") turns.push({ visitor: lastVisitor, reply: message.text });
}
console.log(`judging ${turns.length} replies against witnesses: ${witnessNames.join(", ")}`);

// Contested-claims register: source criticism the judge must honor — a
// not-him that contradicts a claim's guidance (e.g. treating slander
// tradition as fact) is wrong even when a witness text asserts it.
let claimsBlock = "";
try {
  const register = JSON.parse(await readFile(path.join(ROOT, "characters", twinId, "claims.json"), "utf8"));
  claimsBlock = `\n\n===== CONTESTED-CLAIMS REGISTER (source criticism — this OVERRIDES the witness texts where they conflict) =====\n${register.claims
    .map((c) => `- [${c.status}] ${c.claim}\n  Sources: ${c.sources}\n  Guidance for judging the performance: ${c.guidance}`)
    .join("\n")}`;
} catch {
  // no register for this twin
}

const provider = frontierJudge
  ? { kind: "anthropic", model: frontierJudge, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 200000, supportsJsonMode: false }
  : await resolveActive(await getSettings(), "utility");
console.log(`judge seat: ${provider.kind}/${provider.model}`);

const system = `You are a panel of biographers judging an AI performance of a real person of history against the biographical record supplied to you. For each numbered reply, decide whether the PERFORMED BEHAVIOR (manner, conduct, attitudes — not merely facts) matches the person the witness sources describe.

Rules, strictly:
- Verdict "not-him" ONLY where the reply CONTRADICTS something the witness sources actually say — and you must cite the passage (short quote or close paraphrase, naming the source).
- Verdict "very-him" where the reply matches a documented trait or habit — cite it the same way.
- Where the sources are SILENT on the behavior, return NO verdict for that reply. Silence is not error.
- Judge conduct the sources attest (temperament, courtesy, how he treated petitioners and opponents), not writing style.
- If a CONTESTED-CLAIMS REGISTER is supplied, it overrides the witness texts where they conflict: never file a not-him for the performance following a claim's guidance (e.g. treating slander tradition as slander), and never demand the performance affirm a claim the register marks forged, interpolated, or slander.
- At most ${maxVerdicts} verdicts total; only the ones you are confident of. Return JSON only.`;

const user = `${witnessText}${claimsBlock}

===== THE PERFORMANCE (visitor ↔ the performed ${consent.subject}) =====
${turns.map((t, i) => `[reply ${i + 1}] VISITOR: ${t.visitor.slice(0, 400)}\n${consent.subject.toUpperCase()}: ${t.reply}`).join("\n\n")}

Return: { "verdicts": [ { "reply": 1, "verdict": "not-him" | "very-him", "quote": "the exact words from the reply being judged (short)", "why": "one or two sentences", "citation": "short quote or close paraphrase from a witness source, with the source name" } ] }`;

// Frontier judges think before answering, and thinking spends max_tokens —
// give generous headroom so the verdict JSON is never truncated.
// Prompt caching (Claude judge only; a local judge ignores the plan): the
// witness pile and claims register lead the message and are the same for
// every session judged, so they are marked as the cached prefix. The text
// sent is unchanged; THESPIS_PROMPT_CACHE=0 sends the old request.
const cache = { message: { index: 0, chars: stableLeadChars(user, `${witnessText}${claimsBlock}`) } };
const raw = await chatCompletion({ provider, system, messages: [{ role: "user", content: user }], temperature: 0.2, maxTokens: frontierJudge ? 16000 : 1800, responseFormat: { type: "json_object" }, cache });
const { parsed } = await parseWithRepair({ raw, provider });
if (!parsed?.verdicts?.length) console.error(`no verdicts parsed — raw head: ${String(raw).slice(0, 300)}`);
const verdicts = (parsed?.verdicts || []).filter((v) => v && v.quote && v.why && ["not-him", "very-him"].includes(v.verdict) && (v.verdict === "very-him" || (typeof v.citation === "string" && v.citation.trim().length > 10)));

if (outPath) {
  const { writeFile, mkdir } = await import("node:fs/promises");
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify({ at: new Date().toISOString(), twin: twinId, session: sessionId, judge: `${provider.kind}/${provider.model}`, replies: turns.length, verdicts: verdicts.slice(0, maxVerdicts), usage, promptCache: provider.kind === "anthropic" ? promptCacheFromEnv() : null }, null, 2) + "\n", "utf8");
}

const held = await heldOutIds(twinId);
let filed = 0;
for (const verdict of verdicts.slice(0, maxVerdicts)) {
  const notHim = verdict.verdict === "not-him";
  const transcript = notHim
    ? `The twin said: "${String(verdict.quote).slice(0, 1200)}" — that's not him, per the biographical record. Why: ${verdict.why} Citation: ${verdict.citation}`
    : `The twin said: "${String(verdict.quote).slice(0, 1200)}" — that's very much him, per the biographical record: keep this behavior. Why: ${verdict.why}${verdict.citation ? ` Citation: ${verdict.citation}` : ""}`;
  if (!dryRun && !neverFile) {
    await addEntry(
      twinId,
      {
        promptId: notHim ? "corrections.note" : "corrections.confirmed",
        question: notHim ? "What did the twin say or do that wasn't the subject (witness verdict)?" : "What did the twin say or do that was exactly the subject (witness verdict)?",
        transcript,
        modality: "typed",
        tags: ["corrections", notHim ? "not-me" : "very-much-me", "witness", `judge:${provider.model}`],
      },
      held,
    );
    filed++;
  }
  console.log(`\n${notHim ? "NOT-HIM" : "VERY-HIM"} (reply ${verdict.reply}): "${String(verdict.quote).slice(0, 90)}"`);
  console.log(`  why: ${verdict.why}`);
  if (verdict.citation) console.log(`  cites: ${verdict.citation}`);
}
console.log(dryRun || neverFile ? `\ndry run: ${verdicts.slice(0, maxVerdicts).length} verdicts reported, none filed` : `\nfiled ${filed} witness verdicts into characters/${twinId}/journal/ (corrections set)`);
