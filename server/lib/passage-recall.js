// ---------------------------------------------------------------------------
// Passage recall: at chat time, bring genuine passages from a character's
// whole journal (and its dossier quotes) in front of the voice, chosen by
// meaning against the same query the evidence-note recall uses.
//
// OFF BY DEFAULT (settings.retrieval.passages.enabled). When off, nothing in
// this file runs on the chat path and the compiled prompt is byte-for-byte
// what it was before the feature existed.
//
// Genuine text only, from the passage index server/lib/attribution.js already
// builds (data/index/<id>.passages.json: vectors and offsets, no text). The
// passage text is read from the character's own files at selection time.
//
// Never recalled (CLAUDE.md rules 1 and 3): an entry whose question is in the
// twin's held-out split (data/twins/<id>/items/split.json), an entry tagged
// held out, an entry whose source the routing snapshot holds out or does not
// route to the corpus, an entry dated after the twin's boundary, and a
// dossier evidence quote linked to any of those or dated after the boundary.
// Labels carry only the entry's own date, its register and the catalogue
// title, and a title whose catalogue year lies after the boundary is left off.
// ---------------------------------------------------------------------------
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { CORPUS_ROUTES, isHeldOut, parseBoundary, parseDate, resolveSourceId } from "../../scripts/lib/boundary-guard.mjs";
import { attributionEmbedder, loadCorpus, semanticIndex, splitSentences, tokenize } from "./attribution.js";
import { estimateTokens } from "./tokens.js";

/** Defaults and clamps for settings.retrieval.passages. */
export const PASSAGE_DEFAULTS = Object.freeze({ enabled: false, k: 8, budgetTokens: 1500, minScore: 0.72, perEntry: 2, passageChars: 700 });
const RANGES = { k: [1, 64], budgetTokens: [100, 60000], minScore: [0.5, 0.95], perEntry: [1, 10], passageChars: [200, 4000] };
/** A merged window may grow to this multiple of passageChars; one longer than it is not used. */
const MERGE_FACTOR = 2;
/** Share of a passage's words inside 8-word runs shared with a text already in the prompt that makes it a duplicate. */
const DUP_COVERAGE = 0.5;
const DUP_RUN = 8;

const clamp = (v, [lo, hi], dflt, int) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  const x = Math.min(hi, Math.max(lo, n));
  return int ? Math.round(x) : x;
};

/** settings.retrieval.passages with defaults and clamps. */
export function passageSettings(settings = {}) {
  const raw = settings?.retrieval?.passages && typeof settings.retrieval.passages === "object" ? settings.retrieval.passages : {};
  const out = {
    enabled: raw.enabled === true && settings?.retrieval?.enabled !== false,
    k: clamp(raw.k, RANGES.k, PASSAGE_DEFAULTS.k, true),
    budgetTokens: clamp(raw.budgetTokens, RANGES.budgetTokens, PASSAGE_DEFAULTS.budgetTokens, true),
    minScore: clamp(raw.minScore, RANGES.minScore, PASSAGE_DEFAULTS.minScore, false),
    perEntry: clamp(raw.perEntry, RANGES.perEntry, PASSAGE_DEFAULTS.perEntry, true),
    passageChars: clamp(raw.passageChars, RANGES.passageChars, PASSAGE_DEFAULTS.passageChars, true),
  };
  // Soft cap per source: one long work cannot fill the budget while other
  // sources still have passages above the floor.
  out.perSource = Math.max(2, Math.ceil(out.k / 3));
  return out;
}

/** The condition as the run scripts record it. */
export function passageCondition(settings = {}) {
  const p = passageSettings(settings);
  return { enabled: p.enabled, k: p.k, budgetTokens: p.budgetTokens, minScore: p.minScore };
}

// ---------------------------------------------------------------- files
let rootOverride = null;
/** Tests: point this module at a fixture tree (set alongside setAttributionRoot). */
export function setPassageRecallRoot(dir) {
  rootOverride = dir || null;
  exclusionCache.clear();
  catalogueCache.clear();
}
const root = () => rootOverride || process.cwd();

function readJson(file) {
  try {
    const text = readFileSync(file, "utf8");
    return text.trim() ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}
function mtime(file) {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------- exclusions
const exclusionCache = new Map();

/**
 * The genuine keys never to recall for this character, with the reason for
 * each: { keys: Map<key, reason>, boundary: "YYYY-MM-DD" | null, counts }.
 * Cached on the corpus hash plus the split, routing and manifest files.
 */
export function recallExclusions(id, corpus) {
  const dir = path.join(root(), "characters", id);
  const splitFile = path.join(root(), "data", "twins", id, "items", "split.json");
  const routingFile = path.join(root(), "resources", id, "routing.json");
  const manifestFile = path.join(dir, "manifest.json");
  const sig = `${corpus.hash}|${mtime(splitFile)}|${mtime(routingFile)}|${mtime(manifestFile)}`;
  const cached = exclusionCache.get(id);
  if (cached && cached.sig === sig) return cached.value;

  const held = new Set(Array.isArray(readJson(splitFile)?.heldOut) ? readJson(splitFile).heldOut : []);
  const routing = readJson(routingFile);
  const hasRouting = Boolean(routing && typeof routing.sources === "object" && routing.sources);
  let boundary = null;
  const rawBoundary = readJson(manifestFile)?.twin?.boundary;
  if (rawBoundary !== undefined && rawBoundary !== null && rawBoundary !== "") {
    try {
      boundary = parseBoundary(rawBoundary);
    } catch {
      boundary = null;
    }
  }
  const afterBoundary = (date) => {
    if (!boundary || date === undefined || date === null || date === "") return false;
    const d = parseDate(date);
    return d.ok && d.end > boundary;
  };

  const keys = new Map();
  const entriesDir = path.join(dir, "journal", "entries");
  let names = [];
  try {
    names = readdirSync(entriesDir).filter((n) => n.endsWith(".json"));
  } catch {
    names = [];
  }
  for (const name of names) {
    const entry = readJson(path.join(entriesDir, name));
    if (!entry || typeof entry !== "object") continue;
    // The same id rule as the attribution corpus.
    const eid = typeof entry.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(entry.id) ? entry.id : name.replace(/\.json$/, "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
    const key = `journal:${eid}`;
    const pv = entry.provenance && typeof entry.provenance === "object" ? entry.provenance : {};
    let reason = null;
    if (typeof entry.promptId === "string" && held.has(entry.promptId)) reason = "held-out-split";
    else if (Array.isArray(entry.tags) && entry.tags.some((t) => typeof t === "string" && /^held[-_ ]?out$/i.test(t))) reason = "held-out-tag";
    else if (hasRouting && typeof pv.sourceId === "string" && pv.sourceId.trim()) {
      const r = resolveSourceId(pv.sourceId, routing);
      if (r.found && isHeldOut(r.source)) reason = "held-out-source";
      else if (r.found && !CORPUS_ROUTES.includes(r.source?.peak_twin_use)) reason = "not-routed-to-corpus";
      else if (!r.found) reason = "source-unknown";
    }
    if (!reason && afterBoundary(pv.date)) reason = "after-boundary";
    if (!reason && boundary) {
      const year = Array.isArray(entry.tags) ? entry.tags.find((t) => typeof t === "string" && /^\d{4}$/.test(t)) : null;
      if (year && afterBoundary(year)) reason = "after-boundary";
    }
    if (reason) keys.set(key, reason);
  }
  // Dossier evidence quotes linked to an excluded entry, or dated after the boundary.
  const dossier = readJson(path.join(dir, "dossier.json")) || {};
  (Array.isArray(dossier.evidence) ? dossier.evidence : []).forEach((ev, i) => {
    const from = ev && typeof ev.from === "object" && ev.from ? ev.from : null;
    if (!from) return;
    if (typeof from.entryId === "string" && keys.has(`journal:${from.entryId}`)) keys.set(`evidence:${i}`, keys.get(`journal:${from.entryId}`));
    else if (afterBoundary(from.date)) keys.set(`evidence:${i}`, "after-boundary");
  });
  const counts = {};
  for (const reason of keys.values()) counts[reason] = (counts[reason] || 0) + 1;
  const value = { keys, boundary, counts };
  exclusionCache.set(id, { sig, value });
  return value;
}

// ---------------------------------------------------------------- labels
const catalogueCache = new Map();
function catalogue(id) {
  const file = path.join(root(), "characters", id, "sources.json");
  const m = mtime(file);
  const cached = catalogueCache.get(id);
  if (cached && cached.m === m) return cached.value;
  const raw = readJson(file);
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  catalogueCache.set(id, { m, value });
  return value;
}

/** "spoken" | "written" | null from a register name. */
export function registerWord(register) {
  const r = String(register || "").toLowerCase();
  if (!r) return null;
  if (/spoken|speech|talk|lecture|interview|broadcast|conversation|oral|voice/.test(r)) return "spoken";
  if (/prose|written|writing|letter|essay|book|diary|journal|pen|print|verse|poem|play/.test(r)) return "written";
  return null;
}

/**
 * A short label for a passage: register, the entry's own date, the catalogue
 * title. Pre-boundary by construction: a date after the boundary never reaches
 * here (the entry is excluded) and a title whose catalogue year is after the
 * boundary is left off.
 */
export function passageLabel(id, doc, boundary) {
  const m = doc.meta || {};
  const bits = [];
  const word = registerWord(m.register);
  if (doc.kind === "quote") bits.push("your words");
  else if (word) bits.push(word);
  if (m.date) {
    const d = parseDate(m.date);
    if (d.ok && (!boundary || d.end <= boundary)) bits.push(d.normalized);
  }
  if (m.sourceId) {
    const base = catalogue(id)[m.sourceId];
    if (base && typeof base === "object") {
      const sub = m.register && base.registers && typeof base.registers === "object" ? base.registers[m.register] : null;
      const title = typeof (sub?.title ?? base.title) === "string" ? String(sub?.title ?? base.title).trim().slice(0, 120) : "";
      const yearRaw = sub?.year ?? base.year;
      const year = yearRaw !== undefined && yearRaw !== null && /^\d{4}$/.test(String(yearRaw).trim()) ? String(yearRaw).trim() : null;
      const yearOk = !boundary || !year || `${year}-01-01` <= boundary;
      if (title && yearOk) bits.push(title);
    }
  }
  return bits.join(", ");
}

// ---------------------------------------------------------------- windows
const sentenceCache = new WeakMap();
function sentencesOf(doc) {
  let s = sentenceCache.get(doc);
  if (!s) {
    s = splitSentences(doc.text).map((x) => [x.s, x.e]);
    sentenceCache.set(doc, s);
  }
  return s;
}

function trimRange(text, s, e) {
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  return [s, e];
}

/**
 * The readable passage around a matched unit [s, e) of doc.text: the whole
 * entry when it is at most `cap` characters, else the sentences the unit
 * covers plus neighbouring sentences of the same entry while the window stays
 * within `cap`. Never cuts inside a sentence. Returns [start, end].
 */
export function expandWindow(doc, s, e, cap) {
  const text = doc.text;
  const [ts, te] = trimRange(text, 0, text.length);
  if (te - ts <= cap) return [ts, te];
  const sents = sentencesOf(doc);
  if (!sents.length) return trimRange(text, s, e);
  let i0 = sents.findIndex(([, se]) => se > s);
  if (i0 < 0) i0 = sents.length - 1;
  let i1 = i0;
  while (i1 + 1 < sents.length && sents[i1 + 1][0] < e) i1++;
  let ws = Math.min(sents[i0][0], s);
  let we = Math.max(sents[i1][1], e);
  let grew = true;
  while (grew) {
    grew = false;
    if (i1 + 1 < sents.length && sents[i1 + 1][1] - ws <= cap) {
      i1++;
      we = sents[i1][1];
      grew = true;
    }
    if (i0 > 0 && we - sents[i0 - 1][0] <= cap) {
      i0--;
      ws = sents[i0][0];
      grew = true;
    }
  }
  return trimRange(text, ws, we);
}

const oneLine = (t) => String(t || "").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------- duplicates
function wordsOf(text) {
  return tokenize(text).map((t) => t.w);
}
function gramSet(texts) {
  const set = new Set();
  for (const t of texts) {
    const w = wordsOf(t);
    for (let i = 0; i + DUP_RUN <= w.length; i++) set.add(w.slice(i, i + DUP_RUN).join(" "));
  }
  return set;
}
/** Share of the passage's words that sit inside an 8-word run found in `grams`. */
function coverage(text, grams) {
  if (!grams.size) return 0;
  const w = wordsOf(text);
  if (!w.length) return 0;
  if (w.length < DUP_RUN) return 0;
  const hit = new Uint8Array(w.length);
  for (let i = 0; i + DUP_RUN <= w.length; i++) {
    if (grams.has(w.slice(i, i + DUP_RUN).join(" "))) for (let j = i; j < i + DUP_RUN; j++) hit[j] = 1;
  }
  let n = 0;
  for (const h of hit) n += h;
  return n / w.length;
}

/**
 * The dossier quotes compileInstructions puts in "In your own words": the same
 * rule as voiceSamplesSection (first quotes whose lines fit the cap).
 * Returns [{ index, text }].
 */
export function compiledQuotes(figure) {
  const samples = Array.isArray(figure?.voiceSamples) ? figure.voiceSamples : [];
  const maxChars = figure?.manifest?.kind === "twin" ? 2600 : 1400;
  const out = [];
  let used = 0;
  for (const [index, sample] of samples.entries()) {
    const line = `- "${sample}"`;
    if (used + line.length > maxChars) break;
    out.push({ index, text: String(sample) });
    used += line.length + 1;
  }
  return out;
}

/** The quotes carried by recalled evidence notes this turn. */
export function recalledEvidenceQuotes(figure, recalled) {
  const out = [];
  for (const item of Array.isArray(recalled) ? recalled : []) {
    if (item?.kind !== "evidence") continue;
    const note = (figure?.evidence || [])[Number(item.id)];
    if (note && typeof note.quote === "string" && note.quote.trim()) out.push({ index: Number(item.id), text: note.quote });
  }
  return out;
}

// ---------------------------------------------------------------- section
export const PASSAGE_HEADING = "# What you have said and written on this";
export const PASSAGE_FRAMING =
  "The matter in hand brings back these passages: things you yourself have said or written, as the record keeps them. They are yours to draw on as the conversation requires. You speak now, in your present voice, to the person in front of you.";

function passageLine(p) {
  return `- "${oneLine(p.text)}"${p.label ? ` — ${p.label}` : ""}`;
}

/** The prompt section for the chosen passages ("" when there are none). */
export function passageSection(passages) {
  if (!Array.isArray(passages) || !passages.length) return "";
  return `${PASSAGE_HEADING}\n\n${PASSAGE_FRAMING}\n\n${passages.map(passageLine).join("\n")}`;
}

const SECTION_OVERHEAD = estimateTokens(`${PASSAGE_HEADING}\n\n${PASSAGE_FRAMING}\n\n`) + 1;

/**
 * Put the passage section into a compiled system prompt: after "What comes to
 * mind" (or after the last lore section), immediately before the "# Conduct"
 * footer compileInstructions always emits. Appended at the end if the footer
 * is not found.
 */
export function placePassageSection(system, section) {
  if (!section) return system;
  const marker = "\n\n# Conduct\n\n";
  const at = system.lastIndexOf(marker);
  if (at < 0) return `${system}\n\n${section}`;
  return `${system.slice(0, at)}\n\n${section}${system.slice(at)}`;
}

/**
 * Trim passages (lowest score first) until the section fits `roomTokens`.
 * Returns { passages, trimmed } in the original order.
 */
export function fitPassages(passages, roomTokens) {
  const list = Array.isArray(passages) ? [...passages] : [];
  if (!list.length) return { passages: [], trimmed: 0 };
  const cost = (ps) => (ps.length ? estimateTokens(passageSection(ps)) : 0);
  if (cost(list) <= roomTokens) return { passages: list, trimmed: 0 };
  const byScore = [...list].sort((a, b) => a.score - b.score);
  const drop = new Set();
  for (const p of byScore) {
    drop.add(p);
    const kept = list.filter((x) => !drop.has(x));
    if (kept.length && cost(kept) <= roomTokens) return { passages: kept, trimmed: drop.size };
  }
  return { passages: [], trimmed: list.length };
}

/** Tokens the conversation history would cost, by the chat route's windowing rule. */
export function historyTokens(view) {
  return (Array.isArray(view) ? view : []).reduce((sum, m) => sum + estimateTokens(m?.content) + 4, 0);
}

/**
 * The chat route's prompt with recalled passages placed in it. Passages take
 * only the room left once the compiled prompt, the whole conversation view and
 * the output budget fit (`safety` is the route's margin), so on a small window
 * they are trimmed — lowest score first — before any history is.
 * With no passages the compiled prompt is returned unchanged.
 * returns { promptText, promptTokens, inPrompt: [passage], trimmed }
 */
export function assemblePrompt({ system, systemTokens, passages, view, maxTokens, contextTokens, safety = 500 }) {
  if (!Array.isArray(passages) || !passages.length) return { promptText: system, promptTokens: systemTokens, inPrompt: [], trimmed: 0 };
  const room = contextTokens - maxTokens - safety - systemTokens - historyTokens(view) - 2;
  const fit = fitPassages(passages, room);
  if (!fit.passages.length) return { promptText: system, promptTokens: systemTokens, inPrompt: [], trimmed: fit.trimmed };
  const promptText = placePassageSection(system, passageSection(fit.passages));
  return { promptText, promptTokens: estimateTokens(promptText), inPrompt: fit.passages, trimmed: fit.trimmed };
}

// ---------------------------------------------------------------- selection
function normalizeVec(v) {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  s = Math.sqrt(s) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / s;
  return out;
}

function emptyDrops() {
  return { floor: 0, heldOut: 0, dupQuote: 0, dupEvidence: 0, merged: 0, perEntry: 0, sourceCap: 0, overlong: 0, budget: 0, k: 0 };
}

/**
 * Choose passages from a ready passage index for one query vector. Pure apart
 * from reading the character's catalogue and exclusion files.
 *
 * input: { id, corpus, state (ready index), queryVector, options (passageSettings),
 *          compiled: [{index,text}], evidence: [{index,text}], exclusions }
 * returns { passages: [{ key, kind, entryId, score, start, end, text, label, tokens }], drops, candidates }
 */
export function selectPassages({ id, corpus, state, queryVector, options, compiled = [], evidence = [], exclusions }) {
  const opt = options;
  const drops = emptyDrops();
  const q = normalizeVec(queryVector);
  const { matrix, dims, n, unitGroup, groupSpec, groupKeys, unitS, unitE } = state;
  const above = [];
  for (let u = 0; u < n; u++) {
    const g = unitGroup[u];
    if (groupSpec[g]) continue; // the written profile is never recalled here
    let s = 0;
    const off = u * dims;
    for (let i = 0; i < dims; i++) s += q[i] * matrix[off + i];
    if (s < opt.minScore) {
      drops.floor += 1;
      continue;
    }
    above.push({ u, g, score: s });
  }
  above.sort((a, b) => b.score - a.score);

  const compiledIdx = new Set(compiled.map((c) => c.index));
  const quoteGrams = gramSet(compiled.map((c) => c.text));
  const evidenceGrams = gramSet(evidence.map((c) => c.text));
  const evidenceIdx = new Set(evidence.map((c) => c.index));
  const excluded = exclusions?.keys || new Map();
  const boundary = exclusions?.boundary || null;

  const chosen = [];
  const deferred = [];
  const perSource = new Map();
  let used = SECTION_OVERHEAD;
  const lineTokens = (p) => estimateTokens(passageLine(p)) + 1;
  const maxWindow = opt.passageChars * MERGE_FACTOR;

  const consider = (cand, { soft }) => {
    const { u, g, score } = cand;
    const key = groupKeys[g];
    const doc = corpus.byKey.get(key);
    if (!doc) return "skip";
    if (excluded.has(key)) return "heldOut";
    if (doc.kind === "quote" && compiledIdx.has(Number(key.slice(6)))) return "dupQuote";
    if (doc.kind === "evidence" && evidenceIdx.has(Number(key.slice(9)))) return "dupEvidence";
    const s = unitS[u];
    const e = unitE[u];
    const same = chosen.filter((p) => p.key === key);
    if (same.some((p) => s >= p.start && e <= p.end)) return "merged";
    let [ws, we] = expandWindow(doc, s, e, opt.passageChars);
    if (we - ws > maxWindow) return "overlong";
    // Overlapping or touching a window already chosen from this entry: merge.
    const touch = same.find((p) => ws <= p.end + 1 && we >= p.start - 1);
    if (touch) {
      const ms = Math.min(ws, touch.start);
      const me = Math.max(we, touch.end);
      if (me - ms > maxWindow) return "overlong";
      const text = doc.text.slice(ms, me);
      const next = { ...touch, start: ms, end: me, text, score: Math.max(touch.score, score) };
      const delta = lineTokens(next) - touch.tokens;
      if (used + delta > opt.budgetTokens) return "budget";
      next.tokens = lineTokens(next);
      used += delta;
      chosen[chosen.indexOf(touch)] = next;
      return "merged";
    }
    if (same.length >= opt.perEntry) return "perEntry";
    const text = doc.text.slice(ws, we);
    if (coverage(text, quoteGrams) >= DUP_COVERAGE) return "dupQuote";
    if (coverage(text, evidenceGrams) >= DUP_COVERAGE) return "dupEvidence";
    const sourceKey = doc.meta?.sourceId || key;
    if (!soft && (perSource.get(sourceKey) || 0) >= opt.perSource) return "sourceCap";
    const p = { key, kind: doc.kind, entryId: key.replace(/^[a-z]+:/, ""), score, start: ws, end: we, text, label: passageLabel(id, doc, boundary) };
    p.tokens = lineTokens(p);
    if (used + p.tokens > opt.budgetTokens) return "budget";
    used += p.tokens;
    chosen.push(p);
    perSource.set(sourceKey, (perSource.get(sourceKey) || 0) + 1);
    return "chosen";
  };

  let i = 0;
  for (; i < above.length; i++) {
    if (chosen.length >= opt.k) break;
    const verdict = consider(above[i], { soft: false });
    if (verdict === "sourceCap") deferred.push(above[i]);
    else if (verdict !== "chosen" && verdict !== "skip") drops[verdict] += 1;
  }
  // Soft source cap: what was held back for its source fills any slots left.
  for (const cand of deferred) {
    if (chosen.length >= opt.k) {
      drops.sourceCap += 1;
      continue;
    }
    const verdict = consider(cand, { soft: true });
    if (verdict !== "chosen" && verdict !== "skip") drops[verdict] += 1;
  }
  drops.k += above.length - i;
  return { passages: chosen, drops, candidates: above.length, usedTokens: chosen.length ? used : 0 };
}

/**
 * The chat route's one call. Never throws; never waits for an embedding run.
 * returns { status, passages, drops?, candidates?, ms, reason? }
 *   status: "off" | "ok" | "none" (nothing above the floor) | "no-embedder" |
 *           "index-building" | "index-unavailable" | "no-sources" | "error"
 */
export async function recallPassages({ figure, settings = {}, embedder = null, queryVector = null, queryText = "", recalled = [], waitMs = 1500 } = {}) {
  const t0 = Date.now();
  const opt = passageSettings(settings);
  const done = (status, extra = {}) => ({ status, passages: [], ms: Date.now() - t0, ...extra });
  if (!opt.enabled) return done("off");
  try {
    const corpus = loadCorpus(figure.id);
    if (!corpus.genuine.length) return done("no-sources");
    const indexEmbedder = await attributionEmbedder(corpus, settings);
    if (!indexEmbedder) return done("no-embedder");
    const state = await semanticIndex(corpus, indexEmbedder, { waitMs });
    if (state.status !== "ready") return done(state.status === "building" ? "index-building" : "index-unavailable");
    let qv = queryVector && embedder && embedder.id === indexEmbedder.id ? queryVector : null;
    if (!qv) {
      const text = String(queryText || "").trim();
      if (!text) return done("none", { reason: "empty query" });
      const [v] = await indexEmbedder.embed([text.slice(0, 2000)], "query");
      qv = v || null;
    }
    if (!qv || qv.length !== state.dims) return done("index-unavailable", { reason: "query vector does not match the index" });
    const exclusions = recallExclusions(figure.id, corpus);
    const compiled = compiledQuotes(figure);
    const evidence = recalledEvidenceQuotes(figure, recalled);
    const out = selectPassages({ id: figure.id, corpus, state, queryVector: qv, options: opt, compiled, evidence, exclusions });
    return { status: out.passages.length ? "ok" : "none", passages: out.passages, drops: out.drops, candidates: out.candidates, usedTokens: out.usedTokens, compiled, evidence, ms: Date.now() - t0 };
  } catch (error) {
    return done("error", { reason: String(error?.message || error).slice(0, 200) });
  }
}

/** The `recalled` stream event's items for passages (160-character preview rule). */
export function passageEventItems(passages) {
  return (passages || []).map((p) => ({ kind: "passage", id: p.key, score: Math.round(p.score * 100) / 100, text: oneLine(p.text).slice(0, 160) }));
}

// ---------------------------------------------------------------- in prompt
const norm = (t) => wordsOf(t).join(" ");

/**
 * Mark the sources of an attribution that were in front of the model this
 * turn (source.inPrompt = true), and summarise: attribution.promptTrace =
 * { marked, inPrompt, passages, quotes } where marked counts sentences with an
 * own or near span and inPrompt those of them with any in-prompt source.
 * `context`: { passages: [{key,start,end,text}], quotes: [text], evidence: [text] }.
 * Mutates and returns the attribution. Never throws.
 */
export function markInPrompt(attribution, id, context) {
  try {
    if (!attribution || !Array.isArray(attribution.spans)) return attribution;
    const passages = Array.isArray(context?.passages) ? context.passages : [];
    const texts = [...passages.map((p) => p.text), ...(context?.quotes || []), ...(context?.evidence || [])].map(norm).filter((t) => t.split(" ").length >= 3);
    let corpus = null;
    try {
      corpus = loadCorpus(id);
    } catch {
      corpus = null;
    }
    const sentences = new Map();
    for (const span of attribution.spans) {
      if (span.tier !== "own" && span.tier !== "near") continue;
      const sk = span.sentence ? `${span.sentence.start}:${span.sentence.end}` : `${span.start}:${span.end}`;
      let hit = false;
      for (const src of span.sources || []) {
        if (src.kind === "spec") continue;
        let inPrompt = false;
        if (src.match && passages.some((p) => p.key === src.key && src.match.start < p.end && src.match.end > p.start)) inPrompt = true;
        if (!inPrompt && corpus && src.match) {
          const doc = corpus.byKey.get(src.key);
          const m = doc ? norm(doc.text.slice(src.match.start, src.match.end)) : "";
          if (m && texts.some((t) => t.includes(m) || m.includes(t))) inPrompt = true;
        }
        if (inPrompt) {
          src.inPrompt = true;
          hit = true;
        }
      }
      sentences.set(sk, (sentences.get(sk) || false) || hit);
    }
    attribution.promptTrace = {
      marked: sentences.size,
      inPrompt: [...sentences.values()].filter(Boolean).length,
      passages: passages.length,
      quotes: (context?.quotes || []).length,
    };
  } catch {
    // marking is a report, never a failure
  }
  return attribution;
}
