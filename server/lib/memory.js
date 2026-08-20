import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValidCharacterId } from "./characters.js";
import { chatCompletion } from "./providers.js";
import { parseWithRepair } from "./json-repair.js";

const MEMORIES_DIR = path.join(process.cwd(), "data", "memories");
const MAX_MEMORIES = 40;

function memoryPath(characterId) {
  assertValidCharacterId(characterId);
  return path.join(MEMORIES_DIR, `${characterId}.json`);
}

// { enabled: boolean, memories: [{ id, when, summary, feeling, sessionId }] }
export async function readMemoryFile(characterId) {
  try {
    const parsed = JSON.parse(await readFile(memoryPath(characterId), "utf8"));
    return { enabled: Boolean(parsed.enabled), memories: Array.isArray(parsed.memories) ? parsed.memories : [] };
  } catch {
    return { enabled: false, memories: [] };
  }
}

export async function writeMemoryFile(characterId, data) {
  await mkdir(MEMORIES_DIR, { recursive: true });
  await writeFile(memoryPath(characterId), JSON.stringify({ formatVersion: 1, ...data }, null, 2) + "\n", "utf8");
  return data;
}

// ---------------------------------------------------------------------------
// Scene ledger: a compact running state of a living-scene encounter, updated
// after each exchange by a small model call.
// ---------------------------------------------------------------------------

const LEDGER_SYSTEM = `You maintain a compact continuity ledger for an interactive scene between a fictional character and a visitor. You read the previous ledger and the newest exchange, and return the UPDATED ledger as JSON only. Record ONLY concrete, checkable facts: positions, actions taken, objects, injuries, things stated as fact, decisions. Never record metaphors, moods dressed as facts, atmosphere, or a character's turns of phrase — a line like "the quiet after holds weight" is not a fact and must not appear. Prefer plain nouns and verbs. Never invent. Keep every field short; drop stale items when superseded; leave a list empty rather than pad it.`;

export async function updateSceneLedger({ provider, characterName, previous, exchange, castNames = [], visitorName = "Visitor" }) {
  const people = castNames.length ? castNames : [characterName];
  const transcript = exchange
    .map((message) => {
      if (message.role === "assistant") return `${message.speakerName || characterName}: ${message.text}`;
      if (message.role === "user") return `${visitorName}: ${message.text}`;
      return `Scene: ${message.text}`;
    })
    .join("\n\n");

  const raw = await chatCompletion({
    tag: "ledger",
    provider,
    system: LEDGER_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Previous ledger (may be empty):
${JSON.stringify(previous || {}, null, 2)}

Newest exchange:
${transcript}

Return the updated ledger with exactly these keys:
{
  "location": "where the scene is now, one phrase",
  "characterState": "${people.length === 1 ? `${people[0]}'s current physical state and bearing — posture, injuries, what they hold — one sentence` : `for EACH of ${people.join(", ")}: name — current physical state and bearing, one clause each, separated by semicolons`}",
  "visitorState": "${visitorName}'s current physical state as far as known, one phrase or empty string",
  "events": ["up to 8 short past-tense items: the significant things that have happened in this encounter so far, oldest first, merging older items when the list grows"],
  "learned": ["up to 6 short items: things ${people.length === 1 ? people[0] : "the characters"} ${people.length === 1 ? "has" : "have"} newly learned, been told, or come to believe during this encounter${people.length > 1 ? " (prefix each with the character's name)" : ""}"],
  "feelingTowardVisitor": "${people.length === 1 ? "one short phrase" : `for each character, name — feeling toward ${visitorName}, separated by semicolons`}",
  "openThreads": ["up to 4 short items: unresolved questions, threats, promises, or tensions in the scene"]
}`,
      },
    ],
    temperature: 0.2,
    maxTokens: 700,
    responseFormat: { type: "json_object" },
  });

  const { parsed } = await parseWithRepair({ raw, provider });
  if (!parsed || typeof parsed !== "object") return previous || null;

  const clip = (value, max) => (typeof value === "string" ? value.slice(0, max) : "");
  const clipList = (value, count, max) => (Array.isArray(value) ? value.filter((v) => typeof v === "string").slice(0, count).map((v) => v.slice(0, max)) : []);
  return {
    location: clip(parsed.location, 160),
    characterState: clip(parsed.characterState, people.length > 1 ? 600 : 240),
    visitorState: clip(parsed.visitorState, 160),
    events: clipList(parsed.events, 8, 160),
    learned: clipList(parsed.learned, 6, 160),
    feelingTowardVisitor: clip(parsed.feelingTowardVisitor, people.length > 1 ? 400 : 120),
    openThreads: clipList(parsed.openThreads, 4, 140),
  };
}

// ---------------------------------------------------------------------------
// Distill a finished session into a few episodic memories.
// ---------------------------------------------------------------------------

const DISTILL_SYSTEM = `You distill a finished conversation into the character's own episodic memories of it — what they would actually retain and feel afterward. Write from the character's point of view in third person about "the visitor". Return JSON only.`;

export async function distillMemories({ provider, characterName, messages, ledger }) {
  // Others present (other cast members, a named visitor) show up by name so
  // memories can be about them too, not only "the visitor".
  const others = [...new Set(messages.map((m) => m.speakerName).filter((n) => n && n !== characterName))];
  const transcript = messages
    .filter((message) => message.role !== "system")
    .map((message) => `${message.role === "assistant" ? message.speakerName || characterName : message.speakerName || "Visitor"}: ${message.text}`)
    .join("\n\n")
    .slice(-14000);

  const raw = await chatCompletion({
    tag: "memory-distill",
    provider,
    system: DISTILL_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Character: ${characterName}
${ledger ? `Scene ledger at the end:\n${JSON.stringify(ledger, null, 2)}\n` : ""}
Conversation:
${transcript}

Return:
{
  "memories": [
    { "summary": "one or two sentences: a specific thing ${characterName} will remember about ${others.length ? `one of the people present (${others.join(", ")}) and what passed between them — name them` : "this visitor and what passed between them"}", "feeling": "how it left ${characterName} feeling toward that person, a few words" }
  ]
}

Produce 1 to 3 memories — only the ones that would genuinely stay with ${characterName}. If nothing memorable happened, return an empty list.`,
      },
    ],
    temperature: 0.4,
    maxTokens: 700,
    responseFormat: { type: "json_object" },
  });

  const { parsed } = await parseWithRepair({ raw, provider });
  const list = Array.isArray(parsed?.memories) ? parsed.memories : [];
  return list
    .filter((memory) => memory && typeof memory.summary === "string" && memory.summary.trim())
    .slice(0, 3)
    .map((memory) => ({
      summary: memory.summary.trim().slice(0, 400),
      feeling: typeof memory.feeling === "string" ? memory.feeling.trim().slice(0, 120) : "",
    }));
}

export async function appendMemories(characterId, sessionId, newMemories) {
  const file = await readMemoryFile(characterId);
  const when = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  const stamped = newMemories.map((memory, index) => ({
    id: `${sessionId || "s"}-${index}`,
    when,
    sessionId: sessionId || null,
    ...memory,
  }));
  // Replace any memories from the same session (re-distillation), then cap.
  const kept = file.memories.filter((memory) => !sessionId || memory.sessionId !== sessionId);
  const memories = [...kept, ...stamped].slice(-MAX_MEMORIES);
  return writeMemoryFile(characterId, { ...file, memories });
}
