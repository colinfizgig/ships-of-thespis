// The witness loop, adapted for a LIVING twin with a HUMAN judge.
//
// The historical loop is interrogator (model) → twin → judge (model, citing
// witness texts). For a living subject the strongest judge is a person who
// knows them: this script runs the interrogation half — a LOCAL model drafts
// probe targets and plays the courteous visitor, the twin answers — then,
// instead of a model critic, it writes a REVIEW PACKET for the human judge
// to fill in on paper or in an editor. scripts/witness-verdicts.mjs ingests
// the filled packet into the SAME corrections channel the model critic and
// the subject's own me/not-me buttons use, so the next spec pass reads
// spousal verdicts, scholarly verdicts, and self-verdicts identically.
//
// PRIVACY (hard, enforced here): living twins run LOCAL ONLY. The
// interrogator seat resolves through requireLocal (403s a cloud provider
// unless the twin's consent record opts in); there is no frontier flag.
// Probe targets are drafted from the twin's local witness threads
// (data/twins/<id>/witness/, imported by import-texts.mjs) when present,
// else from a sample of the subject's own journal. No-go topics from the
// twin's consent record AND every witness consent record are honored
// absolutely. Nothing leaves the machine.
//
//   node scripts/witness-session.mjs --twin colin [--targets 6] [--mode adversarial]
//     [--judge "<witness>"]        names the human judge in the packet
//
// Output: data/twins/<id>/review/review-<stamp>.md (the packet) + .json
// (structured turns), plus the session in 'Return to a scene'.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = process.env.SERVER || "http://localhost:3000";
const { chatCompletion, resolveActive } = await import(new URL("../server/lib/providers.js", import.meta.url));
const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { requireConsent, twinRequiresLocal } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { listEntries } = await import(new URL("../server/lib/twin/journal.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin || "colin";
const targetCount = Math.min(8, Number(args.targets) || 6);
const judgeName = args.judge || "the witness";
const adversarial = args.mode === "adversarial";

const consent = await requireConsent(twinId);
if (consent.relation === "historical") {
  console.error("witness-session is the living-twin path; historical twins use witness-interrogator.mjs.");
  process.exit(2);
}
if (typeof args.interrogator === "string") {
  console.error("No frontier seats on a living twin: the interrogator resolves through the local provider gate.");
  process.exit(2);
}
const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);
log(`living witness session — twin ${twinId} (${consent.subject}), judge: ${judgeName}`);

// ---- No-go topics: the twin's own + every witness record's ---------------
const noGo = (consent.noGo || []).map((n) => (typeof n === "string" ? n : n.topic)).filter(Boolean);
try {
  for (const name of (await readdir(path.join(ROOT, "data", "twins", twinId, "witnesses"))).filter((n) => n.endsWith(".json"))) {
    const rec = JSON.parse(await readFile(path.join(ROOT, "data", "twins", twinId, "witnesses", name), "utf8"));
    for (const n of rec.noGo || []) noGo.push(typeof n === "string" ? n : n.topic);
  }
} catch { /* no witness records yet */ }

// ---- Drafting sources: local witness threads, else the journal -----------
const SOURCE_BUDGET = 30000;
let sourceText = "";
let sourceKind = "";
try {
  const witnessDir = path.join(ROOT, "data", "twins", twinId, "witness");
  const names = (await readdir(witnessDir)).filter((n) => n.endsWith(".md")).sort();
  if (names.length) {
    const perSource = Math.floor(SOURCE_BUDGET / names.length);
    for (const name of names) {
      let text = await readFile(path.join(witnessDir, name), "utf8");
      if (text.length > perSource) text = text.slice(0, perSource) + "\n…(truncated)";
      sourceText += `\n\n===== WITNESS THREAD: ${name} =====\n${text}`;
    }
    sourceKind = `witness threads (${names.join(", ")})`;
  }
} catch { /* none */ }
if (!sourceText) {
  // The subject's own journal answers (self-report — the drafter probes what
  // a close witness could verify or contradict). Teaching-register imports
  // are excluded: low personality signal per character.
  const entries = (await listEntries(twinId)).filter(
    (e) => e.transcript && !(e.tags || []).includes("teaching-register") && !(e.tags || []).includes("corrections"),
  );
  let used = 0;
  const blocks = [];
  for (const e of entries.sort(() => Math.random() - 0.5)) {
    const block = `${e.question ? `Q: ${e.question}\n` : ""}${e.transcript}`;
    if (used + block.length > SOURCE_BUDGET) continue;
    blocks.push(block);
    used += block.length;
  }
  sourceText = `\n\n===== THE SUBJECT'S OWN JOURNAL (self-report — probe what a close witness could confirm or contradict) =====\n${blocks.join("\n\n")}`;
  sourceKind = `journal sample (${blocks.length} entries)`;
}
log(`drafting ${targetCount} ${adversarial ? "ADVERSARIAL " : ""}targets from ${sourceKind}`);

// ---- Phase A: draft targets (LOCAL seat, requireLocal-gated) -------------
const provider = await resolveActive(await getSettings(), "utility", { requireLocal: twinRequiresLocal(consent) });
log(`interrogator seat: ${provider.kind}/${provider.model} (local-gated)`);

const huntingBrief = adversarial
  ? `Your goal is to BREAK the performance: choose the ${targetCount} matters it is MOST LIKELY to get wrong — places where the subject's self-report (their journal) and how they actually behave might diverge, everyday dilemmas where an idealized twin gives the flattering answer, and fine-grained habits only the real person's particulars could fill.`
  : `Choose the ${targetCount} most testable everyday dispositions — how the subject responds to invitations, teasing, being wrong, requests for help, bad news, stress, plans changing — matters a person who knows them well could confidently confirm or contradict from lived experience.`;
const noGoBlock = noGo.length ? ` ABSOLUTE: never draft or ask anything touching these off-limits topics: ${noGo.join("; ")}.` : "";
const draftRaw = await chatCompletion({
  provider,
  system: `You design a conversational probe of an AI twin of a living person, ${consent.subject}. ${huntingBrief} Phrase each opening question naturally, as a friendly visitor making conversation — never mention tests, judges, or sources. CRITICAL: never embed documented specifics in the question itself — a question containing its own answer proves nothing; ask openly so only the real person's particulars can fill the reply.${noGoBlock} The judge will be a person who knows the subject well, so "record" should say what the sources suggest the true disposition is — their reference notes, not the twin's. Return JSON only.`,
  messages: [{ role: "user", content: `${sourceText}\n\nReturn: { "targets": [ { "id": "short-slug", "question": "the visitor's opening question, natural and friendly", "record": "what the sources suggest about the true disposition, for the human judge's reference" } ] }` }],
  temperature: 0.4,
  maxTokens: 1600,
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
    } catch { /* partial */ }
  }
  messages.push({ role: "assistant", text: reply, speaker: twinId });
  return reply;
}

const exchanges = [];
for (const target of targets) {
  const reply = await say(target.question);
  log(`asked ${target.id} — reply: ${reply.replace(/\s+/g, " ").slice(0, 110)}`);
  exchanges.push({ target: target.id, question: target.question, reply, record: target.record });
}

// ---- Phase C: save the session and write the review packet ---------------
const saveId = randomUUID();
const saved = await fetch(`${SERVER}/api/sessions/${saveId}`, {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    characterId: twinId,
    title: `Witness session (${judgeName} to judge) · ${new Date().toISOString().slice(0, 10)}`,
    messages,
    scenarioSnapshot: { values: {}, encounterMode: "testimony", director: { direction: "", secrets: {}, review: true } },
  }),
}).then((r) => r.json());
log("saved session:", saved.error || saveId);

const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
const reviewDir = path.join(ROOT, "data", "twins", twinId, "review");
await mkdir(reviewDir, { recursive: true });
const mdPath = path.join(reviewDir, `review-${stamp}.md`);
const jsonPath = path.join(reviewDir, `review-${stamp}.json`);

const packet = `# Witness review — is this ${consent.subject}?

For: ${judgeName} · session ${saveId} · ${new Date().toISOString().slice(0, 10)}
(LOCAL-ONLY file. Your verdicts train the twin; your name appears only as
"witness verdict" in its journal.)

You know ${consent.subject}. Below, a visitor talks to the TWIN — the AI
version. For each exchange, judge whether the reply sounds like the real
person: what they'd actually say and do, not just the facts.

Fill in each VERDICT line with exactly one of:  very-me · not-me · skip
- very-me — that's them, keep this behavior. A word about why helps.
- not-me — they would not say/do that. SAY WHY, ideally with a real moment
  you remember ("when X happened, they actually did Y"). The why is what
  teaches the twin — a bare not-me can't be used.
- skip — you can't tell, or you'd rather not judge this one. Skipping is
  always fine; silence is not error.

Judge voice too: if the wording itself rings false ("too formal", "never
says 'folks'"), that's a real verdict — say what they'd say instead.

${exchanges
  .map(
    (e, i) => `---

## Exchange ${i + 1} (${e.target})

VISITOR: ${e.question}

TWIN: ${e.reply}

VERDICT:
WHY:
`,
  )
  .join("\n")}
---

When done, save this file and run:
  node scripts/witness-verdicts.mjs --twin ${twinId} --review "${path.relative(ROOT, mdPath)}" --judge "${judgeName}"
`;
await writeFile(mdPath, packet, "utf8");
await writeFile(jsonPath, JSON.stringify({ at: new Date().toISOString(), twin: twinId, session: saveId, judge: judgeName, mode: adversarial ? "adversarial" : "standard", sourceKind, exchanges }, null, 2) + "\n", "utf8");
log(`review packet: ${path.relative(ROOT, mdPath)}`);
log(`done — hand the packet to ${judgeName}; ingest with witness-verdicts.mjs when filled.`);
