// ---------------------------------------------------------------------------
// Source attribution: which parts of a twin's reply trace to genuine source
// material, computed after the reply is settled, with no generative model.
//
// Tiers (labels are deliberate; see docs and the UI legend):
//   own      a run of >= THRESHOLDS.ngram shared words with a genuine passage
//            (journal entry, dossier quote, dossier evidence quote). The span
//            is the shared RUN only, never the whole sentence.
//   near     a sentence (not wholly covered by an own run) whose best
//            sentence-level cosine against the genuine passage units is
//            >= THRESHOLDS.near. It means "close to what a passage says"; it
//            does not mean the passage says the same thing.
//   profile  no genuine passage, but the sentence matches the character's
//            model-written profile (anchor, psyche, own world, prompt, story,
//            evidence notes) by a shared run or cosine >= THRESHOLDS.profile.
//   (none)   unmarked: the model's own wording for this character.
//
// Narrated stage business (*...*, standalone bracketed asides) is excluded
// from runs and from sentence counts.
//
// The passage index (data/index/<id>.passages.json) holds vectors, unit
// offsets, entry keys and hashes - never text. It is built lazily in the
// background and never blocks a reply: until it is ready only the verbatim
// tier is computed and the result says so (semantic: "building").
// For a protected corpus or a living twin the embedder must be local.
// ---------------------------------------------------------------------------
import { createHash, createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveEmbedder } from "./retrieval.js";
import { corpusProtected, corpusSeatRequiresLocal, isLivingTwin, twinRequiresLocal } from "./twin/consent.js";

/** Every threshold in one place; recorded in every result. */
export const THRESHOLDS = Object.freeze({
  ngram: 8, // shared words for the own tier (0 false positives in 835 control sentences)
  near: 0.8, // sentence cosine vs genuine passage units
  profile: 0.8, // sentence cosine vs profile units (same embedder)
  unitChars: 60, // passage sentence units are merged up to at least this length
  maxSources: 3,
  excerptWords: 40,
});
export const ATTRIBUTION_VERSION = 1;

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const GENUINE_KEY = /^(journal:[A-Za-z0-9_-]{1,80}|quote:\d{1,6}|evidence:\d{1,6})$/;
const SPEC_KEY = /^spec:[A-Za-z0-9_.-]{1,160}$/;
const EMBED_BATCH = 64;
const SIGNATURE_TTL_MS = 3000;
const INDEX_FORMAT = 1;

// ---------------------------------------------------------------- config
let rootOverride = null;
let embedderOverride; // undefined = resolve normally; null = none; object = use it
let secretCache = null;
let warnedOnce = false;

/** Tests: point the engine at a fixture tree (characters/, data/index/). */
export function setAttributionRoot(dir) {
  rootOverride = dir || null;
  corpora.clear();
  indexes.clear();
  secretCache = null;
}
/** Tests and scripts: force an embedder ({id, embed(texts, kind)}) or null for none. */
export function setAttributionEmbedder(embedder) {
  embedderOverride = embedder;
}
const root = () => rootOverride || process.cwd();
const charactersDir = () => path.join(root(), "characters");
const indexDir = () => path.join(root(), "data", "index");

export function assertAttributionId(id) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) throw Object.assign(new Error("Invalid character id"), { statusCode: 400 });
  return id;
}

/** settings.attribution with defaults (settings.js may not carry the block yet). */
export function attributionSettings(settings = {}) {
  const raw = settings && typeof settings.attribution === "object" && settings.attribution ? settings.attribution : {};
  return {
    enabled: raw.enabled !== false,
    protectedPassages: raw.protectedPassages === "excerpt" ? "excerpt" : "full",
  };
}

export function logAttributionFailureOnce(error) {
  if (warnedOnce) return;
  warnedOnce = true;
  console.error("Attribution failed (further failures are not logged):", error?.message || error);
}

// ---------------------------------------------------------------- hashing
const sha1 = (text) => createHash("sha1").update(text).digest("hex").slice(0, 16);

/**
 * The text hash the client recomputes to tell whether an attribution belongs
 * to the text it holds: FNV-1a 32 over UTF-16 code units, plus the length.
 * (src/lib/attribution.ts carries the same function.)
 */
export function textHash(text) {
  const s = String(text ?? "");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${s.length.toString(36)}-${h.toString(16).padStart(8, "0")}`;
}

// ---------------------------------------------------------------- tokens
const APOS = /[‘’ʼ]/g;
/** Word tokens with character offsets into the original string. */
export function tokenize(text) {
  const t = String(text || "").replace(APOS, "'"); // same length: offsets hold
  const out = [];
  const re = /[A-Za-z0-9À-ɏ]+(?:'[A-Za-z]+)*/g;
  let m;
  while ((m = re.exec(t))) out.push({ w: m[0].toLowerCase(), s: m.index, e: m.index + m[0].length });
  return out;
}

// ---------------------------------------------------------------- sentences
const ABBR = new Set(["mr", "mrs", "ms", "dr", "st", "prof", "rev", "sr", "jr", "vs", "etc", "e.g", "i.e", "cf", "p", "pp", "no", "vol", "ch", "fig", "mt", "ft", "co", "inc", "ltd", "u.s", "u.k", "a.m", "p.m", "viz", "op", "ed", "eds", "gen", "col", "capt", "lt", "sgt", "hon", "esq"]);

/**
 * Split text into sentences and stage business, with offsets into `text`.
 * Returns [{ s, e, kind: "speech" | "stage", text }] in order.
 */
export function splitSentences(text) {
  const src = String(text || "");
  const spans = [];
  const stage = [];
  const reAst = /\*[^*\n]+\*/g;
  let m;
  while ((m = reAst.exec(src))) stage.push({ s: m.index, e: m.index + m[0].length });
  // A standalone bracketed aside: at the start, or after a sentence end, and
  // followed by the end or a new sentence.
  const reParen = /(^|[.!?\n"”]\s*|^\s*)([(\[][^()\[\]\n]{2,}[)\]])(?=\s*($|\n|[A-Z"“*(]))/g;
  while ((m = reParen.exec(src))) {
    const s = m.index + m[1].length;
    const e = s + m[2].length;
    if (!stage.some((x) => s < x.e && e > x.s)) stage.push({ s, e });
  }
  stage.sort((a, b) => a.s - b.s);
  let cursor = 0;
  const regions = [];
  for (const st of stage) {
    if (st.s > cursor) regions.push({ s: cursor, e: st.s });
    spans.push({ ...st, kind: "stage" });
    cursor = Math.max(cursor, st.e);
  }
  if (cursor < src.length) regions.push({ s: cursor, e: src.length });
  for (const r of regions) {
    const seg = src.slice(r.s, r.e);
    let start = 0;
    for (let i = 0; i < seg.length; i++) {
      const c = seg[i];
      let boundary = false;
      let end = i + 1;
      if (c === "\n" && seg[i + 1] === "\n") {
        boundary = true;
        end = i;
      } else if (c === "." || c === "!" || c === "?" || c === "…") {
        let j = i + 1;
        while (j < seg.length && /[.!?…"'”’)\]]/.test(seg[j])) j++;
        if (j >= seg.length || /\s/.test(seg[j])) {
          let k = j;
          while (k < seg.length && /\s/.test(seg[k])) k++;
          const nextOk = k >= seg.length || /[A-Z0-9"“'‘(\[*—-]/.test(seg[k]);
          const before = seg.slice(start, i + 1).match(/([A-Za-z.]+)\.$/);
          const raw = before ? before[1].replace(/\.$/, "") : "";
          const isAbbr = c === "." && (ABBR.has(raw.toLowerCase()) || /^([A-Z]\.)*[A-Z]$/.test(raw));
          if (nextOk && !isAbbr) {
            boundary = true;
            end = j;
            i = j - 1;
          }
        }
      }
      if (boundary) {
        pushSpeech(spans, src, r.s + start, r.s + end);
        start = end;
      }
    }
    pushSpeech(spans, src, r.s + start, r.e);
  }
  spans.sort((a, b) => a.s - b.s);
  return spans.map((x) => ({ ...x, text: src.slice(x.s, x.e) }));
}
function pushSpeech(spans, src, s, e) {
  while (s < e && /\s/.test(src[s])) s++;
  while (e > s && /\s/.test(src[e - 1])) e--;
  if (e - s < 2) return;
  if (!/[A-Za-zÀ-ɏ]/.test(src.slice(s, e))) return;
  spans.push({ s, e, kind: "speech" });
}

/** Passage units: sentences merged until each is >= unitChars, as [start, end] pairs. */
export function passageUnits(text, { whole = false } = {}) {
  const src = String(text || "");
  if (!src.trim()) return [];
  if (whole && src.length <= 1000) {
    let s = 0;
    let e = src.length;
    while (s < e && /\s/.test(src[s])) s++;
    while (e > s && /\s/.test(src[e - 1])) e--;
    return e > s ? [[s, e]] : [];
  }
  const out = [];
  let cur = null;
  for (const x of splitSentences(src)) {
    if (!cur) cur = [x.s, x.e];
    else cur[1] = x.e;
    if (cur[1] - cur[0] >= THRESHOLDS.unitChars) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out;
}

// ---------------------------------------------------------------- n-gram index
const N = 3;
function buildNgram(docs) {
  const map = new Map();
  const tok = docs.map((doc) => {
    const toks = tokenize(doc.text);
    return { words: toks.map((t) => t.w), s: Int32Array.from(toks, (t) => t.s), e: Int32Array.from(toks, (t) => t.e) };
  });
  tok.forEach((d, di) => {
    for (let p = 0; p + N <= d.words.length; p++) {
      const k = `${d.words[p]} ${d.words[p + 1]} ${d.words[p + 2]}`;
      let a = map.get(k);
      if (!a) map.set(k, (a = []));
      a.push(di, p);
    }
  });
  return { docs, tok, map };
}

/** Longest run starting at q[i] over the index: [{ doc, p, len }] (len >= 3). */
function runsAt(index, q, i) {
  if (i + N > q.length) return [];
  const a = index.map.get(`${q[i].w} ${q[i + 1].w} ${q[i + 2].w}`);
  if (!a) return [];
  const out = [];
  for (let x = 0; x < a.length; x += 2) {
    const di = a[x];
    const p = a[x + 1];
    const dw = index.tok[di].words;
    let L = N;
    while (i + L < q.length && p + L < dw.length && q[i + L].w === dw[p + L]) L++;
    out.push({ doc: di, p, len: L });
  }
  return out;
}

/** Non-overlapping maximal shared runs of >= min words between q and the index. */
function findRuns(index, q, min) {
  const runs = [];
  let i = 0;
  while (i + min <= q.length) {
    const hits = runsAt(index, q, i);
    let best = 0;
    for (const h of hits) if (h.len > best) best = h.len;
    if (best >= min) {
      runs.push({ qi: i, len: best, hits: hits.filter((h) => h.len >= min).sort((a, b) => b.len - a.len) });
      i += best;
    } else {
      i += 1;
    }
  }
  return runs;
}

// ---------------------------------------------------------------- corpus
function readJsonSafe(file) {
  try {
    const text = readFileSync(file, "utf8");
    return text.trim() ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}
function readTextSafe(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function readConsentSync(id) {
  return readJsonSafe(path.join(charactersDir(), id, "consent.json"));
}

/** True when this character's corpus must never meet a cloud embedder. */
export function requiresLocalEmbedder(consent) {
  if (!consent) return false;
  return corpusProtected(consent) || twinRequiresLocal(consent) || corpusSeatRequiresLocal(consent, "embed");
}

/** A journal entry's own label, from its import label (first line of `question`). */
export function entryTitle(question) {
  const first = String(question || "").split(/\r?\n/)[0].trim();
  if (!first) return null;
  const tagged = /\s—\s(.+?)\s*\[[A-Z]-\d{3}[a-z]?\]/.exec(first);
  const title = (tagged ? tagged[1] : first).replace(/\s*\(imported\b.*$/i, "").trim();
  return title ? title.slice(0, 160) : null;
}

function yearTag(tags) {
  if (!Array.isArray(tags)) return null;
  const y = tags.find((t) => typeof t === "string" && /^\d{4}$/.test(t));
  return y || null;
}

function cleanString(v, cap = 200) {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, cap) : null;
}

/**
 * characters/<id>/sources.json — an optional bibliographic catalogue:
 *   { "<sourceId>": { title, year, kind, register, citation,
 *                     registers?: { "<register>": { title, kind, citation } } } }
 * Labels only; nothing reads it but this engine (never a prompt or a bundle).
 * `registers` overrides the entry for one register when a source id covers two
 * works (e.g. a printed report and a printed dialogue under one id).
 */
function catalogueEntry(v) {
  return { title: cleanString(v.title), year: cleanString(String(v.year ?? ""), 20), kind: cleanString(v.kind, 60), register: cleanString(v.register, 60), citation: cleanString(v.citation, 240) };
}
function readCatalogue(dir) {
  const raw = readJsonSafe(path.join(dir, "sources.json"));
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [sid, v] of Object.entries(raw)) {
    if (!v || typeof v !== "object" || sid.startsWith("_")) continue;
    const entry = catalogueEntry(v);
    if (v.registers && typeof v.registers === "object") {
      entry.registers = {};
      for (const [reg, sub] of Object.entries(v.registers)) {
        if (sub && typeof sub === "object") entry.registers[reg] = Object.fromEntries(Object.entries(catalogueEntry({ ...v, ...sub })).filter(([, x]) => x !== null));
      }
    }
    out[sid] = entry;
  }
  return out;
}

function flattenSpec(value, loc, out) {
  if (typeof value === "string") {
    if (value.trim().length >= 20) out.push({ loc, text: value });
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => flattenSpec(v, `${loc}.${i}`, out));
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) flattenSpec(v, `${loc}.${String(k).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40)}`, out);
  }
  return out;
}
/** "anchor.chronology.3" -> "anchor.chronology" (the location a reader can find). */
function specLocation(loc) {
  return loc.replace(/(\.\d+)+$/, "").replace(/\.\d+\./g, ".");
}

function corpusSignature(id) {
  const dir = path.join(charactersDir(), id);
  const parts = [];
  for (const f of ["consent.json", "dossier.json", "anchor.json", "psyche.json", "world.json", "prompt.md", "story.md", "sources.json"]) {
    try {
      const st = statSync(path.join(dir, f));
      parts.push(`${f}:${st.size}:${st.mtimeMs}`);
    } catch {
      parts.push(`${f}:-`);
    }
  }
  const entriesDir = path.join(dir, "journal", "entries");
  try {
    const names = readdirSync(entriesDir).filter((n) => n.endsWith(".json")).sort();
    let acc = 0;
    let size = 0;
    for (const n of names) {
      const st = statSync(path.join(entriesDir, n));
      acc = (acc + st.mtimeMs) % 1e15;
      size += st.size;
    }
    parts.push(`journal:${names.length}:${size}:${acc}`);
  } catch {
    parts.push("journal:-");
  }
  return sha1(parts.join("|"));
}

const corpora = new Map(); // id -> { checkedAt, sig, corpus }

function buildCorpus(id) {
  const dir = path.join(charactersDir(), id);
  const consent = readConsentSync(id);
  const catalogue = readCatalogue(dir);
  const genuine = [];
  let badEntries = 0;
  const entriesDir = path.join(dir, "journal", "entries");
  let names = [];
  try {
    names = readdirSync(entriesDir).filter((n) => n.endsWith(".json")).sort();
  } catch {
    names = [];
  }
  const journalById = new Map();
  for (const name of names) {
    const entry = readJsonSafe(path.join(entriesDir, name));
    if (!entry || typeof entry !== "object") {
      badEntries += 1;
      continue;
    }
    const text = typeof entry.transcript === "string" ? entry.transcript : "";
    const eid = typeof entry.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(entry.id) ? entry.id : name.replace(/\.json$/, "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
    if (!text.trim() || !eid) continue;
    const pv = entry.provenance && typeof entry.provenance === "object" ? entry.provenance : {};
    const sourceId = cleanString(pv.sourceId, 40);
    const register = cleanString(pv.register, 40);
    const base = sourceId ? catalogue[sourceId] : null;
    const cat = base && register && base.registers?.[register] ? { ...base, ...base.registers[register] } : base;
    const title = entryTitle(entry.question);
    const meta = {
      label: cat?.citation || (cat?.title ? `${cat.title}${cat.year ? ` (${cat.year})` : ""}` : null) || title || sourceId || "Journal entry",
      title: title || null,
      date: cleanString(pv.date, 20) || yearTag(entry.tags),
      page: pv.page !== undefined && pv.page !== null ? String(pv.page).slice(0, 40) : null,
      sourceId,
      register: register || cat?.register || null,
      locator: typeof pv.file === "string" && pv.file ? { file: pv.file.slice(0, 300), from: Number.isFinite(pv.from) ? pv.from : null, to: Number.isFinite(pv.to) ? pv.to : null, page: pv.page !== undefined && pv.page !== null ? String(pv.page).slice(0, 40) : null } : null,
    };
    if (meta.title && meta.title === meta.label) meta.title = null;
    const doc = { key: `journal:${eid}`, kind: "journal", text, hash: sha1(text), meta };
    genuine.push(doc);
    journalById.set(eid, doc);
  }
  const journalNgram = buildNgram(genuine);
  const isDup = (text) => {
    const q = tokenize(text);
    if (q.length < N) return null;
    for (const h of runsAt(journalNgram, q, 0)) if (h.len >= q.length) return h;
    return null;
  };
  const dossier = readJsonSafe(path.join(dir, "dossier.json")) || {};
  const quotes = Array.isArray(dossier.quotes) ? dossier.quotes : [];
  quotes.forEach((q, i) => {
    const text = typeof q === "string" ? q : "";
    if (!text.trim() || isDup(text)) return;
    genuine.push({ key: `quote:${i}`, kind: "quote", text, hash: sha1(text), meta: { label: "Dossier quotation", title: null, date: null, page: null, sourceId: null, register: null, locator: null } });
  });
  const evidence = Array.isArray(dossier.evidence) ? dossier.evidence : [];
  const spec = [];
  evidence.forEach((ev, i) => {
    if (!ev || typeof ev !== "object") return;
    if (typeof ev.note === "string" && ev.note.trim().length >= 20) spec.push({ key: `spec:evidence-note.${i}`, kind: "spec", location: "dossier.evidence-note", text: ev.note, hash: sha1(ev.note) });
    const text = typeof ev.quote === "string" ? ev.quote : "";
    if (!text.trim() || isDup(text)) return;
    const from = ev.from && typeof ev.from === "object" ? ev.from : null;
    const linked = from && typeof from.entryId === "string" ? journalById.get(from.entryId) : null;
    const meta = linked
      ? { ...linked.meta, locator: null }
      : { label: "Dossier evidence", title: null, date: cleanString(from?.date, 20), page: null, sourceId: cleanString(from?.sourceId, 40), register: cleanString(from?.register, 40), locator: null };
    genuine.push({ key: `evidence:${i}`, kind: "evidence", text, hash: sha1(text), meta });
  });

  // The model-written profile.
  for (const [file, loc] of [["anchor.json", "anchor"], ["psyche.json", "psyche"]]) {
    const value = readJsonSafe(path.join(dir, file));
    if (!value) continue;
    for (const item of flattenSpec(value, loc, [])) spec.push({ key: `spec:${item.loc}`.slice(0, 165), kind: "spec", location: specLocation(item.loc), text: item.text, hash: sha1(item.text) });
  }
  const world = readJsonSafe(path.join(dir, "world.json"));
  for (const entry of Array.isArray(world?.entries) ? world.entries : []) {
    const wid = String(entry?.id || "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60);
    const text = `${entry?.title || ""}\n${entry?.content || ""}`.trim();
    if (wid && text.length >= 20) spec.push({ key: `spec:world.${wid}`, kind: "spec", location: `world.${wid}`, text, hash: sha1(text) });
  }
  for (const [file, loc] of [["prompt.md", "prompt"], ["story.md", "story"]]) {
    const text = readTextSafe(path.join(dir, file));
    if (text.trim()) spec.push({ key: `spec:${loc}`, kind: "spec", location: loc, text, hash: sha1(text) });
  }
  // Keys are unique by construction except a pathological flatten collision.
  const seen = new Set();
  const specUnique = spec.filter((d) => (seen.has(d.key) ? false : (seen.add(d.key), true)));

  const byKey = new Map(genuine.map((d) => [d.key, d]));
  const hash = sha1([...genuine, ...specUnique].map((d) => `${d.key}:${d.hash}`).join("|"));
  return {
    id,
    consent,
    living: isLivingTwin(consent),
    protected: corpusProtected(consent),
    genuine,
    spec: specUnique,
    byKey,
    specByKey: new Map(specUnique.map((d) => [d.key, d])),
    badEntries,
    hash,
    counts: {
      journal: genuine.filter((d) => d.kind === "journal").length,
      quote: genuine.filter((d) => d.kind === "quote").length,
      evidence: genuine.filter((d) => d.kind === "evidence").length,
      spec: specUnique.length,
    },
    ngram: buildNgram(genuine),
    specNgram: buildNgram(specUnique),
  };
}

/** The character's attribution corpus (cached; re-read when files change). */
export function loadCorpus(id) {
  assertAttributionId(id);
  if (!existsSync(path.join(charactersDir(), id))) throw Object.assign(new Error("Unknown character"), { statusCode: 404 });
  const now = Date.now();
  const cached = corpora.get(id);
  if (cached && now - cached.checkedAt < SIGNATURE_TTL_MS) return cached.corpus;
  const sig = corpusSignature(id);
  if (cached && cached.sig === sig) {
    cached.checkedAt = now;
    return cached.corpus;
  }
  const corpus = buildCorpus(id);
  corpora.set(id, { checkedAt: now, sig, corpus });
  return corpus;
}

// ---------------------------------------------------------------- embedder
/** The embedder for this corpus, or null (none, or only a cloud one for a local-only corpus). */
export async function attributionEmbedder(corpus, settings = {}) {
  let embedder;
  if (embedderOverride !== undefined) embedder = embedderOverride;
  else {
    try {
      embedder = await resolveEmbedder(settings);
    } catch {
      embedder = null;
    }
  }
  if (!embedder) return null;
  if (!String(embedder.id || "").startsWith("ollama:") && requiresLocalEmbedder(corpus.consent)) return null;
  return embedder;
}

function normalize(v) {
  const out = new Float32Array(v.length);
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  s = Math.sqrt(s) || 1;
  for (let i = 0; i < v.length; i++) out[i] = v[i] / s;
  return out;
}
function encodeVectors(list) {
  const dims = list[0]?.length || 0;
  const flat = new Float32Array(list.length * dims);
  list.forEach((v, i) => flat.set(v, i * dims));
  return Buffer.from(flat.buffer).toString("base64");
}
function decodeVectors(b64, n, dims) {
  const buf = Buffer.from(b64, "base64");
  if (buf.length !== n * dims * 4) return null;
  const copy = new Uint8Array(buf.length);
  copy.set(buf);
  return new Float32Array(copy.buffer);
}

// ---------------------------------------------------------------- passage index
const indexes = new Map(); // id -> state
let buildChain = Promise.resolve();

function indexFile(id) {
  return path.join(indexDir(), `${assertAttributionId(id)}.passages.json`);
}

function indexableDocs(corpus) {
  return [...corpus.genuine.map((d) => ({ doc: d, spec: false })), ...corpus.spec.map((d) => ({ doc: d, spec: true }))];
}

function assemble(corpus, embedderId, groups, dims) {
  const order = indexableDocs(corpus);
  let n = 0;
  for (const { doc } of order) n += groups[doc.key]?.units.length || 0;
  const matrix = new Float32Array(n * dims);
  const unitGroup = new Int32Array(n);
  const unitS = new Int32Array(n);
  const unitE = new Int32Array(n);
  const groupKeys = [];
  const groupSpec = [];
  let at = 0;
  order.forEach(({ doc, spec }) => {
    const g = groups[doc.key];
    if (!g || !g.units.length) return;
    const vecs = decodeVectors(g.vec, g.units.length, dims);
    if (!vecs) return;
    const gi = groupKeys.length;
    groupKeys.push(doc.key);
    groupSpec.push(spec);
    matrix.set(vecs, at * dims);
    g.units.forEach(([s, e], j) => {
      unitGroup[at + j] = gi;
      unitS[at + j] = s;
      unitE[at + j] = e;
    });
    at += g.units.length;
  });
  return { status: "ready", corpusHash: corpus.hash, embedderId, dims, n: at, matrix: matrix.subarray(0, at * dims), unitGroup, unitS, unitE, groupKeys, groupSpec };
}

async function writeIndexFile(id, payload) {
  await mkdir(indexDir(), { recursive: true });
  const file = indexFile(id);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(payload), "utf8");
  await rename(tmp, file);
}

/** Build (or incrementally refresh) the passage index. Embeds only changed groups. */
export async function buildPassageIndex(corpus, embedder, { onProgress, onPhase } = {}) {
  let stored = null;
  try {
    stored = JSON.parse(await readFile(indexFile(corpus.id), "utf8"));
  } catch {
    stored = null;
  }
  const usable = stored && stored.formatVersion === INDEX_FORMAT && stored.embedder === embedder.id && stored.groups && typeof stored.groups === "object";
  const groups = {};
  const todo = [];
  let dims = usable ? stored.dims || 0 : 0;
  for (const { doc } of indexableDocs(corpus)) {
    const units = passageUnits(doc.text, { whole: doc.kind === "quote" });
    if (!units.length) continue;
    const old = usable ? stored.groups[doc.key] : null;
    if (old && old.hash === doc.hash && Array.isArray(old.units) && old.units.length === units.length && typeof old.vec === "string") groups[doc.key] = old;
    else todo.push({ doc, units });
  }
  const t0 = Date.now();
  let embedded = 0;
  const total = todo.reduce((a, t) => a + t.units.length, 0);
  if (total) onPhase?.("embedding");
  const flush = async () => {
    await writeIndexFile(corpus.id, { formatVersion: INDEX_FORMAT, embedder: embedder.id, dims, updatedAt: new Date().toISOString(), note: "vectors, unit offsets, entry keys and hashes only; no text", groups });
  };
  let sinceFlush = 0;
  // Embed group by group, batching units across groups.
  let pending = [];
  const drain = async () => {
    if (!pending.length) return;
    const batch = pending;
    pending = [];
    const vectors = await embedder.embed(batch.map((b) => b.text), "document");
    batch.forEach((b, i) => {
      const v = vectors[i];
      if (!Array.isArray(v) && !(v instanceof Float32Array)) throw new Error("embedder returned no vector");
      if (!dims) dims = v.length;
      b.slot.vecs[b.j] = normalize(v);
    });
    embedded += batch.length;
    onProgress?.({ embedded, total });
    // Complete groups are committed.
    for (const b of batch) {
      const slot = b.slot;
      if (!slot.done && slot.vecs.every(Boolean)) {
        slot.done = true;
        groups[slot.doc.key] = { hash: slot.doc.hash, units: slot.units, vec: encodeVectors(slot.vecs) };
      }
    }
    sinceFlush += batch.length;
    if (sinceFlush >= 1500) {
      sinceFlush = 0;
      await flush();
    }
  };
  for (const item of todo) {
    const slot = { doc: item.doc, units: item.units, vecs: new Array(item.units.length).fill(null), done: false };
    for (let j = 0; j < item.units.length; j++) {
      pending.push({ slot, j, text: item.doc.text.slice(item.units[j][0], item.units[j][1]).slice(0, 4000) });
      if (pending.length >= EMBED_BATCH) await drain();
    }
  }
  await drain();
  const live = new Set(indexableDocs(corpus).map(({ doc }) => doc.key));
  const changed = todo.length > 0 || !usable || Object.keys(stored.groups).some((k) => !live.has(k));
  if (changed) await flush();
  return { state: assemble(corpus, embedder.id, groups, dims), embedded, ms: Date.now() - t0 };
}

/**
 * The semantic index state for a corpus: { status: "ready", ... } or
 * { status: "building" | "unavailable" | "error" }. Starts a background build
 * when needed; never waits longer than `waitMs` for it.
 */
export async function semanticIndex(corpus, embedder, { waitMs = 0, start = true } = {}) {
  if (!embedder) return { status: "unavailable" };
  const st = indexes.get(corpus.id);
  if (st && st.status === "ready" && st.corpusHash === corpus.hash && st.embedderId === embedder.id) return st;
  if (st && st.status === "building" && st.corpusHash === corpus.hash && st.embedderId === embedder.id) {
    // Wait only while the build may be a disk load; never for an embedding run.
    if (waitMs > 0 && st.phase === "loading") await Promise.race([st.promise, sleep(waitMs)]);
    const now = indexes.get(corpus.id);
    return now?.status === "ready" && now.corpusHash === corpus.hash ? now : { status: "building", progress: now?.progress || null };
  }
  if (st && st.status === "error" && st.corpusHash === corpus.hash && st.embedderId === embedder.id && Date.now() - st.at < 60_000) return { status: "unavailable", error: st.error };
  if (!start) return { status: "building" };
  const building = { status: "building", phase: "loading", corpusHash: corpus.hash, embedderId: embedder.id, progress: null, startedAt: Date.now() };
  building.promise = (buildChain = buildChain.catch(() => {}).then(async () => {
    try {
      const { state, embedded, ms } = await buildPassageIndex(corpus, embedder, { onProgress: (p) => (building.progress = p), onPhase: (phase) => (building.phase = phase) });
      if (embedded) console.log(`[attribution] ${corpus.id}: passage index ${state.n} units (${embedded} embedded) in ${ms} ms`);
      if (indexes.get(corpus.id) === building) indexes.set(corpus.id, state);
    } catch (error) {
      console.error(`[attribution] ${corpus.id}: passage index build failed: ${error?.message || error}`);
      if (indexes.get(corpus.id) === building) indexes.set(corpus.id, { status: "error", corpusHash: corpus.hash, embedderId: embedder.id, error: String(error?.message || error).slice(0, 200), at: Date.now() });
    }
  }));
  indexes.set(corpus.id, building);
  if (waitMs > 0) {
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline && indexes.get(corpus.id) === building && building.phase === "loading") await Promise.race([building.promise, sleep(25)]);
  }
  const now = indexes.get(corpus.id);
  return now?.status === "ready" && now.corpusHash === corpus.hash ? now : { status: "building", progress: building.progress };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// ---------------------------------------------------------------- signing
function secret() {
  if (secretCache) return secretCache;
  if (process.env.THESPIS_ATTRIBUTION_SECRET) return (secretCache = process.env.THESPIS_ATTRIBUTION_SECRET);
  const file = path.join(indexDir(), ".attribution-secret");
  try {
    const s = readFileSync(file, "utf8").trim();
    if (s.length >= 32) return (secretCache = s);
  } catch {
    // create below
  }
  const s = randomBytes(32).toString("hex");
  try {
    mkdirSync(indexDir(), { recursive: true });
    writeFileSync(file, s, { encoding: "utf8", flag: "wx" });
  } catch {
    // a per-process secret still works until restart
  }
  return (secretCache = s);
}
/** Ticket for one issued match: lets the excerpt mode serve exactly what was issued. */
export function matchTicket(id, key, start, end) {
  return createHmac("sha256", secret()).update(`${id}|${key}|${start}|${end}`).digest("hex").slice(0, 20);
}

// ---------------------------------------------------------------- attribute
function sourceFor(corpus, doc, score, match) {
  const m = doc.meta || {};
  const out = { kind: doc.kind, key: doc.key, label: m.label || "Source", score: Math.round(score * 1000) / 1000 };
  if (m.title) out.title = m.title;
  if (m.date) out.date = m.date;
  if (m.page) out.page = m.page;
  if (m.sourceId) out.sourceId = m.sourceId;
  if (match) {
    out.match = { start: match.start, end: match.end };
    out.t = matchTicket(corpus.id, doc.key, match.start, match.end);
  }
  return out;
}
function specSource(doc, score) {
  return { kind: "spec", key: doc.key, label: `Written profile: ${doc.location}`, location: doc.location, score: Math.round(score * 1000) / 1000 };
}

function trimSpan(text, s, e) {
  while (s < e && /[\s,;:—–-]/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  return [s, e];
}

/** Best-first per-group scores >= floor for one query vector: [{ g, unit, score }]. */
function scoreUnits(state, q, floor, wantSpec) {
  const { matrix, dims, n, unitGroup, groupSpec } = state;
  const bestByGroup = new Map();
  for (let u = 0; u < n; u++) {
    const g = unitGroup[u];
    if (groupSpec[g] !== wantSpec) continue;
    let s = 0;
    const off = u * dims;
    for (let i = 0; i < dims; i++) s += q[i] * matrix[off + i];
    if (s < floor) continue;
    const prev = bestByGroup.get(g);
    if (!prev || s > prev.score) bestByGroup.set(g, { g, unit: u, score: s });
  }
  return [...bestByGroup.values()].sort((a, b) => b.score - a.score);
}

/**
 * Attribute one reply. Never throws for an unknown embedder or a slow index:
 * the semantic tiers are simply left out and `semantic` says why.
 * options: { settings, deadline (epoch ms), embedder (override) }
 */
export async function attributeReply(id, text, { settings = {}, deadline = Infinity, embedder: forced } = {}) {
  const corpus = loadCorpus(id);
  const src = String(text ?? "");
  const parts = splitSentences(src);
  const speech = parts.filter((p) => p.kind === "speech");
  const stage = parts.filter((p) => p.kind === "stage");
  const result = {
    v: ATTRIBUTION_VERSION,
    textHash: textHash(src),
    embedder: null,
    semantic: "unavailable",
    thresholds: { ngram: THRESHOLDS.ngram, near: THRESHOLDS.near, profile: THRESHOLDS.profile },
    summary: { speech: speech.length, own: 0, near: 0, profile: 0, none: speech.length, stage: stage.length, sourcedShare: 0 },
    spans: [],
  };
  const hasGenuine = corpus.genuine.length > 0;
  if (!hasGenuine) result.noSources = true;
  if (!speech.length) return result;

  // --- own runs, per speech region (stage business is a barrier)
  const regions = [];
  {
    let cursor = 0;
    for (const st of stage) {
      if (st.s > cursor) regions.push([cursor, st.s]);
      cursor = Math.max(cursor, st.e);
    }
    if (cursor < src.length) regions.push([cursor, src.length]);
  }
  const allToks = tokenize(src);
  const ownRuns = []; // { s, e, words, sources }
  const specRuns = [];
  for (const [rs, re] of regions) {
    const q = allToks.filter((t) => t.s >= rs && t.e <= re);
    if (hasGenuine) {
      for (const run of findRuns(corpus.ngram, q, THRESHOLDS.ngram)) {
        const seen = new Set();
        const sources = [];
        for (const h of run.hits) {
          const doc = corpus.ngram.docs[h.doc];
          if (seen.has(doc.key)) continue;
          seen.add(doc.key);
          if (sources.length >= THRESHOLDS.maxSources) continue;
          const tok = corpus.ngram.tok[h.doc];
          sources.push(sourceFor(corpus, doc, h.len / run.len, { start: tok.s[h.p], end: tok.e[h.p + h.len - 1] }));
        }
        ownRuns.push({ s: q[run.qi].s, e: q[run.qi + run.len - 1].e, words: run.len, sources, more: seen.size > sources.length ? seen.size - sources.length : undefined });
      }
    }
    for (const run of findRuns(corpus.specNgram, q, THRESHOLDS.ngram)) {
      const doc = corpus.specNgram.docs[run.hits[0].doc];
      specRuns.push({ s: q[run.qi].s, e: q[run.qi + run.len - 1].e, words: run.len, doc });
    }
  }

  // --- per-sentence bookkeeping
  const sent = speech.map((p) => {
    const toks = allToks.filter((t) => t.s >= p.s && t.e <= p.e);
    const runs = ownRuns.filter((r) => r.s < p.e && r.e > p.s);
    const covered = toks.filter((t) => runs.some((r) => t.s >= r.s && t.e <= r.e)).length;
    return { ...p, toks, runs, whollyOwn: toks.length > 0 && covered === toks.length, tier: runs.length ? "own" : "none", near: null, profile: null };
  });

  // --- semantic tiers
  let embedder = null;
  if (forced !== undefined) embedder = forced;
  else embedder = await attributionEmbedder(corpus, settings);
  if (embedder) result.embedder = embedder.id;
  let state = { status: "unavailable" };
  // No genuine text: nothing to trace, so no passage index is built for it
  // (a profile run is still reported, for scripts; the UI shows no marks).
  if (embedder && hasGenuine) {
    const remaining = deadline - Date.now();
    state = await semanticIndex(corpus, embedder, { waitMs: Math.min(1200, Math.max(0, remaining - 1500)) });
  }
  result.semantic = state.status === "ready" ? "ready" : state.status === "building" ? "building" : "unavailable";
  if (state.status === "ready") {
    const queries = sent.filter((x) => !x.whollyOwn);
    if (queries.length) {
      try {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw Object.assign(new Error("deadline"), { timeout: true });
        const embedCall = embedder.embed(queries.map((x) => x.text.slice(0, 2000)), "query");
        const vectors = Number.isFinite(remaining)
          ? await Promise.race([embedCall, sleep(remaining).then(() => { throw Object.assign(new Error("deadline"), { timeout: true }); })])
          : await embedCall;
        queries.forEach((x, i) => {
          const v = vectors[i];
          if (!v || !v.length || v.length !== state.dims) return;
          const qv = normalize(v);
          const near = hasGenuine ? scoreUnits(state, qv, THRESHOLDS.near, false) : [];
          if (near.length) {
            x.near = near;
            return;
          }
          if (!x.runs.length) {
            const prof = scoreUnits(state, qv, THRESHOLDS.profile, true);
            if (prof.length) x.profile = prof;
          }
        });
      } catch (error) {
        if (error?.timeout) {
          result.semantic = "unavailable";
          result.semanticNote = "timed out";
        } else throw error;
      }
    }
  } else if (state.progress) {
    result.progress = state.progress;
  }

  // --- spans
  const spans = [];
  for (const r of ownRuns) {
    const touched = sent.filter((x) => r.s < x.e && r.e > x.s);
    spans.push({ start: r.s, end: r.e, tier: "own", score: 1, words: r.words, sentence: touched.length ? { start: touched[0].s, end: touched[touched.length - 1].e } : undefined, sources: r.sources, more: r.more });
  }
  for (const x of sent) {
    if (x.near) {
      const sources = x.near.slice(0, THRESHOLDS.maxSources).map((h) => {
        const doc = corpus.byKey.get(state.groupKeys[h.g]);
        return doc ? sourceFor(corpus, doc, h.score, { start: state.unitS[h.unit], end: state.unitE[h.unit] }) : null;
      }).filter(Boolean);
      if (!sources.length) continue;
      if (!x.runs.length) x.tier = "near";
      // The sentence minus its own runs.
      let cursor = x.s;
      const pieces = [];
      for (const r of [...x.runs].sort((a, b) => a.s - b.s)) {
        if (r.s > cursor) pieces.push([cursor, Math.min(r.s, x.e)]);
        cursor = Math.max(cursor, r.e);
      }
      if (cursor < x.e) pieces.push([cursor, x.e]);
      for (const [ps, pe] of pieces) {
        const [s, e] = trimSpan(src, ps, pe);
        if (e - s < 2 || !/[A-Za-zÀ-ɏ]/.test(src.slice(s, e))) continue;
        spans.push({ start: s, end: e, tier: "near", score: Math.round(x.near[0].score * 1000) / 1000, sentence: { start: x.s, end: x.e }, sources, ...(x.near.length > sources.length ? { more: x.near.length - sources.length } : {}) });
      }
    } else if (!x.runs.length) {
      const run = specRuns.find((r) => r.s < x.e && r.e > x.s);
      if (run) {
        x.tier = "profile";
        const s = Math.max(run.s, x.s);
        const e = Math.min(run.e, x.e);
        spans.push({ start: s, end: e, tier: "profile", score: 1, words: run.words, sentence: { start: x.s, end: x.e }, sources: [specSource(run.doc, 1)] });
      } else if (x.profile) {
        x.tier = "profile";
        const sources = x.profile.slice(0, THRESHOLDS.maxSources).map((h) => {
          const doc = corpus.specByKey.get(state.groupKeys[h.g]);
          return doc ? specSource(doc, h.score) : null;
        }).filter(Boolean);
        if (sources.length) spans.push({ start: x.s, end: x.e, tier: "profile", score: Math.round(x.profile[0].score * 1000) / 1000, sentence: { start: x.s, end: x.e }, sources });
        else x.tier = "none";
      }
    }
  }
  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  // Defensive: never overlap (own runs win, as they were placed first in tier order).
  const clean = [];
  for (const span of spans) {
    const prev = clean[clean.length - 1];
    if (prev && span.start < prev.end) {
      if (span.end <= prev.end) continue;
      span.start = prev.end;
      const [s, e] = trimSpan(src, span.start, span.end);
      span.start = s;
      span.end = e;
      if (span.end - span.start < 2) continue;
    }
    for (const k of Object.keys(span)) if (span[k] === undefined) delete span[k];
    clean.push(span);
  }
  result.spans = clean;
  const counts = { own: 0, near: 0, profile: 0, none: 0 };
  for (const x of sent) counts[x.tier] += 1;
  result.summary = { speech: speech.length, ...counts, stage: stage.length, sourcedShare: Math.round(((counts.own + counts.near) / speech.length) * 1000) / 1000 };
  return result;
}

/** Status for the UI: whether anything can be traced, and the index state. Kicks a build. */
export async function attributionStatus(id, { settings = {} } = {}) {
  const corpus = loadCorpus(id);
  const cfg = attributionSettings(settings);
  const hasSources = corpus.genuine.length > 0;
  let semantic = "unavailable";
  let embedderId = null;
  let units = null;
  let progress = null;
  if (cfg.enabled && hasSources) {
    const embedder = await attributionEmbedder(corpus, settings);
    embedderId = embedder?.id || null;
    const st = await semanticIndex(corpus, embedder, { waitMs: 0 });
    semantic = st.status === "ready" ? "ready" : st.status === "building" ? "building" : "unavailable";
    if (st.status === "ready") units = st.n;
    progress = st.progress || null;
  }
  return { v: ATTRIBUTION_VERSION, enabled: cfg.enabled, hasSources, counts: corpus.counts, badEntries: corpus.badEntries, semantic, embedder: embedderId, units, progress, thresholds: { ngram: THRESHOLDS.ngram, near: THRESHOLDS.near, profile: THRESHOLDS.profile } };
}

/** Index summary for reports: { units, groups, embedder } or null. */
export function indexSummary(id) {
  const st = indexes.get(id);
  return st && st.status === "ready" ? { units: st.n, groups: st.groupKeys.length, embedder: st.embedderId, dims: st.dims } : null;
}

// ---------------------------------------------------------------- passages
export function isGenuineKey(key) {
  return typeof key === "string" && GENUINE_KEY.test(key);
}
export function isSpecKey(key) {
  return typeof key === "string" && SPEC_KEY.test(key);
}

/** Cut `text` to at most `cap` words, keeping offsets: returns the end offset. */
function capWords(text, start, end, cap) {
  const re = /\S+/g;
  re.lastIndex = start;
  let m;
  let n = 0;
  let last = start;
  while ((m = re.exec(text)) && m.index < end) {
    n += 1;
    last = Math.min(end, m.index + m[0].length);
    if (n >= cap) break;
  }
  return last;
}

/**
 * A passage as the passage route serves it.
 * mode "full": the whole passage, with the match highlighted.
 * mode "excerpt" (a protected corpus on a hosted server): only an issued match,
 * capped at THRESHOLDS.excerptWords, with no surrounding context.
 */
export function getPassage(id, { key, start, end, t }, { hosted = false, settings = {} } = {}) {
  assertAttributionId(id);
  if (!isGenuineKey(key)) {
    if (isSpecKey(key)) throw Object.assign(new Error("The written profile has no passage to show"), { statusCode: 400 });
    throw Object.assign(new Error("Invalid passage key"), { statusCode: 400 });
  }
  const corpus = loadCorpus(id);
  const doc = corpus.byKey.get(key);
  if (!doc) throw Object.assign(new Error("Unknown passage"), { statusCode: 404 });
  if (corpus.living && hosted) throw Object.assign(new Error("A living twin's passages are served only by the local app"), { statusCode: 403 });
  const cfg = attributionSettings(settings);
  const mode = corpus.protected && (hosted || cfg.protectedPassages === "excerpt") ? "excerpt" : "full";
  const s = Number.isInteger(start) ? start : null;
  const e = Number.isInteger(end) ? end : null;
  const validRange = s !== null && e !== null && s >= 0 && e > s && e <= doc.text.length;
  const m = doc.meta || {};
  const citation = { label: m.label || "Source", title: m.title || null, date: m.date || null, page: m.page || null, sourceId: m.sourceId || null, register: m.register || null };
  if (m.locator) citation.locator = { ...m.locator };
  const base = { key, kind: doc.kind, citation, mode };
  if (mode === "full") {
    return { ...base, text: doc.text, highlight: validRange ? { start: s, end: e } : null };
  }
  if (!validRange) throw Object.assign(new Error("An excerpt needs the match it was issued for"), { statusCode: 400 });
  if (typeof t !== "string" || t !== matchTicket(id, key, s, e)) throw Object.assign(new Error("That excerpt was not issued by this server"), { statusCode: 403 });
  const cut = capWords(doc.text, s, e, THRESHOLDS.excerptWords);
  const text = doc.text.slice(s, cut);
  return { ...base, text, highlight: { start: 0, end: text.length }, truncated: cut < e };
}

// ---------------------------------------------------------------- chat rounds
/**
 * Attribute a round's settled lines for the chat route. Never throws: a line
 * whose attribution fails (or runs past the cap) is skipped and the failure
 * is logged once. Returns [{ index, speaker, attribution }].
 * options: { settings, capMs = 3000, attribute = attributeReply }
 */
export async function attributeRound(entries, { settings = {}, capMs = 3000, attribute = attributeReply } = {}) {
  const out = [];
  try {
    if (!attributionSettings(settings).enabled) return out;
    const deadline = Date.now() + capMs;
    for (const [index, entry] of (entries || []).entries()) {
      if (Date.now() >= deadline) break;
      if (!entry || entry.role === "system" || typeof entry.speaker !== "string" || typeof entry.text !== "string" || !entry.text.trim()) continue;
      try {
        const attribution = await Promise.race([
          attribute(entry.speaker, entry.text, { settings, deadline }),
          sleep(Math.max(0, deadline - Date.now()) + 250).then(() => null),
        ]);
        if (attribution && attribution.v === ATTRIBUTION_VERSION) out.push({ index, speaker: entry.speaker, attribution });
      } catch (error) {
        logAttributionFailureOnce(error);
      }
    }
  } catch (error) {
    logAttributionFailureOnce(error);
  }
  return out;
}
