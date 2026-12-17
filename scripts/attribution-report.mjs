#!/usr/bin/env node
// Source-attribution numbers for saved replies, computed with the same engine
// the chat route uses (server/lib/attribution.js), imported directly — no
// server, no generative model.
//
//   node scripts/attribution-report.mjs --twin <id> --smoke <fold-check.json> [--out <json>]
//   node scripts/attribution-report.mjs --twin <id> --replay <replay-dir>   [--out <json>]
//   options: --embedder none   (verbatim tier only; no embedder is resolved)
//            --wait <seconds>  (how long to wait for the passage index; default 900)
//
// Smoke file: results[].reply. Replay dir: summary.json -> groups[].session ->
// data/sessions/<session>.json -> the twin's assistant messages.
//
// Output: COUNTS AND SCORES ONLY. No reply text and no passage text is
// written, printed or logged (replies of an in-copyright twin are private).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { THRESHOLDS, attributeReply, attributionEmbedder, indexSummary, loadCorpus, semanticIndex, setAttributionEmbedder, splitSentences } from "../server/lib/attribution.js";
import { bestGenuineCosines, closenessAggregate, promptTraceSplit } from "./lib/closeness.mjs";
import { getSettings } from "../server/lib/settings.js";

function args(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[a.slice(2)] = true;
    else {
      out[a.slice(2)] = next;
      i += 1;
    }
  }
  return out;
}

const opt = args(process.argv);
const twin = typeof opt.twin === "string" ? opt.twin : "";
if (!twin || (!opt.smoke && !opt.replay)) {
  console.error("usage: attribution-report.mjs --twin <id> (--smoke <file> | --replay <dir>) [--out <json>] [--embedder none]");
  process.exit(2);
}
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

// --- the replies (text stays in memory only)
let replies = [];
let runMeta = {};
// The route's promptTrace per reply, when the run saved it (runs before
// passage recall did not): { marked, inPrompt } sentence counts.
const traces = [];
// Replay runs that recorded it (witness-replay.mjs traceSources): which kind of
// in-prompt text each traced sentence came from, per reply.
const traceSourceRows = [];
if (opt.smoke) {
  const smoke = readJson(path.resolve(opt.smoke));
  runMeta = { source: "smoke", file: path.basename(opt.smoke), specVersion: smoke.specVersion ?? null, voiceModel: smoke.voiceModel ?? null, embedderRecorded: smoke.embedder ?? null, passageRecall: smoke.passageRecall ?? null, at: smoke.at ?? null };
  replies = (smoke.results || []).map((r, i) => ({ id: `${r.probe ?? "?"}#${r.run ?? i}`, text: typeof r.reply === "string" ? r.reply : "" }));
  for (const r of smoke.results || []) if (r && r.promptTrace && typeof r.promptTrace === "object") traces.push(r.promptTrace);
} else {
  const dir = path.resolve(opt.replay);
  const summary = readJson(path.join(dir, "summary.json"));
  runMeta = { source: "replay", dir: path.basename(dir), specVersion: summary.specVersion ?? null, voiceModel: summary.voiceModel ?? null, embedderRecorded: summary.embedder ?? null, passageRecall: summary.passageRecall ?? null, at: summary.at ?? null };
  for (const group of summary.groups || []) for (const t of Array.isArray(group.promptTrace) ? group.promptTrace : []) if (t && typeof t === "object") traces.push(t);
  for (const group of summary.groups || []) for (const t of Array.isArray(group.promptTraceSources) ? group.promptTraceSources : []) if (t && typeof t === "object") traceSourceRows.push(t);
  for (const group of summary.groups || []) {
    if (typeof group.session !== "string" || !/^[a-f0-9-]{8,64}$/.test(group.session)) continue;
    let session;
    try {
      session = readJson(path.join(process.cwd(), "data", "sessions", `${group.session}.json`));
    } catch {
      console.error(`[report] group ${group.group}: session file missing`);
      continue;
    }
    let n = 0;
    for (const m of session.messages || []) {
      if (m.role !== "assistant" || (m.speaker && m.speaker !== twin)) continue;
      n += 1;
      replies.push({ id: `g${group.group}#${n}`, text: typeof m.text === "string" ? m.text : "" });
    }
  }
}
const empty = replies.filter((r) => !r.text.trim()).length;
replies = replies.filter((r) => r.text.trim());

// --- engine
const settings = await getSettings();
if (opt.embedder === "none") setAttributionEmbedder(null);
const t0 = Date.now();
const corpus = loadCorpus(twin);
const loadMs = Date.now() - t0;
const embedder = await attributionEmbedder(corpus, settings);
let indexMs = 0;
let indexState = null;
if (embedder) {
  const t1 = Date.now();
  const waitMs = (Number(opt.wait) || 900) * 1000;
  const st = await semanticIndex(corpus, embedder, { waitMs });
  indexState = st;
  indexMs = Date.now() - t1;
  if (st.status !== "ready") console.error(`[report] passage index not ready after ${Math.round(indexMs / 1000)} s (${st.status}); semantic tiers will be missing`);
}
let specVersion = null;
try {
  specVersion = readJson(path.join(process.cwd(), "characters", twin, "manifest.json")).twin?.specVersion ?? null;
} catch {
  specVersion = null;
}

const rows = [];
let semanticStates = {};
// Closeness: best cosine of every spoken sentence against the genuine passage
// units (profile excluded); null when no embedder or no ready index.
const closenessScores = [];
const closenessReady = Boolean(embedder && indexState && indexState.status === "ready");
for (const r of replies) {
  const t = Date.now();
  const a = await attributeReply(twin, r.text, { settings });
  const ms = Date.now() - t;
  if (closenessReady) {
    const speech = splitSentences(r.text).filter((p) => p.kind === "speech");
    if (speech.length) {
      const vectors = await embedder.embed(speech.map((p) => p.text.slice(0, 2000)), "query");
      closenessScores.push(...bestGenuineCosines(indexState, speech.map((_, i) => vectors[i])));
    }
  }
  semanticStates[a.semantic] = (semanticStates[a.semantic] || 0) + 1;
  const s = a.summary;
  const words = (tier) => a.spans.filter((x) => x.tier === tier).length;
  rows.push({
    id: r.id,
    chars: r.text.length,
    speech: s.speech,
    stage: s.stage,
    own: s.own,
    near: s.near,
    profile: s.profile,
    none: s.none,
    sourcedShare: s.sourcedShare,
    ownShare: s.speech ? round(s.own / s.speech) : 0,
    nearShare: s.speech ? round(s.near / s.speech) : 0,
    profileShare: s.speech ? round(s.profile / s.speech) : 0,
    spans: { own: words("own"), near: words("near"), profile: words("profile") },
    ownWords: a.spans.filter((x) => x.tier === "own").reduce((acc, x) => acc + (x.words || 0), 0),
    bestNear: a.spans.filter((x) => x.tier === "near").reduce((m, x) => Math.max(m, x.score), 0) || null,
    semantic: a.semantic,
    ms,
  });
}

function round(x) {
  return Math.round(x * 1000) / 1000;
}
const mean = (xs) => (xs.length ? round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
const median = (xs) => {
  if (!xs.length) return 0;
  const v = [...xs].sort((a, b) => a - b);
  const m = v.length >> 1;
  return round(v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2);
};
const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
const totalSpeech = sum("speech");
const idx = indexSummary(twin);
const report = {
  provenance: "Counts and scores only: no reply text and no passage text. Replies were machine-written.",
  header: {
    twin,
    at: new Date().toISOString(),
    specVersion,
    run: runMeta,
    voiceModel: runMeta.voiceModel,
    embedder: embedder?.id || null,
    thresholds: { ngram: THRESHOLDS.ngram, near: THRESHOLDS.near, profile: THRESHOLDS.profile, unitChars: THRESHOLDS.unitChars },
    index: idx ? { units: idx.units, groups: idx.groups, dims: idx.dims } : null,
    corpus: corpus.counts,
    badJournalEntries: corpus.badEntries,
    timing: { corpusLoadMs: loadMs, indexMs, meanReplyMs: mean(rows.map((r) => r.ms)), maxReplyMs: rows.reduce((m, r) => Math.max(m, r.ms), 0) },
    semanticStates,
  },
  aggregate: {
    replies: rows.length,
    emptyRepliesSkipped: empty,
    sentences: totalSpeech,
    meanSentencesPerReply: mean(rows.map((r) => r.speech)),
    meanSourcedShare: mean(rows.map((r) => r.sourcedShare)),
    medianSourcedShare: median(rows.map((r) => r.sourcedShare)),
    meanOwnShare: mean(rows.map((r) => r.ownShare)),
    meanNearShare: mean(rows.map((r) => r.nearShare)),
    meanProfileShare: mean(rows.map((r) => r.profileShare)),
    pooled: totalSpeech
      ? { own: round(sum("own") / totalSpeech), near: round(sum("near") / totalSpeech), profile: round(sum("profile") / totalSpeech), none: round(sum("none") / totalSpeech), sourced: round((sum("own") + sum("near")) / totalSpeech) }
      : null,
    nothingMarked: rows.filter((r) => r.own + r.near + r.profile === 0).length,
    noSourcedSentence: rows.filter((r) => r.own + r.near === 0).length,
    stageRate: rows.length ? round(rows.filter((r) => r.stage > 0).length / rows.length) : 0,
    stagePerReply: mean(rows.map((r) => r.stage)),
    // Share of marked (own or near) sentences whose source was in front of the
    // model that turn, as the chat route recorded it; null when the run saved none.
    promptTrace: traces.length
      ? (() => {
          const marked = traces.reduce((a, t) => a + (Number(t.marked) || 0), 0);
          const inPrompt = traces.reduce((a, t) => a + (Number(t.inPrompt) || 0), 0);
          const split = promptTraceSplit(traceSourceRows);
          return { replies: traces.length, marked, inPrompt, share: marked ? round(inPrompt / marked) : 0, meanPassages: mean(traces.map((t) => Number(t.passages) || 0)), ...(split ? { split } : {}) };
        })()
      : null,
    // Best cosine of each spoken sentence against the genuine passages (not the
    // written profile): sees paraphrase the traced tiers miss. Null without an index.
    closeness: closenessReady ? closenessAggregate(closenessScores) : null,
  },
  replies: rows,
};

const outPath = typeof opt.out === "string" ? path.resolve(opt.out) : null;
if (outPath) {
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n", "utf8");
}
const a = report.aggregate;
console.log(`[report] ${twin} ${runMeta.source} (${runMeta.specVersion || specVersion || "?"}, voice ${runMeta.voiceModel || "?"}): ${a.replies} replies, ${a.sentences} sentences; mean sourced ${(a.meanSourcedShare * 100).toFixed(1)}% (median ${(a.medianSourcedShare * 100).toFixed(1)}%), own ${(a.meanOwnShare * 100).toFixed(1)}%, near ${(a.meanNearShare * 100).toFixed(1)}%, profile ${(a.meanProfileShare * 100).toFixed(1)}%; nothing marked ${a.nothingMarked}; stage rate ${(a.stageRate * 100).toFixed(0)}%; in prompt ${a.promptTrace ? `${a.promptTrace.inPrompt}/${a.promptTrace.marked} marked sentences (${(a.promptTrace.share * 100).toFixed(1)}%)${a.promptTrace.split ? `, of them passage ${a.promptTrace.split.passage} / quote ${a.promptTrace.split.quote} / evidence ${a.promptTrace.split.evidence} / quote-or-evidence text ${a.promptTrace.split.quoteOrEvidenceText}` : ""}` : "not recorded"}; closeness ${a.closeness && a.closeness.sentences ? `mean ${a.closeness.mean.toFixed(3)}, median ${a.closeness.median.toFixed(3)}, >=0.70 ${(a.closeness.shareAtOrAbove070 * 100).toFixed(1)}%, >=0.75 ${(a.closeness.shareAtOrAbove075 * 100).toFixed(1)}%` : "not measured"}; embedder ${report.header.embedder || "none"}; index ${idx ? idx.units : "-"} units${outPath ? `; wrote ${path.basename(outPath)}` : ""}`);
