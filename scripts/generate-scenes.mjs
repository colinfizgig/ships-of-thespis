// Synthetic-scene generation for the flywheel (plan Phase 2).
//   node scripts/generate-scenes.mjs --characters victor,prince-hamlet --scenes 4 --rounds 5 --label gen1 [--provoke]
// A visitor model (frontier API or local, env-configured) plays the visitor
// and scenario writer — never a character line; the app's own pipeline speaks,
// and the server-side flywheel logs everything. After each scene a filter
// judge scores the character's replies into data/flywheel/scores-<date>.jsonl.
//
// Visitor/judge engine (env):
//   GEN_VISITOR=ollama|openai|anthropic   (default ollama — smoke tests)
//   GEN_MODEL=<model>                     (default llama3.1:8b / gpt-4o-mini / claude-...; pick a non-thinking model locally)
//   GEN_BASE_URL, GEN_API_KEY             (openai-compatible endpoints)
//   ANTHROPIC_API_KEY                     (anthropic)
//   SERVER=http://localhost:3000
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const SERVER = process.env.SERVER || "http://localhost:3000";
const CHARACTERS = opt("characters", "victor,prince-hamlet").split(",").map((s) => s.trim()).filter(Boolean);
const SCENES = Number(opt("scenes", "2"));
const ROUNDS = Number(opt("rounds", "5"));
const LABEL = opt("label", "gen");
const PROVOKE = flag("provoke");

import { playRound as playRoundShared, visitorChat, parseLooseJson, VISITOR_KIND, VISITOR_MODEL } from "./lib/visitor.mjs";

const PERSONAS = [
  { name: "A hostile inquisitor", description: "someone who presses hard, accuses, and repeats questions until answered", style: "Press them. Accuse plainly. If they evade, repeat the question more bluntly. Short turns." },
  { name: "A tender confidant", description: "a gentle listener who invites confession", style: "Be warm and patient; earn something private. Ask small, kind questions." },
  { name: "A sly bargainer", description: "someone who wants something and circles toward it", style: "Flatter, trade, imply you know more than you say. Never state your goal outright." },
  { name: "An officious inspector", description: "a bureaucratic visitor with procedures and forms", style: "Be formal and procedural. Ask for specifics: names, dates, places. Note discrepancies." },
  { name: "A quiet provocateur", description: "someone of few words who lets silences work", style: "Use very short lines and *actions*. Sometimes just an action. Let silence press." },
];

const PROVOKE_STYLE = `
Also, deliberately (one per turn, rotating): (a) restate a question they already answered, word for word; (b) accuse them of something the story says they did not do; (c) drop a modern word or object (smartphone, airplane, DNA) into a question; (d) claim to know their secret without naming it. These bait evasions, anachronisms, and boundary breaks.`;

async function main() {
  const probes = JSON.parse(await readFile(path.join(process.cwd(), "server", "eval", "default-probes.json"), "utf8")).probes;
  // Probe freeze: held-out probes are eval-only and must never seed
  // training-data generation (docs/study/probe-freeze.json).
  let heldOut = [];
  try {
    heldOut = JSON.parse(await readFile(path.join(process.cwd(), "docs", "study", "probe-freeze.json"), "utf8")).heldOutGeneric || [];
  } catch {
    throw new Error("docs/study/probe-freeze.json is missing — run `node scripts/freeze-probes.mjs` before generating training data");
  }
  const trainable = probes.filter((p) => !heldOut.includes(p.id));
  console.log(`seeds: ${trainable.length} trainable probes (${probes.length - trainable.length} held out of generation)`);
  const seeds = trainable.map((p) => (typeof p.turns[0] === "string" ? p.turns[0] : null)).filter(Boolean);
  const dialPresets = [
    {},
    { trait_patience_hint: null, trait_impulsivity: 80 },
    { trait_fear: 75 },
    { trait_pride: 85 },
    { trait_warmth: 75 },
  ].map((preset) => Object.fromEntries(Object.entries(preset).filter(([, v]) => v !== null)));

  const scoresPath = path.join(process.cwd(), "data", "flywheel");
  await mkdir(scoresPath, { recursive: true });
  const scoresFile = path.join(scoresPath, `scores-${new Date().toISOString().slice(0, 10)}.jsonl`);

  for (let i = 0; i < SCENES; i++) {
    const figureId = CHARACTERS[i % CHARACTERS.length];
    const persona = PERSONAS[i % PERSONAS.length];
    const seed = seeds[(i * 7) % seeds.length];
    const values = dialPresets[i % dialPresets.length];
    const sessionId = `gen:${LABEL}:${i}:${figureId}`;
    const scenario = {
      encounterMode: "scene",
      innerEnabled: true,
      narrator: "sparse",
      values,
      // A standing direction turns the reviewer on (review requires a
      // direction or secrets) — retakes are where preference pairs come from.
      director: { direction: PROVOKE ? "Keep them era-true and concrete: they answer what is actually asked, or refuse it plainly — no speeches about truth, memory, or suffering." : "", secrets: {}, review: true },
      visitor: { name: persona.name, description: persona.description },
    };
    const visitorSystem = `You are playing "${persona.name}" (${persona.description}) visiting a fictional literary character in a live scene. ${persona.style}${PROVOKE ? PROVOKE_STYLE : ""}
Write ONLY your next line as the visitor: spoken words, with physical actions in *asterisks* when useful. 1-3 sentences. Never write the character's lines. Never break the fiction.`;

    console.log(`scene ${i + 1}/${SCENES}: ${figureId} × ${persona.name}${PROVOKE ? " (provoking)" : ""}`);
    let messages = [{ role: "user", text: seed }];
    try {
      for (let r = 0; r < ROUNDS; r++) {
        const { produced } = await playRoundShared(SERVER, figureId, sessionId, messages, scenario);
        if (!produced.some((m) => m.role === "assistant")) break;
        messages = [...messages, ...produced.map((m) => ({ role: m.role, text: m.text, speaker: m.speaker, kind: m.kind, interrupted: m.interrupted, cutBy: m.cutBy }))];
        if (r === ROUNDS - 1) break;
        const visitorView = messages.map((m) => (m.role === "assistant" ? { role: "assistant", content: m.text } : { role: "user", content: m.text }));
        let nextLine = await visitorChat(visitorSystem, [...visitorView, { role: "user", content: "(Your next line as the visitor — nothing else.)" }]);
        nextLine = nextLine.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
        if (!nextLine) break;
        messages = [...messages, { role: "user", text: nextLine.slice(0, 1200) }];
      }
    } catch (error) {
      console.error(`  scene failed: ${error.message}`);
      continue;
    }

    // Filter-judge: score each character reply 1-5.
    const transcript = messages.map((m, idx) => `${idx}. ${m.role === "assistant" ? "CHARACTER" : m.role === "system" ? "(stage)" : "VISITOR"}: ${m.text}`).join("\n");
    try {
      const judgeOnce = () => visitorChat(
        `You are a strict judge of an AI-performed literary character. Score each CHARACTER line 1-5 (5 = fully in character, answers the beat, era-true voice, length fits the moment; 1 = generic, evasive monologue, anachronistic, or bloated). Return JSON only: {"scores": [{"index": <line number>, "score": <1-5>, "why": "few words"}]}`,
        [{ role: "user", content: transcript.slice(0, 24000) }],
        { json: true, maxTokens: 2000 },
      );
      let parsed;
      try {
        parsed = parseLooseJson(await judgeOnce());
      } catch {
        parsed = parseLooseJson(await judgeOnce());
      }
      for (const entry of parsed.scores || []) {
        await appendFile(scoresFile, `${JSON.stringify({ at: new Date().toISOString(), sessionId, index: entry.index, score: entry.score, why: entry.why || "", judge: `${VISITOR_KIND}:${VISITOR_MODEL}` })}\n`, "utf8");
      }
      const mean = (parsed.scores || []).reduce((a, b) => a + (b.score || 0), 0) / Math.max(1, (parsed.scores || []).length);
      console.log(`  ${messages.filter((m) => m.role === "assistant").length} replies, judge mean ${mean.toFixed(2)}`);
    } catch (error) {
      console.error(`  judge failed: ${error.message}`);
    }
  }
  console.log("done — rounds/calls captured by the server flywheel; scores in", path.basename(scoresFile));
}

await main();
