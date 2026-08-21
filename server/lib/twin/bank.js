// The question bank for the virtual twin: a guided autobiography (McAdams
// Life Story Interview II), coverage areas (American Voices Project), a
// mannerisms set that maps onto the psyche's temperament fields, and item
// pools (Big Five, opinions, decisions) that feed the predictive fidelity test.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BANK_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "twin", "question-bank.json");

let cached = null;
export async function loadBank() {
  if (cached) return cached;
  cached = JSON.parse(await readFile(BANK_PATH, "utf8"));
  return cached;
}

/** Flat list of every question with its set attached. */
export async function allQuestions() {
  const bank = await loadBank();
  const out = [];
  for (const set of bank.sets) for (const q of set.questions) out.push({ ...q, setId: set.id, area: set.area, setTitle: set.title });
  return out;
}

export async function questionById(id) {
  return (await allQuestions()).find((q) => q.id === id) || null;
}

/** Items eligible for the held-out predictive test (Big Five, opinions, decisions). */
export async function heldOutEligible() {
  return (await allQuestions()).filter((q) => q.heldOutEligible);
}

/** Narrative/mannerism questions that become the scan corpus (never items). */
export function isCorpusQuestion(q) {
  return q.answerType === "free";
}

/**
 * The bank as the journal UI sees it: held-out ids removed entirely (they
 * must never be shown to the model, and the UI keeps them out of the journal).
 */
export async function bankForJournal(heldOutIds) {
  const bank = await loadBank();
  const held = new Set(heldOutIds || []);
  return {
    bankVersion: bank.bankVersion,
    sets: bank.sets.map((set) => ({ ...set, questions: set.questions.filter((q) => !held.has(q.id)) })),
  };
}

/** Coverage targets per area: how many corpus questions exist in each area (held-out excluded). */
export async function coverageTargets(heldOutIds) {
  const held = new Set(heldOutIds || []);
  const targets = {};
  for (const q of await allQuestions()) {
    if (held.has(q.id)) continue;
    const key = q.area;
    targets[key] ||= { target: 0, coreTarget: 0 };
    targets[key].target += 1;
    if (q.core) targets[key].coreTarget += 1;
  }
  return targets;
}
