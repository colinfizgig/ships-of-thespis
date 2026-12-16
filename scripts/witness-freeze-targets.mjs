// Freeze a witness-battery probe set for replay (CLAUDE.md rule 31).
//
// The battery drafts fresh questions every run, so two spec versions are never
// asked the same thing. This reads finished battery runs — the run files
// (C-frontier-run*.json, which name the saved session) and the sessions they
// name (data/sessions/<id>.json) — and writes the OPENING target questions,
// verbatim, as a frozen probe set: no follow-ups, no twin replies, no judge
// text. Each battery run becomes one replay group, so a group replays as one
// conversation of about six questions, like the run it came from.
//
//   node scripts/witness-freeze-targets.mjs --twin <id> \
//     --from <battery-dir>[,<battery-dir>…] --out <targets.json> \
//     [--annotations <openings.json>] [--targets-per-run 6] [--sessions-dir data/sessions]
//
// Which visitor turns are openings. The interrogator asks each target's
// opening question, then at most ONE follow-up, and saves nothing that marks
// which is which. A session with exactly 2 × (targets requested) visitor
// turns is unambiguous: every target drew a follow-up, so the openings are
// the 1st, 3rd, 5th … visitor turns. Any other count is ambiguous (11 turns
// for 6 targets: which target went without a follow-up? 6 turns: six bare
// openings, or three targets followed up?) and the freeze REFUSES it unless
// an annotations file names the openings by hand:
//   { "<session-id>": { "openings": [0, 2, 4, …],   // 0-based visitor-turn ordinals
//                       "heads": ["first words of each opening", …],  // optional, verified
//                       "note": "who annotated, and on what reading" } }
// The tool never guesses.
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

export const FORMAT = "witness-frozen-targets/1";
export const PROVENANCE =
  "These questions were written by a model interrogator (the witness battery's Sonnet 5 seat) drafting from the twin's witness pile; they are machine-written probe text, not source material, and must never enter a journal, register, witness pile, or dossier.";

/** Visitor turns as the critic counts them: role user, no `kind`. */
export function visitorTurns(session) {
  const out = [];
  (session?.messages || []).forEach((message, messageIndex) => {
    if (message && message.role === "user" && !message.kind) out.push({ messageIndex, text: String(message.text ?? "") });
  });
  return out;
}

/**
 * Pick the opening target questions out of one interrogator session.
 * Returns { parse: "paired" | "annotated", openings: [{ ordinal, messageIndex, text }], note }.
 * Throws (code "ambiguous") when the structure does not decide it and no annotation does.
 */
export function splitOpenings(session, { targetsRequested, annotation } = {}) {
  const turns = visitorTurns(session);
  const n = Number(targetsRequested);
  if (!Number.isInteger(n) || n < 1) throw Object.assign(new Error("targetsRequested must be a positive integer"), { code: "bad-input" });
  if (!turns.length) throw Object.assign(new Error(`session ${session?.id} has no visitor turns`), { code: "empty" });

  if (annotation) {
    const ords = annotation.openings;
    if (!Array.isArray(ords) || !ords.length || !ords.every((o) => Number.isInteger(o))) {
      throw Object.assign(new Error(`annotation for ${session?.id}: "openings" must be a non-empty array of integers`), { code: "bad-annotation" });
    }
    // Structure the interrogator guarantees: the first visitor turn opens a
    // target; each opening is followed by at most one follow-up.
    if (ords[0] !== 0) throw Object.assign(new Error(`annotation for ${session?.id}: the first visitor turn (0) is always an opening`), { code: "bad-annotation" });
    for (let i = 0; i < ords.length; i++) {
      const next = i + 1 < ords.length ? ords[i + 1] : turns.length;
      if (ords[i] < 0 || ords[i] >= turns.length) throw Object.assign(new Error(`annotation for ${session?.id}: ordinal ${ords[i]} outside 0..${turns.length - 1}`), { code: "bad-annotation" });
      const gap = next - ords[i];
      if (gap < 1 || gap > 2) {
        throw Object.assign(new Error(`annotation for ${session?.id}: ${gap < 1 ? "ordinals must increase" : `opening ${ords[i]} would be followed by ${gap - 1} follow-ups (the interrogator asks at most one)`}`), { code: "bad-annotation" });
      }
    }
    if (ords.length > n) throw Object.assign(new Error(`annotation for ${session?.id}: ${ords.length} openings but only ${n} targets were requested`), { code: "bad-annotation" });
    if (annotation.heads !== undefined) {
      if (!Array.isArray(annotation.heads) || annotation.heads.length !== ords.length) {
        throw Object.assign(new Error(`annotation for ${session?.id}: "heads" must list one head per opening`), { code: "bad-annotation" });
      }
      ords.forEach((o, i) => {
        if (!turns[o].text.startsWith(String(annotation.heads[i]))) {
          throw Object.assign(new Error(`annotation for ${session?.id}: visitor turn ${o} does not start with "${annotation.heads[i]}"`), { code: "bad-annotation" });
        }
      });
    }
    return { parse: "annotated", note: annotation.note || null, openings: ords.map((o) => ({ ordinal: o, ...turns[o] })) };
  }

  if (turns.length === 2 * n) {
    return { parse: "paired", note: null, openings: turns.filter((_, i) => i % 2 === 0).map((t, k) => ({ ordinal: 2 * k, ...t })) };
  }
  throw Object.assign(
    new Error(
      `session ${session?.id}: ${turns.length} visitor turns for ${n} requested targets — which turns are follow-ups cannot be read from the structure. Name the openings in an --annotations file (0-based visitor-turn ordinals).`,
    ),
    { code: "ambiguous", sessionId: session?.id, visitorTurns: turns.map((t, i) => `${i}: ${t.text.slice(0, 100)}`) },
  );
}

/** The canonical, order-sensitive question list the sha256 covers. */
export function canonicalQuestions(targets) {
  return JSON.stringify((targets || []).map((t) => ({ id: t.id, group: t.group, question: t.question })));
}

export function targetsSha256(targets) {
  return crypto.createHash("sha256").update(canonicalQuestions(targets), "utf8").digest("hex");
}

/** Refuses (throws, code "sha-mismatch" / "bad-targets") unless the frozen set is intact. */
export function verifyTargetsFile(frozen) {
  if (!frozen || frozen.format !== FORMAT || !Array.isArray(frozen.targets) || !frozen.targets.length) {
    throw Object.assign(new Error(`not a ${FORMAT} targets file`), { code: "bad-targets" });
  }
  const ids = new Set();
  for (const t of frozen.targets) {
    if (!t || typeof t.id !== "string" || typeof t.question !== "string" || !t.question.trim() || !Number.isInteger(t.group)) {
      throw Object.assign(new Error(`malformed target ${JSON.stringify(t)?.slice(0, 120)}`), { code: "bad-targets" });
    }
    if (ids.has(t.id)) throw Object.assign(new Error(`duplicate target id ${t.id}`), { code: "bad-targets" });
    ids.add(t.id);
  }
  const actual = targetsSha256(frozen.targets);
  if (actual !== frozen.sha256) {
    throw Object.assign(new Error(`targets sha256 mismatch: file records ${frozen.sha256}, questions hash to ${actual} — the frozen set has changed; refusing to replay`), { code: "sha-mismatch" });
  }
  return actual;
}

/** Group targets by group number, in file order. */
export function groupsOf(frozen) {
  const map = new Map();
  for (const t of frozen.targets) {
    if (!map.has(t.group)) map.set(t.group, []);
    map.get(t.group).push(t);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([group, targets]) => ({ group, targets }));
}

const runNumber = (name) => Number(/-run(\d+)\.json$/.exec(name)?.[1]);

/**
 * Build the frozen set. `batteries`: [{ name, dir }]; `readJson(absPath)`;
 * `listDir(absPath)`; `sessionPath(id)`. Pure apart from those readers.
 */
export async function freezeTargets({ twin, batteries, annotations = {}, targetsPerRunFallback = 6, readJson, listDir, sessionPath, now = new Date() }) {
  const targets = [];
  const sources = [];
  const skipped = [];
  let group = 0;
  for (const battery of batteries) {
    let summary = null;
    try {
      summary = await readJson(path.join(battery.dir, "summary.json"));
    } catch { /* fall back */ }
    if (summary && summary.twin && summary.twin !== twin) throw new Error(`${battery.name} is a ${summary.twin} battery, not ${twin}`);
    const targetsRequested = Number(summary?.targets) || targetsPerRunFallback;
    const runFiles = (await listDir(battery.dir)).filter((f) => /^C-frontier-run\d+\.json$/.test(f)).sort((a, b) => runNumber(a) - runNumber(b));
    if (!runFiles.length) throw new Error(`${battery.name}: no C-frontier-run*.json files`);
    // Runs the summary records as failed have no run file; say so.
    for (const r of summary?.results || []) if (r.error) skipped.push({ battery: battery.name, run: r.run, reason: `run failed in the battery: ${String(r.error).slice(0, 160)}` });
    for (const runFile of runFiles) {
      const run = runNumber(runFile);
      const runData = await readJson(path.join(battery.dir, runFile));
      if (runData.twin && runData.twin !== twin) throw new Error(`${battery.name}/${runFile} is a ${runData.twin} run`);
      const sessionId = runData.session;
      if (!sessionId) throw new Error(`${battery.name}/${runFile} names no session`);
      const session = await readJson(sessionPath(sessionId));
      if (session.characterId !== twin) throw new Error(`session ${sessionId} is a ${session.characterId} session`);
      const { parse, openings, note } = splitOpenings(session, { targetsRequested, annotation: annotations[sessionId] });
      group += 1;
      openings.forEach((opening, k) => {
        targets.push({
          id: `${battery.name}/run${run}/q${k + 1}`,
          group,
          question: opening.text,
          source: { battery: battery.name, run, session: sessionId, index: k + 1, visitorTurn: opening.ordinal, messageIndex: opening.messageIndex },
        });
      });
      sources.push({ battery: battery.name, run, session: sessionId, group, targetsRequested, visitorTurns: visitorTurns(session).length, openings: openings.length, parse, ...(note ? { annotationNote: note } : {}) });
    }
  }
  return {
    format: FORMAT,
    twin,
    createdAt: now.toISOString(),
    provenance: PROVENANCE,
    note: "Opening target questions only, verbatim visitor text; follow-ups, twin replies, and judge text are excluded. One group per source battery run; replay each group as one conversation, in order.",
    groups: group,
    sources,
    skipped,
    targets,
    sha256: targetsSha256(targets),
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, "");
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) args[key] = true;
    else { args[key] = next; i++; }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (typeof args.twin !== "string" || typeof args.from !== "string" || typeof args.out !== "string") {
    console.error("usage: witness-freeze-targets.mjs --twin <id> --from <battery-dir>[,<battery-dir>…] --out <targets.json> [--annotations <file>] [--targets-per-run 6]");
    process.exit(2);
  }
  const batteries = args.from.split(",").map((s) => s.trim()).filter(Boolean).map((d) => ({ name: path.basename(path.resolve(ROOT, d)), dir: path.resolve(ROOT, d) }));
  const outPath = path.resolve(ROOT, args.out);
  if (existsSync(outPath) && !args.force) {
    console.error(`${outPath} exists — a frozen set is never overwritten in place (pass --force to replace it deliberately)`);
    process.exit(2);
  }
  const annotations = typeof args.annotations === "string" ? JSON.parse(await readFile(path.resolve(ROOT, args.annotations), "utf8")) : {};
  const readJson = async (p) => JSON.parse(await readFile(p, "utf8"));
  const sessionsDir = typeof args["sessions-dir"] === "string" ? path.resolve(ROOT, args["sessions-dir"]) : path.join(ROOT, "data", "sessions");
  let frozen;
  try {
    frozen = await freezeTargets({
      twin: args.twin,
      batteries,
      annotations,
      targetsPerRunFallback: Number(args["targets-per-run"]) || 6,
      readJson,
      listDir: (d) => readdir(d),
      sessionPath: (id) => path.join(sessionsDir, `${id}.json`),
    });
  } catch (error) {
    console.error(`refused: ${error.message}`);
    if (error.visitorTurns) console.error(error.visitorTurns.map((l) => `  ${l}`).join("\n"));
    process.exit(1);
  }
  if (typeof args.annotations === "string") frozen.annotationsFile = path.relative(ROOT, path.resolve(ROOT, args.annotations)).split(path.sep).join("/");
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(frozen, null, 2) + "\n", "utf8");
  for (const s of frozen.sources) console.log(`group ${s.group}: ${s.battery} run ${s.run} — ${s.openings} openings of ${s.visitorTurns} visitor turns (${s.parse})`);
  for (const s of frozen.skipped) console.log(`skipped: ${s.battery} run ${s.run} — ${s.reason}`);
  console.log(`froze ${frozen.targets.length} targets in ${frozen.groups} groups → ${outPath}\nsha256 ${frozen.sha256}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
