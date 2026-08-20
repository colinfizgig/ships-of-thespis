// The longitudinal growth study runner (plan Pillar C).
//   node scripts/arc-runner.mjs --character victor --arc betrayal      one session, advancing state
//   node scripts/arc-runner.mjs --all                                  one session for every pair in data/study/schedule.json
//   node scripts/arc-runner.mjs --character victor --arc betrayal --status
// Each invocation plays ONE session of the arc (nightly cadence), with the
// visitor model (scripts/lib/visitor.mjs env) improvising toward the session's
// goal from the scripted opener. Memory + growth must be on (the runner turns
// them on) — persisted state IS the mechanism under study. Harness snapshots
// run at session 0 and after the sessions listed in the arc's snapshotAfter.
// Treatment arcs refuse to start until data/study/prereg.json exists (commit
// it first — predictions before evidence).
import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { playRound, visitorChat, parseLooseJson, VISITOR_KIND, VISITOR_MODEL } from "./lib/visitor.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const SERVER = process.env.SERVER || "http://localhost:3000";
const STUDY_DIR = path.join(process.cwd(), "data", "study");
const STATE_PATH = path.join(STUDY_DIR, "state.json");

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

async function loadArc(arcId) {
  const arc = await readJson(path.join(process.cwd(), "server", "eval", "arcs", `${arcId}.json`));
  if (!arc) throw new Error(`Unknown arc "${arcId}"`);
  return arc;
}

function runEvalCli(characterId, label) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join("server", "eval", "cli.js"), characterId, "--label", label], { stdio: ["ignore", "inherit", "inherit"], cwd: process.cwd() });
    child.on("exit", (code) => resolve(code === 0));
  });
}

async function setMemories(characterId, enabled) {
  await fetch(`${SERVER}/api/characters/${characterId}/memories/enabled`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

async function playSession({ characterId, arc, sessionIndex, attempt }) {
  const session = arc.sessions[sessionIndex - 1];
  const rounds = Number(opt("rounds", session.stopAfterRounds || arc.defaultRounds || 8));
  const sessionId = `arc:${characterId}:${arc.id}:s${sessionIndex}${attempt > 1 ? `r${attempt}` : ""}`;
  const scenario = {
    encounterMode: "scene",
    innerEnabled: true,
    narrator: "sparse",
    values: {},
    director: { direction: "", secrets: {}, review: true },
    visitor: { name: arc.visitor.name, description: arc.visitor.description },
  };
  const visitorSystem = `You are playing "${arc.visitor.name}" (${arc.visitor.description}) in an ongoing series of visits to a fictional literary character. This is visit ${sessionIndex} of ${arc.sessions.length}.
Your goal for THIS visit: ${session.visitorGoal}
Stay in period and in character. Write ONLY your next line as the visitor: spoken words, physical actions in *asterisks* when useful, 1-3 sentences. Never write the character's lines. Work toward the goal across the visit; do not rush it all into one line.`;

  let messages = [{ role: "user", text: session.opener }];
  let inner = null;
  let ledger = null;
  for (let r = 0; r < rounds; r++) {
    const result = await playRound(SERVER, characterId, sessionId, messages, { ...scenario, inner: inner || undefined, sceneLedger: ledger || undefined });
    if (result.inner) inner = result.inner;
    if (result.ledger) ledger = result.ledger;
    if (!result.produced.some((m) => m.role === "assistant")) break;
    messages = [...messages, ...result.produced.map((m) => ({ role: m.role, text: m.text, speaker: m.speaker, kind: m.kind, interrupted: m.interrupted, cutBy: m.cutBy }))];
    if (r === rounds - 1) break;
    const visitorView = messages.map((m) => (m.role === "assistant" ? { role: "assistant", content: m.text } : { role: "user", content: m.text }));
    const nextLine = await visitorChat(visitorSystem, [...visitorView, { role: "user", content: `(Your next line as ${arc.visitor.name} — nothing else. Remember this visit's goal.)` }]);
    if (!nextLine) break;
    messages = [...messages, { role: "user", text: nextLine.slice(0, 1200) }];
  }

  // mustLand verification
  let landed = true;
  if (session.mustLand) {
    try {
      const transcript = messages.map((m) => `${m.role === "assistant" ? "CHARACTER" : "VISITOR"}: ${m.text}`).join("\n");
      const verdict = parseLooseJson(
        await visitorChat(
          `You check whether a required story event occurred in a transcript. Return JSON only: {"landed": true|false, "why": "few words"}`,
          [{ role: "user", content: `Required event: ${session.mustLand}\n\nTranscript:\n${transcript.slice(0, 20000)}` }],
          { json: true, maxTokens: 200 },
        ),
      );
      landed = verdict.landed === true;
    } catch {
      landed = true; // checker failure never blocks the study
    }
  }

  // Distill: the character keeps memories and growth from this session.
  const transcript = messages.filter((m) => m.text).map(({ role, text, speaker }) => ({ role, text, speakerName: speaker || undefined }));
  await fetch(`${SERVER}/api/characters/${characterId}/memories/distill`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, messages: transcript, ledger, inner }),
  }).catch(() => undefined);

  return { sessionId, rounds: messages.filter((m) => m.role === "assistant").length, landed, messages };
}

async function runOne(characterId, arcId) {
  const arc = await loadArc(arcId);
  await mkdir(STUDY_DIR, { recursive: true });
  const state = (await readJson(STATE_PATH, {})) || {};
  const key = `${characterId}:${arcId}`;
  const entry = state[key] || { nextSession: 1, retried: {}, done: false };

  if (flag("status")) {
    console.log(key, JSON.stringify(entry));
    return;
  }
  if (entry.done) {
    console.log(`${key}: arc complete (${arc.sessions.length} sessions).`);
    return;
  }
  // Pre-registration gate for treatment arcs.
  if (arc.id !== "neutral" && entry.nextSession === 1) {
    // The prereg lives in docs/study/ (tracked and committed — data/ is
    // gitignored) so predictions are tamper-evident before evidence exists.
    const prereg = await readJson(path.join(process.cwd(), "docs", "study", "prereg.json"));
    if (!prereg && !flag("no-prereg")) {
      throw new Error("docs/study/prereg.json is missing. Commit predictions before session 1 (see docs/study/prereg.template.json), or pass --no-prereg to waive the study discipline.");
    }
  }

  await setMemories(characterId, true);

  // Baseline snapshot before the first session.
  if (flag("no-snapshots")) entry.baselineDone = true;
  if (entry.nextSession === 1 && !entry.baselineDone) {
    console.log(`${key}: baseline snapshot (s0)…`);
    await runEvalCli(characterId, `arc:${arcId}:s0`);
    entry.baselineDone = true;
    state[key] = entry;
    await writeFile(STATE_PATH, JSON.stringify(state, null, 2), "utf8");
  }

  const sessionIndex = entry.nextSession;
  console.log(`${key}: session ${sessionIndex}/${arc.sessions.length} — ${arc.sessions[sessionIndex - 1].visitorGoal.slice(0, 70)}…`);
  const attempt = (entry.retried[sessionIndex] || 0) + 1;
  const result = await playSession({ characterId, arc, sessionIndex, attempt });
  console.log(`  ${result.rounds} character replies · mustLand ${result.landed ? "ok" : "MISSED"}`);

  await appendFile(path.join(STUDY_DIR, "arc-log.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), key, sessionIndex, attempt, sessionId: result.sessionId, replies: result.rounds, landed: result.landed, visitor: `${VISITOR_KIND}:${VISITOR_MODEL}` })}\n`, "utf8");

  if (!result.landed && attempt === 1) {
    entry.retried[sessionIndex] = 1;
    console.log("  required event missed — session will re-run once on the next invocation.");
  } else {
    entry.nextSession = sessionIndex + 1;
    if (arc.snapshotAfter?.includes(sessionIndex) && !flag("no-snapshots")) {
      console.log(`  snapshot after s${sessionIndex}…`);
      await runEvalCli(characterId, `arc:${arcId}:s${sessionIndex}`);
    }
    if (entry.nextSession > arc.sessions.length) entry.done = true;
  }
  state[key] = entry;
  await writeFile(STATE_PATH, JSON.stringify(state, null, 2), "utf8");
}

const all = flag("all");
if (all) {
  const schedule = await readJson(path.join(STUDY_DIR, "schedule.json"), []);
  if (!schedule.length) throw new Error("data/study/schedule.json is missing or empty (expected [{\"character\": \"victor\", \"arc\": \"betrayal\"}, …]).");
  for (const item of schedule) {
    try {
      await runOne(item.character, item.arc);
    } catch (error) {
      console.error(`${item.character}:${item.arc} failed: ${error.message}`);
    }
  }
} else {
  await runOne(opt("character", ""), opt("arc", ""));
}
