// The interviewer: a persona'd local-model conversation that grows the twin's
// journal. One question at a time, scenes over summaries, never a no-go topic
// or a held-out item. Every subject reply lands as an ordinary journal entry
// (modality "interview"), so coverage, minting, and the fidelity harness work
// unchanged. Runs on the utility provider, local-only unless the twin's
// consent opts in, always inside a private trace.
import { randomUUID } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { apiError } from "../http.js";
import { parseWithRepair } from "../json-repair.js";
import { chatCompletion, isLocalProvider, resolveProviders } from "../providers.js";
import { getSettings } from "../settings.js";
import { runWithTrace } from "../flywheel.js";
import { allQuestions } from "./bank.js";
import { addEntry, journalDir, readIndex } from "./journal.js";
import { heldOutIds } from "./split.js";
import { assertSeatAllowed, requireConsent, twinRequiresLocal } from "./consent.js";

export const LENSES = {
  biographer: {
    label: "The Biographer",
    areas: ["narrative", "values"],
    persona:
      "You are a seasoned biographer, warm and unhurried, helping the subject get the chapters of their life right. You care about turning points, what things meant, and how one era became the next. You treat their life as worth a book because it is one.",
  },
  reporter: {
    label: "The Reporter",
    areas: ["relationships", "narrative"],
    persona:
      "You are a good local reporter: friendly, concrete, and quietly persistent about specifics. You want names, places, years, and what actually happened — who was in the room, what was said. When a person or place enters a story, you get its name into the record.",
  },
  friend: {
    label: "The Old Friend",
    areas: ["mannerisms", "values"],
    persona:
      "You are an old friend on the next bar stool — casual, wry, comfortable with silence. You draw stories out sideways ('okay, tell me about the last time that actually happened') and you notice how they say things as much as what they say. Keep it loose; no interviewing airs.",
  },
};

function sessionPath(id, sessionId) {
  if (!/^[a-f0-9-]{8,64}$/.test(sessionId || "")) throw apiError("Unknown session", 404);
  return path.join(journalDir(id), "sessions", `${sessionId}.json`);
}

async function readSession(id, sessionId) {
  try {
    return JSON.parse(await readFile(sessionPath(id, sessionId), "utf8"));
  } catch {
    throw apiError("Unknown session", 404);
  }
}

async function writeSession(id, session) {
  await writeFile(sessionPath(id, session.id), JSON.stringify(session, null, 2) + "\n", "utf8");
}

async function interviewProvider(consent) {
  const settings = await getSettings();
  const { utility } = await resolveProviders(settings);
  if (twinRequiresLocal(consent) && !isLocalProvider(utility)) {
    throw Object.assign(apiError("Twin data stays local: the interviewer needs a local model, or the twin's cloud opt-in.", 403), { reason: "twin-local-only" });
  }
  return assertSeatAllowed(consent, "interview", utility);
}

/** Candidate questions for this lens: unanswered core first, then unanswered, then least-answered. */
async function pickCandidates(id, lens, declined) {
  const held = new Set(await heldOutIds(id));
  const index = await readIndex(id);
  const counts = new Map();
  for (const row of index.entries) counts.set(row.promptId, (counts.get(row.promptId) || 0) + 1);
  const skip = new Set(declined || []);
  const pool = (await allQuestions()).filter(
    (q) => q.answerType === "free" && LENSES[lens].areas.includes(q.area) && !held.has(q.id) && !skip.has(q.id) && q.setId !== "corrections",
  );
  const rank = (q) => (counts.has(q.id) ? 2 : q.core ? 0 : 1) * 1000 + (counts.get(q.id) || 0);
  return pool.sort((a, b) => rank(a) - rank(b)).slice(0, 5);
}

function conversationText(session, limit = 10) {
  return session.messages
    .slice(-limit)
    .map((m) => `${m.role === "interviewer" ? "YOU" : session.subject.toUpperCase()}: ${m.text}`)
    .join("\n");
}

async function nextInterviewerTurn({ id, session, consent, subjectJustSaid }) {
  const provider = await interviewProvider(consent);
  const lens = LENSES[session.lens];
  const candidates = await pickCandidates(id, session.lens, session.declined);
  const index = await readIndex(id);
  const coverage = Object.entries(index.coverage || {})
    .map(([area, c]) => `${area}: ${c.answered}/${c.target}`)
    .join(", ");
  const noGo = (consent.noGo || []).map((n) => n.topic).filter(Boolean);

  const system = `${lens.persona}
You are interviewing ${session.subject} to capture their life story and, above all, HOW THEY ACTUALLY SPEAK, for a private journal only they control.

RULES (strict):
- Exactly ONE question per turn. Never stack questions.
- At most one short sentence of acknowledgment before the question — specific to what they just said, never generic praise.
- Chase scenes, not summaries: prefer "tell me about a specific time..." over "how do you usually...". When they summarize, ask for the scene once; if they stay short, accept it and move on.
- When a person, place, or year enters a story, it is natural to ask its name once. Get names into the record.
- Short answers are information too: do not nag. One follow-up maximum per topic, then move somewhere fresh.
- NEVER touch these topics, even sideways: ${noGo.length ? noGo.join("; ") : "(none declared)"}.
- If they seem done, wind down warmly.
Return ONLY JSON: {"say": "what you say next, in your voice", "targetQuestionId": "the id of the bank question you are working toward, or null if this is a free follow-up", "windDown": false}`;

  const user = `Journal coverage so far: ${coverage || "empty"}.
${session.messages.length ? `THE CONVERSATION SO FAR:\n${conversationText(session)}\n` : "The conversation has not started yet — open it."}
${subjectJustSaid ? `They just said: "${subjectJustSaid.slice(0, 1500)}"` : ""}

BANK QUESTIONS STILL WORTH COVERING (pick one to work toward, or follow up freely on what they just said; rephrase into your own voice and make it episodic — never read a question verbatim):
${candidates.map((q) => `- ${q.id}: ${q.text}`).join("\n")}`;

  const raw = await runWithTrace({ private: true }, () =>
    chatCompletion({
      tag: "twin-interviewer",
      provider,
      system,
      messages: [{ role: "user", content: user }],
      temperature: 0.8,
      maxTokens: 400,
      responseFormat: { type: "json_object" },
    }),
  );
  const { parsed } = await parseWithRepair({ raw, provider });
  const say = typeof parsed?.say === "string" && parsed.say.trim() ? parsed.say.trim() : "Tell me about a moment from this last week that felt like you.";
  const target = typeof parsed?.targetQuestionId === "string" && candidates.some((q) => q.id === parsed.targetQuestionId) ? parsed.targetQuestionId : null;
  return { say, target, windDown: parsed?.windDown === true };
}

export async function startInterview(id, lensName) {
  const consent = await requireConsent(id);
  const lens = LENSES[lensName] ? lensName : "biographer";
  const index = await readIndex(id);
  const session = {
    id: randomUUID(),
    lens,
    subject: consent.subject,
    startedAt: new Date().toISOString(),
    messages: [],
    declined: [],
    entryIds: [],
    lastTarget: null,
    coverageBefore: index.coverage || {},
  };
  const turn = await nextInterviewerTurn({ id, session, consent });
  session.messages.push({ role: "interviewer", text: turn.say, at: new Date().toISOString(), promptId: turn.target });
  session.lastTarget = turn.target;
  await writeSession(id, session);
  return { sessionId: session.id, lens, say: turn.say };
}

export async function interviewTurn(id, sessionId, text, { audio = null, asrModel = null } = {}) {
  const consent = await requireConsent(id);
  const session = await readSession(id, sessionId);
  if (session.endedAt) throw apiError("This session has ended", 400);
  const subjectText = typeof text === "string" ? text.trim() : "";
  if (!subjectText) throw apiError("Say something first", 400);

  // The reply becomes an ordinary journal entry, attributed to the question
  // the interviewer was working toward (or a free entry for its lens).
  const lastSay = session.messages.filter((m) => m.role === "interviewer").at(-1)?.text || "";
  const held = await heldOutIds(id);
  const { entry, index } = await addEntry(
    id,
    {
      promptId: session.lastTarget || `free:${session.lens}`,
      question: lastSay,
      transcript: subjectText,
      // A spoken interview answer counts as voice for the style extractor.
      modality: audio ? "voice" : "interview",
      audio,
      asrModel,
      tags: audio ? [session.lens, "interview"] : [session.lens],
    },
    held,
  );
  session.messages.push({ role: "subject", text: subjectText, at: entry.at, entryId: entry.id });
  session.entryIds.push(entry.id);

  const turn = await nextInterviewerTurn({ id, session, consent, subjectJustSaid: subjectText });
  session.messages.push({ role: "interviewer", text: turn.say, at: new Date().toISOString(), promptId: turn.target });
  session.lastTarget = turn.target;
  await writeSession(id, session);
  return { say: turn.say, windDown: turn.windDown, entryId: entry.id, entries: session.entryIds.length, coverage: index.coverage };
}

/** Session summaries, newest first — for the resume picker. */
export async function listInterviewSessions(id) {
  await requireConsent(id);
  const dir = path.join(journalDir(id), "sessions");
  let names = [];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const sessions = [];
  for (const name of names) {
    try {
      const s = JSON.parse(await readFile(path.join(dir, name), "utf8"));
      sessions.push({ id: s.id, lens: s.lens, startedAt: s.startedAt, endedAt: s.endedAt || null, entries: (s.entryIds || []).length, lastAt: s.messages.at(-1)?.at || s.startedAt });
    } catch {
      // skip malformed
    }
  }
  return sessions.sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
}

/** Full session transcript, for resuming in the UI. */
export async function getInterviewSession(id, sessionId) {
  await requireConsent(id);
  const session = await readSession(id, sessionId);
  return { id: session.id, lens: session.lens, endedAt: session.endedAt || null, entries: (session.entryIds || []).length, messages: session.messages.map((m) => ({ role: m.role, text: m.text })) };
}

export async function endInterview(id, sessionId) {
  await requireConsent(id);
  const session = await readSession(id, sessionId);
  const index = await readIndex(id);
  session.endedAt = new Date().toISOString();
  session.coverageAfter = index.coverage || {};
  await writeSession(id, session);
  return { entries: session.entryIds.length, coverage: session.coverageAfter };
}
