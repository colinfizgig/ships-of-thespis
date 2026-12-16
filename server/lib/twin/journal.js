// The journal: an append-only, dated, user-authored corpus under
// characters/<id>/journal/. Entries are immutable except a transcript
// correction; index.json is the single mutable file and is written under a
// per-twin mutex so concurrent saves cannot clobber each other.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { apiError } from "../http.js";
import { allQuestions, coverageTargets } from "./bank.js";
import { twinDir } from "./consent.js";

const locks = new Map();
function withLock(id, fn) {
  const prev = locks.get(id) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(id, next.catch(() => {}));
  return next;
}

export function journalDir(id) {
  return path.join(twinDir(id), "journal");
}

export async function ensureJournal(id) {
  await mkdir(path.join(journalDir(id), "entries"), { recursive: true });
  await mkdir(path.join(journalDir(id), "sessions"), { recursive: true });
}

export async function readIndex(id) {
  try {
    return JSON.parse(await readFile(path.join(journalDir(id), "index.json"), "utf8"));
  } catch {
    return { formatVersion: 1, entries: [], coverage: {}, updatedAt: null };
  }
}

async function writeIndex(id, index) {
  await ensureJournal(id);
  await writeFile(path.join(journalDir(id), "index.json"), JSON.stringify(index, null, 2) + "\n", "utf8");
}

/** Coverage per area: distinct corpus questions answered vs available. */
export async function recomputeCoverage(entries, heldOutIds) {
  const questions = await allQuestions();
  const byId = new Map(questions.map((q) => [q.id, q]));
  const targets = await coverageTargets(heldOutIds);
  const answered = {};
  for (const entry of entries) {
    const q = byId.get(entry.promptId);
    if (!q) continue;
    (answered[q.area] ||= new Set()).add(q.id);
  }
  const coverage = {};
  for (const [area, t] of Object.entries(targets)) {
    const set = answered[area] || new Set();
    const coreAnswered = [...set].filter((qid) => byId.get(qid)?.core).length;
    coverage[area] = { answered: set.size, target: t.target, coreAnswered, coreTarget: t.coreTarget };
  }
  return coverage;
}

export async function readEntry(id, entryId) {
  if (!/^[a-f0-9-]{8,64}$/.test(entryId || "")) throw apiError("Unknown entry", 404);
  try {
    return JSON.parse(await readFile(path.join(journalDir(id), "entries", `${entryId}.json`), "utf8"));
  } catch {
    throw apiError("Unknown entry", 404);
  }
}

export async function listEntries(id) {
  const dir = path.join(journalDir(id), "entries");
  let names = [];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const entries = [];
  for (const name of names) {
    try {
      entries.push(JSON.parse(await readFile(path.join(dir, name), "utf8")));
    } catch {
      // skip malformed
    }
  }
  return entries.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

// Provenance of an imported entry (where the words came from). String fields
// are trimmed and capped; `from`/`to` (a span: seconds, line numbers, or a
// timestamp string) and `page`/`transcriptVersion` may be numbers or strings.
// Unknown keys and empty values are dropped. No date guard runs here: the
// importers call scripts/lib/boundary-guard.mjs first, and
// scripts/journal-audit.mjs catches anything that slipped.
// The most characters one entry's transcript may hold. Raised from 20,000 on
// 2026-12-15 so a whole selected unit of the McLuhan corpus plan fits (the
// largest single unit in the staged sources is 66,089 characters). addEntry
// and editEntry still cut at the cap without a warning; importers call
// guardedEntry (scripts/lib/boundary-guard.mjs), which refuses instead.
export const JOURNAL_TRANSCRIPT_CAP = 80000;

const PROVENANCE_STRINGS = { sourceId: 64, date: 32, tier: 40, register: 40, file: 400, sha256: 128, confirmation: 300 };
const PROVENANCE_NUM_OR_STRING = { transcriptVersion: 64, from: 40, to: 40, page: 40 };

export function normalizeProvenance(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) throw apiError("provenance must be an object", 400);
  const out = {};
  for (const [key, cap] of Object.entries(PROVENANCE_STRINGS)) {
    const v = raw[key];
    if (typeof v === "string" && v.trim()) out[key] = v.trim().slice(0, cap);
  }
  for (const [key, cap] of Object.entries(PROVENANCE_NUM_OR_STRING)) {
    const v = raw[key];
    if (typeof v === "number" && Number.isFinite(v)) out[key] = v;
    else if (typeof v === "string" && v.trim()) out[key] = v.trim().slice(0, cap);
  }
  if (out.sha256) out.sha256 = out.sha256.toLowerCase();
  return out;
}

/**
 * Append an entry. `heldOutIds` guards the journal against ever storing an
 * answer to a held-out item (those live under data/twins/<id>/items/).
 * `provenance` is optional; absent, the entry and its index row are exactly
 * as before (no new keys).
 */
export async function addEntry(id, { promptId, question, transcript, modality = "typed", audio = null, asrModel = null, tags = [], provenance = null }, heldOutIds) {
  const text = typeof transcript === "string" ? transcript.trim() : "";
  if (!text) throw apiError("The entry is empty", 400);
  if (heldOutIds?.includes(promptId)) throw apiError("That question is held out for the fidelity test and cannot be journaled", 400);
  const prov = normalizeProvenance(provenance);
  const q = promptId ? (await allQuestions()).find((x) => x.id === promptId) : null;
  const entry = {
    id: randomUUID(),
    at: new Date().toISOString(),
    promptId: promptId || `free:${typeof tags[0] === "string" ? tags[0] : "note"}`,
    setId: q?.setId || (promptId?.startsWith("free:") ? "free" : "free"),
    question: typeof question === "string" && question.trim() ? question.trim().slice(0, 600) : q?.text || "",
    modality: ["typed", "voice", "interview"].includes(modality) ? modality : "typed",
    transcript: text.slice(0, JOURNAL_TRANSCRIPT_CAP),
    audio: typeof audio === "string" ? audio : null,
    asrModel: typeof asrModel === "string" ? asrModel : null,
    edited: false,
    tags: Array.isArray(tags) ? tags.filter((t) => typeof t === "string").slice(0, 12) : [],
  };
  if (prov) entry.provenance = prov;
  return withLock(id, async () => {
    await ensureJournal(id);
    await writeFile(path.join(journalDir(id), "entries", `${entry.id}.json`), JSON.stringify(entry, null, 2) + "\n", "utf8");
    const index = await readIndex(id);
    const row = { id: entry.id, at: entry.at, promptId: entry.promptId, setId: entry.setId, modality: entry.modality, chars: entry.transcript.length, scanned: false };
    if (prov) row.provenance = { sourceId: prov.sourceId ?? null, date: prov.date ?? null };
    index.entries.push(row);
    index.coverage = await recomputeCoverage(index.entries, heldOutIds);
    index.updatedAt = entry.at;
    await writeIndex(id, index);
    return { entry, index };
  });
}

/** Correct a transcript (the original is kept). */
export async function editEntry(id, entryId, transcript) {
  const text = typeof transcript === "string" ? transcript.trim() : "";
  if (!text) throw apiError("The entry is empty", 400);
  return withLock(id, async () => {
    const entry = await readEntry(id, entryId);
    if (!entry.edited) entry.originalTranscript = entry.transcript;
    entry.transcript = text.slice(0, JOURNAL_TRANSCRIPT_CAP);
    entry.edited = true;
    entry.editedAt = new Date().toISOString();
    await writeFile(path.join(journalDir(id), "entries", `${entryId}.json`), JSON.stringify(entry, null, 2) + "\n", "utf8");
    const index = await readIndex(id);
    const row = index.entries.find((e) => e.id === entryId);
    if (row) {
      row.chars = entry.transcript.length;
      row.scanned = false;
    }
    index.updatedAt = entry.editedAt;
    await writeIndex(id, index);
    return { entry, index };
  });
}

export async function deleteEntry(id, entryId, heldOutIds) {
  return withLock(id, async () => {
    const entry = await readEntry(id, entryId);
    await rm(path.join(journalDir(id), "entries", `${entryId}.json`), { force: true });
    if (entry.audio) await rm(path.join(process.cwd(), entry.audio), { force: true }).catch(() => {});
    const index = await readIndex(id);
    index.entries = index.entries.filter((e) => e.id !== entryId);
    index.coverage = await recomputeCoverage(index.entries, heldOutIds);
    index.updatedAt = new Date().toISOString();
    await writeIndex(id, index);
    return index;
  });
}

export async function markScanned(id, entryIds) {
  return withLock(id, async () => {
    const index = await readIndex(id);
    const set = new Set(entryIds);
    for (const row of index.entries) if (set.has(row.id)) row.scanned = true;
    await writeIndex(id, index);
    return index;
  });
}

/**
 * The journal as scan sources: one "own-words" source per set, entries in
 * date order, each prefixed with its question so the extractor knows what
 * was asked. Only free-text answers become corpus; items never do.
 */
export async function journalAsSources(id, { onlyUnscanned = false } = {}) {
  const index = await readIndex(id);
  const entries = await listEntries(id);
  const scannedState = new Map(index.entries.map((e) => [e.id, e.scanned]));
  const questions = new Map((await allQuestions()).map((q) => [q.id, q]));
  const bySet = new Map();
  const used = [];
  for (const entry of entries) {
    if (onlyUnscanned && scannedState.get(entry.id)) continue;
    const q = questions.get(entry.promptId);
    if (q && q.answerType !== "free") continue;
    const setId = entry.setId || "free";
    const block = `${entry.question ? `Q: ${entry.question}\n` : ""}${entry.transcript}`;
    bySet.set(setId, [...(bySet.get(setId) || []), block]);
    used.push(entry.id);
  }
  const sources = [...bySet.entries()].map(([setId, blocks]) => ({ name: `journal:${setId}`, text: blocks.join("\n\n"), kind: "own-words" }));
  return { sources, entryIds: used };
}
