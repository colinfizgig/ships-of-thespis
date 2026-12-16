// Compile the flywheel logs into versioned training datasets.
//   npm run flywheel:compile
// Reads data/flywheel/{rounds,calls}-*.jsonl and writes
// data/flywheel/datasets/<stamp>/{sft,pairs,director}.jsonl + manifest.json.
// This is the raw compile: judge-score filtering and dedup happen in the
// generation pipeline (plan Phase 2); records carry the metadata those need.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { classifyTwins, dropInCopyright } from "./lib/flywheel-exclusions.mjs";

const ROOT = process.cwd();
const FLYWHEEL = path.join(ROOT, "data", "flywheel");

async function readJsonl(prefix) {
  let files = [];
  try {
    files = (await readdir(FLYWHEEL)).filter((f) => f.startsWith(`${prefix}-`) && f.endsWith(".jsonl")).sort();
  } catch {
    return [];
  }
  const records = [];
  for (const file of files) {
    const text = await readFile(path.join(FLYWHEEL, file), "utf8");
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        records.push(JSON.parse(line));
      } catch {
        console.warn(`skipping malformed line in ${file}`);
      }
    }
  }
  return records;
}

// The compiled prompt with the director's private note removed — the "bare"
// input a distilled student trains against (it must choose the shape itself).
function stripDirectorSection(system) {
  const start = system.indexOf("# What you do next");
  if (start < 0) return system;
  const next = system.indexOf("\n# ", start + 1);
  return (next < 0 ? system.slice(0, start) : system.slice(0, start) + system.slice(next + 1)).trimEnd() + "\n";
}

const allRounds = await readJsonl("rounds");
const allCalls = await readJsonl("calls");
const scores = await readJsonl("scores");

// Probe-freeze discipline: eval traffic is never training data (held-out
// probes run through /api/chat as eval:* sessions), and rounds logged before
// the freeze (the q3 pilot) are pilot-only. FLYWHEEL_INCLUDE_PREFREEZE=1
// overrides the cutoff for archaeology, never for training runs.
let freezeAt = null;
try {
  freezeAt = JSON.parse(await readFile(path.join(ROOT, "docs", "study", "probe-freeze.json"), "utf8")).frozenAt || null;
} catch {
  // No freeze yet: nothing to cut against.
}
const includePrefreeze = process.env.FLYWHEEL_INCLUDE_PREFREEZE === "1";
// LIVING twin ids: any characters/<id>/ with a consent record whose relation
// is not "historical". Historical twins (dead subjects, public-domain
// corpora) are ordinary trainable data and stay in, EXCEPT an in-copyright
// corpus (consent.corpus.license present and not "public-domain"), which is
// excluded separately and reported by id (scripts/lib/flywheel-exclusions.mjs).
const consents = [];
try {
  for (const id of await readdir(path.join(ROOT, "characters"))) {
    try {
      consents.push([id, JSON.parse(await readFile(path.join(ROOT, "characters", id, "consent.json"), "utf8"))]);
    } catch {
      // not a twin
    }
  }
} catch {
  // no characters dir
}
const { living: twinIds, inCopyright } = classifyTwins(consents);
const corpusCut = dropInCopyright(allRounds, allCalls, inCopyright);
console.log(`in-copyright twins excluded: ${inCopyright.size ? [...inCopyright].sort().join(", ") : "none"} (${corpusCut.excludedRounds} rounds, ${corpusCut.excludedCalls} calls)`);
console.log(`living twins excluded: ${twinIds.size}`);
const LOCAL_KINDS = new Set(["ollama", "webllm", "lmstudio", "llamacpp"]);
const trainable = (record) => {
  if (Array.isArray(record.speakers) && record.speakers.some((s) => twinIds.has(s.speaker))) return false;
  if (String(record.sessionId || "").startsWith("eval:")) return false;
  if (freezeAt && !includePrefreeze && record.at && record.at < freezeAt) return false;
  // Teacher-contamination guard (Pillar B): character lines spoken by a
  // frontier/cloud voice never enter the datasets — the frontier plays
  // visitors and judges, never the student's target distribution. Cloud
  // utility calls (director/judge JSON) are unaffected.
  const kind = record.provider?.kind;
  if (kind && !LOCAL_KINDS.has(kind) && (Array.isArray(record.speakers) || record.role === "voice")) return false;
  return true;
};
const rounds = corpusCut.rounds.filter(trainable);
const calls = corpusCut.calls.filter(trainable);
if (corpusCut.rounds.length !== rounds.length || corpusCut.calls.length !== calls.length) {
  console.log(`excluded ${corpusCut.rounds.length - rounds.length} rounds and ${corpusCut.calls.length - calls.length} calls (living twins / eval sessions / pre-freeze pilot / cloud voice)`);
}
// Scene-level judge mean per sessionId (per-line joins come with the
// generation pipeline's tighter indexing).
const judgeMean = new Map();
{
  const bySession = new Map();
  for (const s of scores) {
    if (!s.sessionId || !Number.isFinite(s.score)) continue;
    const arr = bySession.get(s.sessionId) || [];
    arr.push(s.score);
    bySession.set(s.sessionId, arr);
  }
  for (const [id, arr] of bySession) judgeMean.set(id, Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100);
}
const MIN_SCORE = process.env.FLYWHEEL_MIN_SCORE ? Number(process.env.FLYWHEEL_MIN_SCORE) : null;

const sft = [];
const pairs = [];
for (const round of rounds) {
  const sceneScore = judgeMean.get(round.sessionId) ?? null;
  if (MIN_SCORE !== null && sceneScore !== null && sceneScore < MIN_SCORE) continue;
  for (const speaker of round.speakers || []) {
    if (!speaker.text || !speaker.system) continue;
    sft.push({
      system: stripDirectorSection(speaker.system),
      system_directed: speaker.system,
      messages: speaker.view || [],
      output: speaker.text,
      meta: {
        character: speaker.speaker,
        roundId: round.roundId,
        sessionId: round.sessionId,
        shape: speaker.shape || null,
        note: speaker.note || "",
        provider: round.provider,
        tookRetake: (speaker.takes || []).length > 1,
        interrupted: speaker.interrupted === true,
        beat: round.beat === true,
        encounterMode: round.encounterMode,
        judgeMean: sceneScore,
      },
    });
    // Preference pairs: any non-kept take against the kept line.
    const kept = speaker.text;
    // The verdict that caused a retake is stored on the retake, not on the
    // rejected first take — resolve it from whichever take carries one.
    const verdictOf = (speaker.takes || []).find((t) => t.verdict)?.verdict || null;
    const triggerOf = (speaker.takes || []).find((t) => t.trigger)?.trigger || null;
    for (const take of speaker.takes || []) {
      if (take.kept || take.text === kept) continue;
      pairs.push({
        system: stripDirectorSection(speaker.system),
        messages: speaker.view || [],
        rejected: take.text,
        chosen: kept,
        reason: take.verdict || verdictOf || { kind: triggerOf || "unknown", reason: "", correction: "" },
        meta: { character: speaker.speaker, roundId: round.roundId, sessionId: round.sessionId, trigger: take.trigger || triggerOf || take.kind },
      });
    }
  }
}

const director = calls
  .filter((call) => call.tag === "director" && call.output && !call.error)
  .map((call) => ({ system: call.system, messages: call.messages, output: call.output, meta: { roundId: call.roundId, sessionId: call.sessionId, provider: call.provider } }));

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = path.join(FLYWHEEL, "datasets", stamp);
await mkdir(outDir, { recursive: true });
const writeSet = (name, records) => writeFile(path.join(outDir, name), records.map((r) => JSON.stringify(r)).join("\n") + (records.length ? "\n" : ""), "utf8");
await writeSet("sft.jsonl", sft);
await writeSet("pairs.jsonl", pairs);
await writeSet("director.jsonl", director);
await writeFile(
  path.join(outDir, "manifest.json"),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      sourceRounds: rounds.length,
      sourceCalls: calls.length,
      counts: { sft: sft.length, pairs: pairs.length, director: director.length },
      characters: [...new Set(sft.map((r) => r.meta.character))].sort(),
      filters: MIN_SCORE !== null ? `scene judgeMean >= ${MIN_SCORE} (unscored kept)` : "raw (set FLYWHEEL_MIN_SCORE to filter; dedup applied downstream)",
      scoredSessions: judgeMean.size,
      excludedTwins: {
        inCopyright: [...inCopyright].sort(),
        inCopyrightRounds: corpusCut.excludedRounds,
        inCopyrightCalls: corpusCut.excludedCalls,
        livingCount: twinIds.size,
      },
    },
    null,
    2,
  ),
  "utf8",
);
console.log(`datasets → ${path.relative(ROOT, outDir)}`);
console.log(`  sft ${sft.length} · pairs ${pairs.length} · director ${director.length} (from ${rounds.length} rounds, ${calls.length} calls)`);
