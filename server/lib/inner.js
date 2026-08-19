import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValidCharacterId } from "./characters.js";

// ---------------------------------------------------------------------------
// Inner life: a numeric mood + relationship state per character, and a
// per-turn intention. The state is appraised by a small model call before
// anyone speaks (see cast.js directRound), rendered into the prompt as prose,
// echoed to the client each round (like the ledger), and — when the
// character's memory is on — persisted to disk so feeling carries across
// sessions with time-based decay.
// ---------------------------------------------------------------------------

const INNER_DIR = path.join(process.cwd(), "data", "inner");

export const MOOD_AXES = [
  { id: "anger", label: "Anger", words: ["no anger in you", "a flicker of irritation", "anger present", "anger high", "fury"] },
  { id: "fear", label: "Fear", words: ["unafraid", "a little wary", "fear present", "fear high", "terror"] },
  { id: "sorrow", label: "Sorrow", words: ["no sorrow near", "a shadow of sadness", "sorrow present", "sorrow heavy", "grief"] },
  { id: "joy", label: "Joy", words: ["no joy in you", "a thin gladness", "some warmth of spirit", "real gladness", "delight"] },
  { id: "shame", label: "Shame", words: ["no shame", "a prick of embarrassment", "shame present", "shame heavy", "mortification"] },
  { id: "desire", label: "Desire", words: ["no desire stirring", "a faint pull", "desire present", "desire strong", "desire consuming"] },
];

export const RELATION_AXES = [
  { id: "trust", label: "Trust", words: ["no trust at all", "little trust", "some trust", "real trust", "complete trust"] },
  { id: "affection", label: "Affection", words: ["no affection", "faint liking", "some affection", "real affection", "love"] },
  { id: "fear", label: "Fear of them", words: ["no fear of them", "a slight wariness of them", "some fear of them", "real fear of them", "dread of them"] },
  { id: "resentment", label: "Resentment", words: ["no resentment", "a small grudge", "some resentment", "real resentment", "hatred"] },
];

const MOOD_HALF_LIFE_HOURS = 12;
const RELATION_HALF_LIFE_DAYS = 60;
const TURN_DECAY = 0.15; // fraction of the distance to baseline recovered per turn
const MAX_MOOD_DELTA = 25;
const MAX_RELATION_DELTA = 15;
// Patience: a fast stock. It settles toward baseline quicker than mood and
// restores fully within an hour or two away from the scene.
const PATIENCE_TURN_DECAY = 0.3;
const PATIENCE_HALF_LIFE_HOURS = 1;
const MAX_PATIENCE_DELTA = 30;
export const PATIENCE_WORDS = ["none left", "nearly spent", "thinning", "steady", "ample"];

function clamp(value, lo = 0, hi = 100) {
  const n = Number(value);
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

function trait(psyche, id, fallback = 50) {
  const value = psyche?.traits?.[id];
  return Number.isFinite(Number(value)) ? clamp(value) : fallback;
}

// Resting mood, derived from temperament unless the psyche states it outright.
export function baselineMood(psyche) {
  const explicit = psyche?.moodBaseline && typeof psyche.moodBaseline === "object" ? psyche.moodBaseline : {};
  const humor = trait(psyche, "humor", 40);
  const warmth = trait(psyche, "warmth", 45);
  const remorse = trait(psyche, "remorse", 35);
  const pride = trait(psyche, "pride", 50);
  const derived = {
    anger: Math.round(trait(psyche, "aggression", 30) * 0.7),
    fear: Math.round(trait(psyche, "fear", 40) * 0.8),
    sorrow: Math.round((remorse + (100 - humor)) / 2 * 0.7),
    joy: Math.round((humor + warmth) / 2 * 0.8),
    shame: Math.round((remorse * 0.6 + (100 - pride) * 0.4) * 0.6),
    desire: Math.round(trait(psyche, "libido", 40) * 0.6),
  };
  const out = {};
  for (const axis of MOOD_AXES) out[axis.id] = clamp(explicit[axis.id] ?? derived[axis.id]);
  return out;
}

// Patience baseline and break point from temperament: the unhurried and warm
// have more; the impulsive and proud less, and they break sooner.
export function baselinePatience(psyche) {
  if (Number.isFinite(Number(psyche?.patienceBaseline))) return clamp(Number(psyche.patienceBaseline));
  const impulsivity = trait(psyche, "impulsivity", 40);
  const warmth = trait(psyche, "warmth", 45);
  const pride = trait(psyche, "pride", 50);
  return clamp(Math.round(72 - impulsivity * 0.4 + warmth * 0.2 - pride * 0.15));
}
export function patienceBreakPoint(psyche) {
  return clamp(Math.round(12 + trait(psyche, "impulsivity", 40) * 0.3), 10, 45);
}
export function patienceWord(value) {
  return PATIENCE_WORDS[level(value)];
}
// How a character behaves when patience is gone, from temperament.
export function patienceBreakMove(psyche) {
  const fear = trait(psyche, "fear", 40);
  const pride = trait(psyche, "pride", 50);
  const aggression = trait(psyche, "aggression", 30);
  if (fear >= 65 && aggression < 50) return "withdraw: go quiet, answer in a word or not at all, look for the door";
  if (aggression >= 55 || pride >= 70) return "snap: cut them off, refuse outright, or say the sharp thing";
  return "refuse: decline to go over it again, shorter each time, or leave";
}

// How this character meets someone new — the starting point of any relationship.
export function baselineRelation(psyche) {
  const explicit = psyche?.relationBaseline && typeof psyche.relationBaseline === "object" ? psyche.relationBaseline : {};
  const derived = {
    trust: Math.round(15 + trait(psyche, "naivete", 50) * 0.35),
    affection: Math.round(10 + trait(psyche, "warmth", 45) * 0.2),
    fear: Math.round(trait(psyche, "fear", 40) * 0.4),
    resentment: Math.round(trait(psyche, "aggression", 30) * 0.25),
  };
  const out = {};
  for (const axis of RELATION_AXES) out[axis.id] = clamp(explicit[axis.id] ?? derived[axis.id]);
  return out;
}

export function freshInnerState(figure) {
  return {
    mood: baselineMood(figure.psyche),
    lastMoodDelta: {},
    patience: baselinePatience(figure.psyche),
    lastPatienceDelta: 0,
    relationships: {},
    intention: "",
    tactic: "",
    belief: "",
    updatedAt: null,
  };
}

// Coerce anything the client or disk hands us into a well-formed state.
export function normalizeInnerState(raw, figure) {
  const fresh = freshInnerState(figure);
  if (!raw || typeof raw !== "object") return fresh;
  const mood = { ...fresh.mood };
  if (raw.mood && typeof raw.mood === "object") for (const axis of MOOD_AXES) if (raw.mood[axis.id] !== undefined) mood[axis.id] = clamp(raw.mood[axis.id]);
  const relationships = {};
  if (raw.relationships && typeof raw.relationships === "object") {
    for (const [key, rel] of Object.entries(raw.relationships)) {
      if (!key || typeof rel !== "object" || !rel) continue;
      const base = baselineRelation(figure.psyche);
      const entry = { ...base, updatedAt: typeof rel.updatedAt === "string" ? rel.updatedAt : null, lastDelta: {} };
      for (const axis of RELATION_AXES) if (rel[axis.id] !== undefined) entry[axis.id] = clamp(rel[axis.id]);
      if (rel.lastDelta && typeof rel.lastDelta === "object") entry.lastDelta = rel.lastDelta;
      relationships[key.slice(0, 80)] = entry;
    }
  }
  return {
    mood,
    lastMoodDelta: raw.lastMoodDelta && typeof raw.lastMoodDelta === "object" ? raw.lastMoodDelta : {},
    patience: Number.isFinite(Number(raw.patience)) ? clamp(Number(raw.patience)) : fresh.patience,
    lastPatienceDelta: Number.isFinite(Number(raw.lastPatienceDelta)) ? Number(raw.lastPatienceDelta) : 0,
    relationships,
    intention: typeof raw.intention === "string" ? raw.intention.slice(0, 240) : "",
    tactic: typeof raw.tactic === "string" ? raw.tactic.slice(0, 240) : "",
    // What they believe the other person knows, suspects, or means.
    belief: typeof raw.belief === "string" ? raw.belief.slice(0, 300) : "",
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
  };
}

export function relationFor(state, figure, key) {
  return state.relationships[key] || { ...baselineRelation(figure.psyche), updatedAt: null, lastDelta: {} };
}

// Time-based decay toward baseline (applied when a persisted state is loaded).
export function decayInnerState(state, figure, now = new Date()) {
  const next = normalizeInnerState(state, figure);
  const baseMood = baselineMood(figure.psyche);
  const baseRel = baselineRelation(figure.psyche);
  const then = next.updatedAt ? Date.parse(next.updatedAt) : NaN;
  if (Number.isFinite(then)) {
    const hours = Math.max(0, (now.getTime() - then) / 3_600_000);
    const moodKeep = Math.pow(0.5, hours / MOOD_HALF_LIFE_HOURS);
    for (const axis of MOOD_AXES) next.mood[axis.id] = clamp(baseMood[axis.id] + (next.mood[axis.id] - baseMood[axis.id]) * moodKeep);
    const basePatience = baselinePatience(figure.psyche);
    const patienceKeep = Math.pow(0.5, hours / PATIENCE_HALF_LIFE_HOURS);
    next.patience = clamp(basePatience + (next.patience - basePatience) * patienceKeep);
    next.lastPatienceDelta = 0;
    const relKeep = Math.pow(0.5, hours / 24 / RELATION_HALF_LIFE_DAYS);
    for (const rel of Object.values(next.relationships)) {
      for (const axis of RELATION_AXES) rel[axis.id] = clamp(baseRel[axis.id] + (rel[axis.id] - baseRel[axis.id]) * relKeep);
      rel.lastDelta = {};
    }
    // A fresh meeting: whatever they were after last time is over.
    if (hours > 1) {
      next.intention = "";
      next.tactic = "";
      next.belief = "";
      next.lastMoodDelta = {};
    }
  }
  return next;
}

const RELATION_IDS = new Set(RELATION_AXES.map((axis) => axis.id));

// "toward" may be a flat { trust: -5 } (the primary target) or keyed by name
// { "Doctor": { trust: -5 }, "Benson": { affection: 4 } }.
function towardByTarget(appraisal, primaryKey) {
  const toward = appraisal?.toward;
  if (!toward || typeof toward !== "object") return {};
  const keys = Object.keys(toward);
  if (keys.length && keys.every((key) => RELATION_IDS.has(key))) return primaryKey ? { [primaryKey]: toward } : {};
  const out = {};
  for (const [name, deltas] of Object.entries(toward)) if (deltas && typeof deltas === "object") out[name] = deltas;
  return out;
}

// Apply one round's appraisal: per-turn settling toward baseline, then the
// deltas the appraiser reported for how the latest beat landed. `targets` are
// the names of everyone present the character may hold a stance toward; the
// first is the primary (the visitor).
export function applyAppraisal(state, figure, appraisal, targets) {
  const next = normalizeInnerState(state, figure);
  const baseMood = baselineMood(figure.psyche);
  const absolute = appraisal?.absolute === true;
  const moodDelta = {};
  for (const axis of MOOD_AXES) {
    let value;
    if (absolute) {
      // A briefed opening sets the mood outright; untouched axes keep baseline.
      value = appraisal?.mood?.[axis.id] !== undefined ? clamp(appraisal.mood[axis.id]) : next.mood[axis.id];
    } else {
      const settled = next.mood[axis.id] + (baseMood[axis.id] - next.mood[axis.id]) * TURN_DECAY;
      const d = clamp(appraisal?.mood?.[axis.id] ?? 0, -MAX_MOOD_DELTA, MAX_MOOD_DELTA);
      value = clamp(settled + d);
    }
    moodDelta[axis.id] = value - next.mood[axis.id];
    next.mood[axis.id] = value;
  }
  next.lastMoodDelta = moodDelta;

  // Patience: settle fast toward baseline, then the beat's cost or gift,
  // scaled by temperament — the impulsive and proud lose it faster, and warmth
  // toward the person who spent it softens the loss.
  {
    const basePatience = baselinePatience(figure.psyche);
    const before = next.patience;
    if (absolute && appraisal?.patience !== undefined && Number.isFinite(Number(appraisal.patience))) {
      next.patience = clamp(Number(appraisal.patience));
    } else {
      const settled = next.patience + (basePatience - next.patience) * PATIENCE_TURN_DECAY;
      let d = clamp(Number(appraisal?.patience ?? 0) || 0, -MAX_PATIENCE_DELTA, MAX_PATIENCE_DELTA);
      if (d < 0) {
        const impulsivity = trait(figure.psyche, "impulsivity", 40);
        const pride = trait(figure.psyche, "pride", 50);
        let scale = 1 + (impulsivity - 50) / 100 + Math.max(0, pride - 50) / 200;
        const primaryName = Array.isArray(targets) ? targets[0] : targets;
        const rel = primaryName ? next.relationships[primaryName] : null;
        if (rel && (rel.affection >= 60 || rel.trust >= 70)) scale *= 0.75;
        d = d * Math.max(0.5, Math.min(1.8, scale));
      }
      next.patience = clamp(Math.round(settled + d));
    }
    next.lastPatienceDelta = next.patience - before;
  }

  const names = Array.isArray(targets) ? targets.filter(Boolean) : targets ? [targets] : [];
  const primary = names[0] || null;
  const byTarget = towardByTarget(appraisal, primary);
  // Match loosely on name (the appraiser may say "the Doctor" for "Doctor").
  const resolveName = (raw) => names.find((n) => n === raw) || names.find((n) => n.toLowerCase() === String(raw).toLowerCase()) || names.find((n) => String(raw).toLowerCase().includes(n.toLowerCase()) || n.toLowerCase().includes(String(raw).toLowerCase())) || null;
  for (const name of names) {
    // Every present person's stance is settled and stamped this round, even
    // when nothing moved, so lastDelta reads as "unchanged" rather than stale.
    const rel = relationFor(next, figure, name);
    rel.lastDelta = {};
    next.relationships[name] = rel;
  }
  for (const [rawName, deltas] of Object.entries(byTarget)) {
    const name = resolveName(rawName);
    if (!name) continue;
    const rel = next.relationships[name];
    const relDelta = {};
    for (const axis of RELATION_AXES) {
      let value;
      if (absolute) value = deltas?.[axis.id] !== undefined ? clamp(deltas[axis.id]) : rel[axis.id];
      else value = clamp(rel[axis.id] + clamp(deltas?.[axis.id] ?? 0, -MAX_RELATION_DELTA, MAX_RELATION_DELTA));
      relDelta[axis.id] = value - rel[axis.id];
      rel[axis.id] = value;
    }
    rel.lastDelta = relDelta;
    rel.updatedAt = new Date().toISOString();
  }

  // Believing someone means to use or harm you is incompatible with high
  // trust, whatever the appraiser's deltas said this beat.
  if (appraisal?.threat === true && primary && next.relationships[primary]) {
    const rel = next.relationships[primary];
    if (rel.trust > 55) {
      rel.lastDelta = { ...(rel.lastDelta || {}), trust: (rel.lastDelta?.trust || 0) + (55 - rel.trust) };
      rel.trust = 55;
    }
  }
  if (typeof appraisal?.intention === "string" && appraisal.intention.trim()) next.intention = appraisal.intention.trim().slice(0, 240);
  if (typeof appraisal?.tactic === "string") next.tactic = appraisal.tactic.trim().slice(0, 240);
  if (typeof appraisal?.belief === "string") next.belief = appraisal.belief.trim().slice(0, 300);
  next.updatedAt = new Date().toISOString();
  return next;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function level(value) {
  return value <= 15 ? 0 : value <= 35 ? 1 : value <= 60 ? 2 : value <= 80 ? 3 : 4;
}

function trendWord(delta) {
  if (!Number.isFinite(delta)) return "";
  if (delta >= 12) return " and rising fast";
  if (delta >= 5) return " and rising";
  if (delta <= -12) return " and falling away";
  if (delta <= -5) return " and ebbing";
  return "";
}

// A compact appraisal-facing summary (numbers, for the small model).
export function innerSummaryForAppraisal(state, figure, targets) {
  const names = Array.isArray(targets) ? targets : [targets];
  const mood = MOOD_AXES.map((axis) => `${axis.id} ${state.mood[axis.id]}`).join(", ");
  const toward = names
    .filter(Boolean)
    .map((name) => {
      const rel = relationFor(state, figure, name);
      return `toward ${name}: ${RELATION_AXES.map((axis) => `${axis.id} ${rel[axis.id]}`).join(", ")}`;
    })
    .join("; ");
  return `mood now (0–100): ${mood}; patience ${state.patience ?? baselinePatience(figure.psyche)} (breaks below ${patienceBreakPoint(figure.psyche)}); ${toward}${state.intention ? `; last intention: "${state.intention}"` : ""}${state.belief ? `; believes ${names[0]} knows/means: "${state.belief}"` : ""}`;
}

// The prompt layer: mood and stance toward everyone present, plus the intention.
export function innerSection(state, figure, targets) {
  if (!state) return "";
  const names = (Array.isArray(targets) ? targets : [targets]).filter(Boolean);
  const baseMood = baselineMood(figure.psyche);
  const moodBits = [];
  for (const axis of MOOD_AXES) {
    const value = state.mood[axis.id];
    const salient = Math.abs(value - baseMood[axis.id]) >= 12 || value >= 60 || (axis.id === "joy" && value <= 20);
    if (!salient) continue;
    moodBits.push(`${axis.words[level(value)]}${trendWord(state.lastMoodDelta?.[axis.id])}`);
  }

  const lines = [];
  lines.push(`- Your mood: ${moodBits.length ? moodBits.join("; ") : "near your usual pitch"}.`);
  const patience = Number.isFinite(state.patience) ? state.patience : baselinePatience(figure.psyche);
  const breakPoint = patienceBreakPoint(figure.psyche);
  const pTrend = trendWord(state.lastPatienceDelta);
  if (patience <= breakPoint) {
    lines.push(`- Your patience is GONE. You will not go over this again at length, and you will not wait your turn: ${patienceBreakMove(figure.psyche)}. Whatever you say is short.`);
  } else if (patience <= 35 || Math.abs(patience - baselinePatience(figure.psyche)) >= 15) {
    lines.push(`- Your patience: ${patienceWord(patience)}${pTrend}${patience <= 35 ? " — you answer shorter, and you may refuse the next repetition" : ""}.`);
  }
  for (const name of names) {
    const rel = relationFor(state, figure, name);
    const relBits = RELATION_AXES.map((axis) => `${axis.words[level(rel[axis.id])]}${trendWord(rel.lastDelta?.[axis.id])}`);
    lines.push(`- Toward ${name}: ${relBits.join("; ")}.`);
  }
  if (state.belief) lines.push(`- What you suspect ${names[0] || "the other"} knows, or means: ${state.belief}`);
  if (state.intention) {
    lines.push(`- What you are after right now: ${state.intention}${state.tactic ? ` — ${state.tactic}` : ""}.`);
  }
  return `# Right now, inside you

This is private and true; no one hears it named, and you never announce it. It colors everything — your tone, your pace, what you can and cannot bring yourself to do — and it moves as the scene moves.

${lines.join("\n")}

${state.intention ? "Pursue what you are after in this reply, in your own way, unless what just happened changes it; if the moment offers no opening, let the wanting show." : "Act from the mood you are in, not from the mood the scene expects."}`;
}

// ---------------------------------------------------------------------------
// Persistence (only used when the character's memory is enabled)
// ---------------------------------------------------------------------------

function innerPath(characterId) {
  assertValidCharacterId(characterId);
  return path.join(INNER_DIR, `${characterId}.json`);
}

export async function readInnerFile(characterId) {
  try {
    return JSON.parse(await readFile(innerPath(characterId), "utf8"));
  } catch {
    return null;
  }
}

export async function writeInnerFile(characterId, state) {
  await mkdir(INNER_DIR, { recursive: true });
  await writeFile(innerPath(characterId), JSON.stringify({ formatVersion: 1, ...state }, null, 2) + "\n", "utf8");
}
