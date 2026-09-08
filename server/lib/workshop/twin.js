// Talking to the twin, and turning what he says into structure.
//
// Every workshop turn goes through the ordinary chat route in testimony mode,
// exactly as a visitor's would, so the man answering is the measured twin and
// nothing about the workshop reaches his spec. He speaks prose; a small local
// utility model reads that prose and extracts the JSON the loop needs, which
// keeps him in character and keeps the structure out of his mouth.

const SERVER = process.env.THESPIS_SERVER || "http://localhost:3000";

/** One visitor turn. `state` carries the session id, message history, and the
 * inner state between turns, so a workshop run is one continuous conversation. */
export async function say(state, text) {
  state.messages.push({ role: "user", text });
  const response = await fetch(`${SERVER}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      figureId: state.twinId,
      sessionId: state.sessionId,
      messages: state.messages,
      scenario: { encounterMode: "testimony", inner: state.inner || undefined, director: { review: true } },
    }),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`chat ${response.status}: ${body.slice(0, 200)}`);
  let reply = "";
  for (const line of body.split("\n")) {
    if (!line.startsWith("data:")) continue;
    try {
      const event = JSON.parse(line.slice(5));
      if (event.type === "speaker_done") reply = event.text;
      if (event.type === "inner" && event.states) state.inner = event.states;
    } catch { /* partial frame */ }
  }
  // The chat route caps any single history message at 4,000 chars, and a
  // long-winded answer of HIS OWN would otherwise poison every later call
  // (a 4,044-char brief reply blocked a run at scene 4). History gets a
  // clamped copy; the full reply lives in turns and is what callers parse.
  const kept = reply.length > 3900 ? reply.slice(0, 3900) : reply;
  state.messages.push({ role: "assistant", text: kept, speaker: state.twinId });
  state.turns.push({ visitor: text, reply });
  return reply;
}

/** Read structure out of his prose with the local utility model. */
export async function extract({ prose, instruction, shape, providers, settings, parseWithRepair }) {
  const provider = await providers.resolveActive(settings, "utility", { requireLocal: false });
  const raw = await providers.chatCompletion({
    provider,
    system:
      "You read a passage of spoken English and return JSON describing it. You never invent content that is not in the passage; where the passage does not say, use null or an empty array. Return JSON only, no commentary.",
    messages: [{ role: "user", content: `${instruction}\n\nReturn exactly this shape:\n${JSON.stringify(shape, null, 2)}\n\n=== THE PASSAGE ===\n${prose}` }],
    maxTokens: 2000,
    stream: true,
    onDelta: () => {},
  });
  const { parsed } = await parseWithRepair({ raw, provider });
  return parsed;
}

export function newState(twinId, tag) {
  return { twinId, sessionId: `workshop:${tag}:${Date.now() % 100000}`, messages: [], inner: null, turns: [] };
}
