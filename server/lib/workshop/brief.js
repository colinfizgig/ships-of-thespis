// The dramaturg's two outputs: the scenario (the whole shape) and a scene
// brief. Both are asked for in the terms the frontier jury judged very-him in
// a human-run session — what changes, who wants what, what the house will
// bear, what the part asks of the player who carries it, where the clown goes.
import { say, extract } from "./twin.js";

const SCENARIO_SHAPE = {
  title: "the working title he gives it, or null",
  cast: [{ name: "NAME AS A SPEECH PREFIX", part: "who they are in one clause", forPlayer: "the fellow he casts, or null" }],
  acts: [{ act: 1, summary: "what happens", scenes: [{ scene: 1, where: "the place", who: ["NAMES"], change: "what is different by the end" }] }],
  house: "Globe or Blackfriars, as he says",
  clown: "where the clown's business goes, or null",
};

const BRIEF_SHAPE = {
  where: "the place",
  onStage: ["NAMES on stage"],
  wants: [{ who: "NAME", wants: "what they are after in this scene" }],
  change: "what is different by the end of the scene",
  verseOrProse: "verse | prose | mixed",
  why: "his reason for that choice",
  lengthLines: "roughly how many lines he wants, as a number",
  audienceKnows: "what the audience must know that a character does not, or null",
  partAsks: "what the scene asks of the player carrying it",
};

const ACT_SHAPE = {
  scenes: [{ scene: 1, where: "the place", who: ["NAMES"], change: "what is different by the end" }],
};

/** The whole-scenario extraction reliably returns acts with EMPTY scene
 * lists (a big nested target for a 4B utility model), which made a run walk
 * one scene per act instead of filling any. Asking act by act gives the
 * extractor a small target and the twin a question he actually answers. */
export async function getActScenes(state, { act, summary }, deps) {
  const prose = await say(
    state,
    `Now break act ${act} into its scenes for me${summary ? ` — the act where ${summary}` : ""}. For each scene in order: where it plays, who is on, and what is different by the end of it. Three or four scenes, as the matter wants.`,
  );
  const parsed = (await extract({
    prose,
    instruction: `A playwright has just broken one act into scenes. Extract them in order.`,
    shape: ACT_SHAPE,
    ...deps,
  })) || {};
  return { scenes: Array.isArray(parsed.scenes) ? parsed.scenes.filter(Boolean) : [], prose };
}

export async function getScenario(state, pitch, deps, guidance = null) {
  const prose = await say(
    state,
    `Good. Then set me out the whole shape of it before we write a line: the story in acts, where the turns come, which of your fellows carries which part, whether this is for the Globe or the roofed house, and where the clown has his business. Talk me through it as you would to Master Heminges.${guidance ? ` ${guidance}` : ""}`,
  );
  const parsed = (await extract({
    prose,
    instruction: "A playwright has just described the whole shape of a new play: its acts, scenes, cast, the playhouse, and the clown's business. Extract it.",
    shape: SCENARIO_SHAPE,
    ...deps,
  })) || {};
  return { ...parsed, prose };
}

export async function getSceneBrief(state, { act, scene, scenarioNote }, deps) {
  const prose = await say(
    state,
    `Now the next of it. Give me your direction for act ${act}, scene ${scene}${scenarioNote ? ` — ${scenarioNote}` : ""}: who is on, where, what each of them is after, what is different by the end, whether it runs in verse or prose and why, roughly how many lines, what the house must know that the people on stage do not, and what the part asks of the man who carries it. And tell me the thing that is NOT said aloud in the scene — what each keeps behind the teeth — for that is where the playing lives.`,
  );
  const parsed = (await extract({
    prose,
    instruction: "A playwright has just given his direction for one scene. Extract the brief.",
    shape: BRIEF_SHAPE,
    ...deps,
  })) || {};
  // The extractor habitually returns nulls for the number fields; the
  // scrivener needs real values, not "~null lines" in its direction.
  const lengthLines = Number(parsed.lengthLines) || 80;
  const verseOrProse = typeof parsed.verseOrProse === "string" && parsed.verseOrProse ? parsed.verseOrProse : "verse";
  return { act, scene, ...parsed, lengthLines, verseOrProse, prose };
}
