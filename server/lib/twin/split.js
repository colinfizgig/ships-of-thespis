// The held-out split for the predictive fidelity test: a deterministic 30%
// of heldOutEligible items, seeded by the twin id, drawn ONCE at twin
// creation and never redrawn. Held-out answers live under data/twins/<id>/
// items/ — never under characters/, so no scan/mint/compile path can see them.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { heldOutEligible } from "./bank.js";

export const HELD_OUT_FRACTION = 0.3;

export function itemsDir(id) {
  return path.join(process.cwd(), "data", "twins", id, "items");
}

function seededOrder(ids, seed) {
  return ids
    .map((id) => ({ id, key: createHash("sha256").update(`${seed}:${id}`).digest("hex") }))
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((x) => x.id);
}

export async function readSplit(id) {
  try {
    return JSON.parse(await readFile(path.join(itemsDir(id), "split.json"), "utf8"));
  } catch {
    return null;
  }
}

/** Create the split if it does not exist; always returns it. */
export async function ensureSplit(id) {
  const existing = await readSplit(id);
  if (existing) return existing;
  const eligible = await heldOutEligible();
  // Stratify by set so each pool contributes its share.
  const heldOut = [];
  const bySet = new Map();
  for (const q of eligible) bySet.set(q.setId, [...(bySet.get(q.setId) || []), q.id]);
  for (const [setId, ids] of bySet) {
    const ordered = seededOrder(ids, `${id}:${setId}`);
    heldOut.push(...ordered.slice(0, Math.max(1, Math.round(ids.length * HELD_OUT_FRACTION))));
  }
  const split = {
    formatVersion: 1,
    twinId: id,
    createdAt: new Date().toISOString(),
    fraction: HELD_OUT_FRACTION,
    heldOut: heldOut.sort(),
    trainable: eligible.map((q) => q.id).filter((qid) => !heldOut.includes(qid)).sort(),
  };
  await mkdir(itemsDir(id), { recursive: true });
  await writeFile(path.join(itemsDir(id), "split.json"), JSON.stringify(split, null, 2) + "\n", "utf8");
  return split;
}

export async function heldOutIds(id) {
  const split = await readSplit(id);
  return split ? split.heldOut : [];
}

const WAVE_GAP_DAYS = 14;

export async function readWave(id, wave) {
  try {
    return JSON.parse(await readFile(path.join(itemsDir(id), `answers-w${wave}.json`), "utf8"));
  } catch {
    return null;
  }
}

/** Save held-out answers for a wave. Wave 2 is locked until 14 days after wave 1. */
export async function writeWave(id, wave, answers) {
  if (wave !== 1 && wave !== 2) throw new Error("wave must be 1 or 2");
  const split = await ensureSplit(id);
  if (wave === 2) {
    const w1 = await readWave(id, 1);
    if (!w1) throw Object.assign(new Error("Answer wave 1 first"), { status: 400 });
    const gap = (Date.now() - new Date(w1.completedAt || w1.startedAt).getTime()) / 86400000;
    if (gap < WAVE_GAP_DAYS) throw Object.assign(new Error(`Wave 2 opens ${Math.ceil(WAVE_GAP_DAYS - gap)} day(s) from now — the gap is the test-retest baseline`), { status: 400 });
  }
  const existing = (await readWave(id, wave)) || { formatVersion: 1, wave, startedAt: new Date().toISOString(), answers: {} };
  for (const [qid, value] of Object.entries(answers || {})) {
    if (!split.heldOut.includes(qid)) continue;
    existing.answers[qid] = value;
  }
  const complete = split.heldOut.every((qid) => existing.answers[qid] !== undefined);
  if (complete && !existing.completedAt) existing.completedAt = new Date().toISOString();
  await mkdir(itemsDir(id), { recursive: true });
  await writeFile(path.join(itemsDir(id), `answers-w${wave}.json`), JSON.stringify(existing, null, 2) + "\n", "utf8");
  return { ...existing, complete, total: split.heldOut.length, answered: Object.keys(existing.answers).length };
}

export function waveStatus(split, w1, w2) {
  const total = split?.heldOut.length || 0;
  const w1Done = w1 ? Object.keys(w1.answers).length : 0;
  const w2Done = w2 ? Object.keys(w2.answers).length : 0;
  let wave2OpensAt = null;
  if (w1?.completedAt) wave2OpensAt = new Date(new Date(w1.completedAt).getTime() + WAVE_GAP_DAYS * 86400000).toISOString();
  return { total, wave1: { answered: w1Done, complete: Boolean(w1?.completedAt) }, wave2: { answered: w2Done, complete: Boolean(w2?.completedAt), opensAt: wave2OpensAt } };
}
