// The review turn: he reads what the scrivener set down and gives notes on
// his own grounds. He is never told the text is his; it is the scrivener's
// fair copy of his direction, which is both true and the thing that keeps him
// from being asked to admire his own work.
import { say, extract } from "./twin.js";

const SHAPE = {
  verdict: "accept | mend",
  notes: ["each note as one plain sentence of what must change"],
  praise: "the one thing he says is right, or null",
};

// The chat route caps a single message at 4,000 characters — a real guard on
// the app's own route, not to be raised for this — so a scene is READ TO HIM
// IN PARTS, which is also how it would have gone in the tiring-house.
const MAX_PART = 3200;

function partsOf(draft) {
  const parts = [];
  let current = "";
  for (const paragraph of String(draft).split(/\n\s*\n/)) {
    const block = paragraph.trim();
    if (!block) continue;
    if (current && current.length + block.length + 2 > MAX_PART) {
      parts.push(current);
      current = "";
    }
    current = current ? `${current}\n\n${block}` : block;
  }
  if (current) parts.push(current);
  return parts;
}

export async function reviewDraft(state, { draft, brief }, deps) {
  const parts = partsOf(draft);
  const firstPartIndex = state.messages.length;
  for (let i = 0; i < parts.length; i++) {
    const head = i === 0
      ? `The scrivener has set your direction for act ${brief.act}, scene ${brief.scene} into a fair copy. I shall read it to you${parts.length > 1 ? ` in ${parts.length} parts` : ""}; hear it through before you speak.\n\n`
      : `The next part${i === parts.length - 1 ? ", and the last" : ""}:\n\n`;
    const tail = i < parts.length - 1 ? "\n\n(Say nothing yet — there is more to come.)" : "";
    await say(state, head + parts[i] + tail);
  }
  const prose = await say(
    state,
    "That is the whole of it. Now your notes, as you would give them in the tiring-house — what the house will bear, what the player can carry, where it runs long before the door opens, where the clown wants his turn, what a printer would spoil. Say plainly at the end whether it will serve as it stands or wants mending.",
  );
  // COMPACTION: the read-aloud turns put the whole scene into the twin's
  // conversation, and every later /api/chat call replays the whole history
  // through the local model. Replace the part-turns with one short pair; the
  // full exchange survives in state.turns (and transcript.json).
  const partTurns = parts.length * 2;
  state.messages.splice(firstPartIndex, partTurns,
    { role: "user", text: `(The scrivener's fair copy of act ${brief.act}, scene ${brief.scene} was read to you in full, and you heard it through.)` },
    { role: "assistant", text: "(He heard the whole scene read.)", speaker: state.twinId },
  );

  const parsed = (await extract({
    prose,
    instruction:
      "A playwright has just given his notes on a scene a scrivener set down. Did he say it will serve as it stands (accept), or that it wants mending (mend)? List each change he asks for as one plain sentence.",
    shape: SHAPE,
    ...deps,
  })) || {};
  const verdict = /accept|serve|stands|well enough|good/i.test(String(parsed.verdict || "")) && !/mend|amend|change/i.test(String(parsed.verdict || ""))
    ? "accept"
    : "mend";
  return { verdict, notes: Array.isArray(parsed.notes) ? parsed.notes.filter(Boolean) : [], praise: parsed.praise || null, prose };
}
