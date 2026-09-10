// W7: the repertory test, and the second draft it charges.
//
// Four reading passes proved scene-mending moves texture, never structure —
// scene length, cast weight, and the play's tone are set at SCENARIO time.
// The one lever pointed at that grain is a complete re-laying, and the
// induction frame the record hands us is the sharer's own question: would
// the King's Men BUY this play? Where does it fall short of what he would
// demand of another man's work offered at six pounds?
//
// The test runs in the play's own conversation (a fresh session denies the
// play is his — own-work-recognition guards the workshop, measured twice).
// With --second-draft <id> it then creates a NEW run document that INHERITS
// the conversation — so the man re-laying the scenario is the man who just
// judged the first setting — with the cursor at "scenario" and the pitch
// carrying his own verdict and shortfalls as the patron's codicil. From
// there the ordinary engine drives everything: the device ask, the live
// ledger, band-injected briefs, gates, his reviews.
//
//   node scripts/workshop-repertory.mjs --twin shakespeare --play the-glass-comedy
//     [--second-draft the-glass-comedy-2nd] [--scenes 16]
import { copyFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const providers = await import(new URL("../server/lib/providers.js", import.meta.url));
const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { say, extract } = await import(new URL("../server/lib/workshop/twin.js", import.meta.url));
const { loadRun, saveRun, createRun, runDir } = await import(new URL("../server/lib/workshop/run.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const token = process.argv[i];
  if (!token.startsWith("--")) continue;
  const next = process.argv[i + 1];
  const key = token.replace(/^--/, "");
  if (next && !next.startsWith("--")) { args[key] = next; i++; } else { args[key] = true; }
}
const twinId = args.twin || "shakespeare";
const playId = args.play;
if (!playId) throw new Error("--play <id> is required");
const secondId = args["second-draft"] ? String(args["second-draft"]) : null;
// --house <files> / --house-prior <files>: instrument-v2 rehearsal reports
// (comma-separated, relative to the play's dir) whose verdicts ride into the
// second-draft codicil BESIDE his shortfalls — the W-next hypothesis: a
// re-lay keeps the tone it mends the structure of only if the charge carries
// what the house clapped for at the warm setting and what it said of the
// cold one. --house = the play being judged; --house-prior = the earlier,
// warmer setting.
const parseFiles = (v) => (v ? String(v).split(",").map((s) => s.trim()).filter(Boolean) : []);

const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);
const settings = await getSettings();
const twinDeps = { providers, settings, parseWithRepair };
const run = await loadRun(ROOT, twinId, playId);
if (!run) throw new Error(`no run at data/workshop/${twinId}/${playId}`);
const dir = runDir(ROOT, twinId, playId);
const state = run.conversation;

// Warm the local model.
try {
  const model = settings?.local?.model;
  if (model) {
    await fetch(`${(settings.local.baseUrl || "http://localhost:11434").replace(/\/$/, "")}/api/generate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, prompt: "warm", stream: false, keep_alive: "45m", options: { num_predict: 1 } }),
    });
  }
} catch { /* cold start costs one retry */ }

// History compaction, same pattern and threshold as the reading.
if ((state.messages || []).length > 140) {
  const keep = 8;
  const removed = state.messages.length - keep;
  state.messages.splice(keep, removed,
    { role: "user", text: "(Across many sittings since, you directed every scene of the play to its fair copy, gave your notes on each, heard the whole read through more than once, and gave directions on the mendings; all were taken down in the book and done.)" },
    { role: "assistant", text: "(He directed the play through; the book holds all of it.)", speaker: state.twinId });
  log(`compacted his history: ${removed} messages folded, now ${state.messages.length}`);
}

// ---------- the repertory test ----------
// The course of the play in HIS OWN words: each scene's change-line from his
// own briefs — never a machine summary read to him as fact.
const course = run.scenes.filter((s) => s.text && s.brief?.change)
  .map((s) => `${s.act}.${s.scene}: ${String(s.brief.change).slice(0, 70)}`).join("; ");
log("the repertory question…");
const prose = await say(state,
  `Master, before anything more is spent on it, the sharers ask the only question that ever decides: set this play against your own work in this kind, and against what the company pays six pounds for from any other hand. The course of it, as you laid it: ${course.slice(0, 2200)}. Speak as at the sharers' table: would the King's Men BUY this play as it stands? And wherever it falls short of what you would demand of another man's play, name the shortfall plainly and where it lives.`);
const parsed = (await extract({
  prose,
  instruction: "A playwright has judged whether his company should buy a play, speaking at the sharers' table. Extract his verdict and every shortfall he names, each with where in the play it lives.",
  shape: {
    verdict: "buy | buy-with-mending | not-yet",
    shortfalls: [{ what: "the shortfall in one sentence, his words", where: "act/scene or the aspect of the play it lives in" }],
  },
  ...twinDeps,
})) || {};
const verdict = String(parsed.verdict || "").toLowerCase().includes("buy")
  ? (String(parsed.verdict).toLowerCase().includes("mend") ? "buy-with-mending" : "buy")
  : "not-yet";
const shortfalls = Array.isArray(parsed.shortfalls) ? parsed.shortfalls.filter((s) => s && s.what) : [];
log(`verdict: ${verdict} — ${shortfalls.length} shortfall(s)`);
for (const s of shortfalls) log(`  · ${String(s.what).slice(0, 140)} (${String(s.where || "").slice(0, 40)})`);

await writeFile(path.join(dir, "repertory.json"), JSON.stringify({ at: new Date().toISOString(), play: playId, verdict, shortfalls, prose }, null, 2) + "\n", "utf8");
await saveRun(ROOT, run); // the conversation now holds the repertory session

// ---------- charge the second draft ----------
if (secondId) {
  // The house paragraph: behavioural, quoted, and pointed at the LAYING —
  // what the yard clapped for must live in the bones of the shape, not be
  // hung upon it after (the mending-pass test measured exactly that
  // failure: texture added after conception could not move tone).
  let houseCodicil = "";
  const houseFiles = parseFiles(args.house);
  const priorFiles = parseFiles(args["house-prior"]);
  if (houseFiles.length) {
    const loadReport = async (f) => JSON.parse(await readFile(path.isAbsolute(f) ? f : path.join(dir, f), "utf8"));
    const mergeV2 = (reports) => {
      const personas = reports[0].panel;
      const verdicts = personas.map((p) => {
        const vs = reports.map((r) => (r.verdicts || []).find((v) => v.persona === p)).filter(Boolean);
        return { persona: p, claps: vs.filter((v) => v.applause).length, of: vs.length, quotes: vs.map((v) => String(v.yardVerdict || "")).filter(Boolean) };
      });
      const counts = new Map();
      for (const r of reports) for (const s of r.scenes || []) for (const q of s.repeats || []) {
        const k = String(q).slice(0, 90);
        counts.set(k, (counts.get(k) || 0) + 1);
      }
      const repeats = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([line]) => line);
      return { verdicts, repeats };
    };
    const cur = mergeV2(await Promise.all(houseFiles.map(loadReport)));
    const name = (p) => `the ${p.replace(/-/g, " ")}`;
    const coldOnes = cur.verdicts.filter((v) => !v.claps);
    const parts = [];
    if (priorFiles.length) {
      const prior = mergeV2(await Promise.all(priorFiles.map(loadReport)));
      const lost = prior.verdicts.filter((pv) => pv.claps && coldOnes.some((cv) => cv.persona === pv.persona));
      parts.push(`And the sharers weigh one thing above the rest: the play has been shown to the same small house in each setting.`);
      if (lost.length) parts.push(`At the warmer setting, ${lost.map((v) => `${name(v.persona)} clapped${v.quotes[0] ? ` and said: "${v.quotes[0].slice(0, 120)}"` : ""}`).join("; ")}${prior.repeats.length ? `, and the yard carried lines out of the house: "${prior.repeats[0]}"${prior.repeats[1] ? `; "${prior.repeats[1]}"` : ""}` : ""}.`);
      parts.push(`Of the later setting — greater in its build — ${coldOnes.slice(0, 3).map((v) => `${name(v.persona)} ${v.persona === "citizens-wife" ? "sat on her hands" : "sat on his hands"}${v.quotes[0] ? `: "${v.quotes[0].slice(0, 120)}"` : ""}`).join("; ")}.`);
      parts.push(`The lesson stands proven at the door: what the yard claps for must live in the BONES of the laying — the mirth in the shape of the acts themselves — for we have tried hanging songs and business upon a grave frame after, and the house was not fooled. Lay the shape so it keeps the build the later setting won AND the warmth the yard clapped at the first.`);
    } else {
      parts.push(`And the sharers weigh the house's word: ${cur.verdicts.map((v) => `${name(v.persona)} ${v.claps ? "clapped" : "sat cold"}`).join("; ")}.`);
    }
    houseCodicil = " " + parts.join(" ");
  }
  const codicil = `\n\nBut mark, sir: this is a NEW SETTING of a play you have already carried through with the company. At the sharers' table you judged the last setting "${verdict}", and named these shortfalls in your own voice: ${shortfalls.map((s) => s.what).join(" Also: ").slice(0, 1200)}${houseCodicil} Lay the whole shape anew with all of this in hand — change what you would change: acts, scenes, parts, the house, all of it. The former settings are the quarry; this one is the play.`;
  const second = createRun({
    twinId, playId: secondId,
    pitch: run.pitch + codicil,
    scrivener: run.scrivener,
    mode: "autopilot",
    scenes: Number(args.scenes) || 16,
  });
  // He must be the man who just judged the first setting: the conversation
  // carries over, the vetting is already done (same tale), and the run
  // opens at the scenario.
  second.conversation = JSON.parse(JSON.stringify(run.conversation));
  second.conversation.sessionId = `workshop:${secondId}:${Date.now() % 100000}`;
  second.vet = run.vet;
  second.cursor = { step: "scenario", scene: 1 };
  second.repertoryCharge = { from: playId, verdict, shortfalls };
  await saveRun(ROOT, second);
  if (run.source?.file) {
    await copyFile(path.join(dir, run.source.file), path.join(runDir(ROOT, twinId, secondId), run.source.file));
    second.source = { ...run.source };
    await saveRun(ROOT, second);
  }
  log(`second draft charged: data/workshop/${twinId}/${secondId} (cursor at scenario, conversation inherited)`);
  console.log(`\nresume it with:\n  node scripts/workshop.mjs --twin ${twinId} --play ${secondId}`);
}
