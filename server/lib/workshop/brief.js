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

export async function getScenario(state, pitch, deps) {
  const prose = await say(
    state,
    "Good. Then set me out the whole shape of it before we write a line: the story in acts, where the turns come, which of your fellows carries which part, whether this is for the Globe or the roofed house, and where the clown has his business. Talk me through it as you would to Master Heminges.",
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
    `Now the first of it. Give me your direction for act ${act}, scene ${scene}${scenarioNote ? ` — ${scenarioNote}` : ""}: who is on, where, what each of them is after, what is different by the end, whether it runs in verse or prose and why, roughly how long, what the house must know that the people on stage do not, and what the part asks of the man who carries it.`,
  );
  const parsed = (await extract({
    prose,
    instruction: "A playwright has just given his direction for one scene. Extract the brief.",
    shape: BRIEF_SHAPE,
    ...deps,
  })) || {};
  return { act, scene, ...parsed, prose };
}
