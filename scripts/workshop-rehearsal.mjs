// W6a: the rehearsal — a simulated period house watches the play and reacts.
//
// Five playgoer TYPES (invented types grounded in public-domain period
// description — Dekker's Gull's Horn-book, already a donor text, gives the
// gallant on his stool and the nut-cracking pit). Their signal is
// BEHAVIOURAL, never analytical: where they laughed, where they talked, what
// they carry out into the yard. The aggregate house report is the finding
// source the dramaturg natively reads — what a house will bear — and the
// reading pass consumes it via --house.
//
// Threats (spec Part L): this is an induction device and a relative
// instrument (same house, version over version). It is NEVER evidence about
// 1613. A behavioural-register scan flags critic-speak in any persona line.
//
//   node scripts/workshop-rehearsal.mjs --twin shakespeare --play the-glass-full [--judge sonnet]
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const providers = await import(new URL("../server/lib/providers.js", import.meta.url));
const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));
const { loadRun, runDir } = await import(new URL("../server/lib/workshop/run.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const t = process.argv[i];
  if (!t.startsWith("--")) continue;
  const next = process.argv[i + 1];
  if (next && !next.startsWith("--")) { args[t.slice(2)] = next; i++; } else args[t.slice(2)] = true;
}
const twinId = args.twin || "shakespeare";
const playId = args.play;
if (!playId) throw new Error("--play <id> is required");

const settings = await getSettings();
const house = args.judge === "sonnet"
  ? { kind: "anthropic", model: "claude-sonnet-5", apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 200000 }
  : await providers.resolveActive(settings, "voice");
const run = await loadRun(ROOT, twinId, playId);
if (!run) throw new Error(`no run at data/workshop/${twinId}/${playId}`);
const dir = runDir(ROOT, twinId, playId);
const versionN = (run.passes || []).length + 1; // v1 = as first assembled

const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

// Warm the local model.
try {
  const model = settings?.local?.model;
  if (house.kind !== "anthropic" && model) {
    await fetch(`${(settings.local.baseUrl || "http://localhost:11434").replace(/\/$/, "")}/api/generate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, prompt: "warm", stream: false, keep_alive: "45m", options: { num_predict: 1 } }),
    });
    log(`warmed ${model}`);
  }
} catch { /* cold start costs one retry */ }

// The panel. Wants are documented period appetites; every persona is BOUND
// to behaviour — what they did and felt in the house, in their own voice.
const COMMON = `You are watching a new play at the Blackfriars playhouse in the year 1613, one scene at a time as it is played. You know nothing after 1613. React ONLY as a playgoer: what made you laugh (and at what moment exactly), where you grew restless or fell to talking with your neighbour, what made you weep or hold your breath, what line you will repeat in the yard after, what you hissed at. You are NOT a scholar: you never speak of structure, pacing, registers, themes, or craft — you speak of what you did and felt in your seat. A scene that stirred nothing in a column gets an EMPTY list: an empty list is a true answer, most scenes will leave most lists empty, and only what truly moved you belongs in one. Return JSON only, exactly this shape:
{ "laughed": ["the exact moment, in your words"], "restless": ["where your mind wandered or you fell to talking"], "wept": ["what caught your breast"], "repeats": "the one line you will say again in the yard, or null", "hissed": ["what you cried against"] }`;

// v3: the between-acts word is asked in its OWN call over the persona's own
// diary of the WHOLE act (under v2 it was asked inside the act's last scene
// call, so every "act word" was really a last-scene word — and the verdict,
// fed only those words, priced five scenes out of sixteen).
const ACT_WORD_ASK = `The act has just ended and the music plays between the acts. Below is your own diary of this act, scene by scene — what you yourself laughed at, wept at, grew restless in, hissed at, and would repeat. From the WHOLE act, not only its last scene, say the one sentence you turn and say to your neighbour as the act ends, in your own voice. Return JSON only: { "actWord": "one sentence" }`;

const VERDICT_ASK = `The play is done and you are out in the yard. Below are the things you yourself said to your neighbour between the acts, and your own diary of the whole afternoon — what you laughed at, wept at, hissed at, and will repeat in the yard. From ALL of it, give your verdict. Return JSON only: { "applause": true|false, "wouldPayAgain": true|false, "yardVerdict": "one sentence on the whole play, in your own voice" }`;

const PANEL = [
  { id: "groundling", system: `You are a leatherworker's apprentice who paid your penny and stands in the pit, cracking nuts. You want blood, bawdry, a clown's business, a song to catch, and great men brought low. Long grave speeches make you talk to your neighbour about the bear-baiting. ${COMMON}` },
  { id: "citizens-wife", system: `You are a citizen's wife of Cheapside, come with your gossip. You want the story above all — who loves, who is wronged, who is saved; you weep easily at a father's grief and a daughter's duty, and you hate cruelty that goes unpaid. ${COMMON}` },
  { id: "inns-man", system: `You are a young student of the Inns of Court. You want wit: a word turned to a second sense, an argument capped smartly, a Latin tag to steal for your commonplace book. A speech without a quibble in it is a sermon to you. ${COMMON}` },
  { id: "gallant", system: `You are a gallant seated on a stool at the stage's edge, come as much to be seen as to see. You want novelty, fashion, a fine rage, a duel, something to talk of at the ordinary tomorrow; you bore quickly and show it by taking tobacco and talking loudly. ${COMMON}` },
  { id: "old-playgoer", system: `You are an old playgoer who saw Tarlton in his glory and measures every company against him. You want the clown's turn above everything, a jig, a song with a burden, and you grieve aloud that the new plays are all talk and no mirth. ${COMMON}` },
  // The v4 panel additions: the first five voters all came for mirth, so
  // every grave play floored at 0 regardless of craft — a measured sampling
  // bias, not a finding about the plays. These two are the period's attested
  // tragedy appetites, and their applause must be EARNED: a bad tragedy
  // leaves them cold too, which is the whole point — a gradient among grave
  // plays instead of a floor.
  { id: "revenger", system: `You are a grocer's apprentice who has stood in the yard for The Spanish Tragedy more times than you can count and can say Hieronimo's mad speech by heart. You want a ghost that cries for justice, blood answered with blood, a great man brought to a great fall, and above all a death scene that makes the hair stand on your neck. You measure every tragedy against Hieronimo, and a tragedy that merely moans without a reckoning bores you as much as a jig — you came to feel the cold hand on your shoulder, and you know the true article from the counterfeit. ${COMMON}` },
  { id: "sober-citizen", system: `You are a sober haberdasher of the city, a churchwarden of your parish, come a little against your conscience because your wife would see the play. You distrust jigs and bawdry; what you pay for is MATTER: wrongdoing paid home, judgment justly delivered, the mighty humbled, grief honestly grieved, a lesson your apprentices could profit by. A play that instructs and moves you earns your hands; a play that is merely loud, or merely sad without justice in it, does not — and you go home ashamed when the house laughs at filth. ${COMMON}` },
];


// ---------- the house watches, scene by scene (instrument v2) ----------
// v1 watched act-concatenations with every scene cut at 3,800 chars and no
// memory between acts — once the improved plays outgrew the cap, the house
// was seeing 38% of the text and pronouncing whole-play verdicts from act
// five alone, which is why applause "held flat" through measured
// improvements. v2: FULL scene text per call (the local context is 32k
// tokens; the largest scene is ~2.6k), each persona carries their own
// between-act words forward, and the final verdict is delivered over their
// own five act-notes. v1 and v2 numbers are NOT comparable.
const orderedScenes = run.scenes.filter((s) => s.text).sort((a, b) => a.n - b.n);
const lastSceneOfAct = new Map();
for (const s of orderedScenes) lastSceneOfAct.set(s.act, s.n);
const personaRecords = Object.fromEntries(PANEL.map((p) => [p.id, { reactions: [], actWords: [], playVerdict: null }]));

// One compact line of a persona's own diary for one scene — their words,
// clipped, or the honest "nothing moved you".
const clip = (s, n = 80) => String(s).replace(/\s+/g, " ").slice(0, n);
const diaryLine = (r) => {
  const bits = [
    r.laughed[0] ? `laughed — ${clip(r.laughed[0])}` : null,
    r.wept[0] ? `wept — ${clip(r.wept[0])}` : null,
    r.restless[0] ? `restless — ${clip(r.restless[0])}` : null,
    r.hissed[0] ? `hissed — ${clip(r.hissed[0])}` : null,
    r.repeats ? `will repeat: "${clip(r.repeats)}"` : null,
  ].filter(Boolean);
  return `${r.scene}: ${bits.join("; ") || "nothing moved you"}`;
};

for (const scene of orderedScenes) {
  const endsAct = lastSceneOfAct.get(scene.act) === scene.n;
  for (const persona of PANEL) {
    const rec = personaRecords[persona.id];
    const trail = rec.actWords.length
      ? `

What you have said to your neighbour between the acts so far:
${rec.actWords.map((w) => `after act ${w.act}: "${w.word}"`).join("\n")}`
      : "";
    // v3: within-act memory — their own diary of THIS act's earlier scenes
    // rides into the call, so a scene is watched as part of an act, not in
    // isolation (under v2 a persona watching 2.2 had no memory of 2.1).
    const thisAct = rec.reactions.filter((r) => r.act === scene.act);
    const actSoFar = thisAct.length
      ? `

Your own diary of this act so far:
${thisAct.map(diaryLine).join("\n")}`
      : "";
    const raw = await providers.chatCompletion({
      provider: house,
      system: persona.system,
      messages: [{ role: "user", content: `ACT ${scene.act}, SCENE ${scene.scene}.${trail}${actSoFar}

The scene as played:

${scene.text}` }],
      maxTokens: 3000,
      stream: true,
      onDelta: () => {},
    });
    const { parsed } = await parseWithRepair({ raw, provider: house });
    const r = parsed || {};
    rec.reactions.push({ scene: `${scene.act}.${scene.scene}`, act: scene.act, laughed: r.laughed || [], restless: r.restless || [], wept: r.wept || [], repeats: r.repeats || null, hissed: r.hissed || [] });
  }
  log(`${scene.act}.${scene.scene} played to the house${endsAct ? " (act ends)" : ""}`);
  // v3: the between-acts word, in its own call, over the whole act's diary.
  if (endsAct) {
    for (const persona of PANEL) {
      const rec = personaRecords[persona.id];
      const actDiary = rec.reactions.filter((r) => r.act === scene.act).map(diaryLine).join("\n");
      const raw = await providers.chatCompletion({
        provider: house,
        system: persona.system,
        messages: [{ role: "user", content: `${ACT_WORD_ASK}

Your diary of act ${scene.act}:
${actDiary || "(nothing set down)"}` }],
        maxTokens: 1500,
        stream: true,
        onDelta: () => {},
      });
      const { parsed } = await parseWithRepair({ raw, provider: house });
      if (parsed?.actWord) rec.actWords.push({ act: scene.act, word: String(parsed.actWord) });
    }
    log(`  act ${scene.act} ends — the panel speaks between the acts`);
  }
}
// The verdict, in the yard, over their own trail AND their own diary of the
// whole afternoon (v2 fed the trail alone — five sentences deciding the play).
for (const persona of PANEL) {
  const rec = personaRecords[persona.id];
  const afternoon = rec.reactions.map(diaryLine).join("\n");
  const raw = await providers.chatCompletion({
    provider: house,
    system: persona.system,
    messages: [{ role: "user", content: `${VERDICT_ASK}

Your words between the acts:
${rec.actWords.map((w) => `after act ${w.act}: "${w.word}"`).join("\n") || "(you said little)"}

Your diary of the afternoon:
${afternoon || "(nothing set down)"}` }],
    maxTokens: 2000,
    stream: true,
    onDelta: () => {},
  });
  const { parsed } = await parseWithRepair({ raw, provider: house });
  rec.playVerdict = parsed || null;
  log(`${persona.id}: ${rec.playVerdict?.applause ? "applauds" : "sits on his hands"}`);
}

// ---------- aggregate: the house report ----------
const sceneIds = run.scenes.filter((s) => s.text).map((s) => `${s.act}.${s.scene}`);
const scenes = sceneIds.map((id) => {
  const per = PANEL.map((p) => personaRecords[p.id].reactions.filter((r) => String(r.scene) === id));
  const flat = per.flat();
  return {
    scene: id,
    laughter: per.filter((rs) => rs.some((r) => (r.laughed || []).length)).length,
    restless: per.filter((rs) => rs.some((r) => (r.restless || []).length)).length,
    weeping: per.filter((rs) => rs.some((r) => (r.wept || []).length)).length,
    hisses: flat.flatMap((r) => r.hissed || []),
    laughedAt: flat.flatMap((r) => r.laughed || []).slice(0, 6),
    restlessAt: flat.flatMap((r) => r.restless || []).slice(0, 6),
    repeats: flat.map((r) => r.repeats).filter(Boolean).slice(0, 4),
  };
});
const verdicts = PANEL.map((p) => ({ persona: p.id, ...(personaRecords[p.id].playVerdict || {}) }));
const applause = verdicts.filter((v) => v.applause).length;
const again = verdicts.filter((v) => v.wouldPayAgain).length;

// Behavioural-register gate: a persona that talks like a critic is a broken
// instrument, not a finding.
// "pacing" and "register" are excluded: every flag either ever raised was a
// thing ON STAGE — a character walking his chamber, a captain's record book
// — behaviour and props, not critic-speak.
const CRITIC_WORDS = /\b(dramaturg\w*|structur\w*|characteri[sz]ation|thematic\w*|verisimilitude|monogeneric)\b/i;
const criticLeaks = [];
for (const [id, rec] of Object.entries(personaRecords)) {
  for (const text of JSON.stringify(rec).match(/"[^"]{10,}"/g) || []) {
    if (CRITIC_WORDS.test(text)) criticLeaks.push({ persona: id, text: text.slice(0, 120) });
  }
}

const report = {
  at: new Date().toISOString(),
  play: playId,
  version: `v${versionN}`,
  // v4 = the v3 mechanics (within-act diary, act-word over the whole act,
  // verdict over trail + full diary) with the SEVEN-voter panel. A panel
  // change is an instrument change: v3 and v4 numbers are never compared,
  // and applause under v4 reads out of 7.
  instrument: "house-v4",
  house: house.model || house.kind,
  panel: PANEL.map((p) => p.id),
  totals: {
    applause: `${applause}/${PANEL.length}`,
    wouldPayAgain: `${again}/${PANEL.length}`,
    laughterScenes: scenes.filter((s) => s.laughter > 0).length,
    silentScenes: scenes.filter((s) => s.laughter === 0).length,
    restlessScenes: scenes.filter((s) => s.restless >= 2).length,
  },
  scenes,
  verdicts,
  actWords: Object.fromEntries(Object.entries(personaRecords).map(([id, r]) => [id, r.actWords])),
  // v3: the full per-persona diary, attributed — so an audit of verdicts
  // against scene responses never again has to reverse-engineer attribution
  // from aggregate columns.
  diary: Object.fromEntries(Object.entries(personaRecords).map(([id, r]) => [id, r.reactions])),
  criticLeaks,
};
const outFile = path.join(dir, `house-v${versionN}.json`);
await writeFile(outFile, JSON.stringify(report, null, 2) + "\n", "utf8");

console.log(`\n===== THE HOUSE, version v${versionN} (${report.house}) =====`);
console.log(`applause ${report.totals.applause} · would pay again ${report.totals.wouldPayAgain} · scenes with laughter ${report.totals.laughterScenes}/${sceneIds.length} · restless scenes ${report.totals.restlessScenes}`);
for (const s of scenes) {
  console.log(`  ${s.scene}: laughter ${s.laughter}/5, restless ${s.restless}/5${s.weeping ? `, weeping ${s.weeping}/5` : ""}${s.repeats.length ? ` — repeated: "${String(s.repeats[0]).slice(0, 60)}"` : ""}`);
}
for (const v of verdicts) console.log(`  ${v.persona}: ${v.applause ? "applauds" : "sits on his hands"} — ${String(v.yardVerdict || "").slice(0, 110)}`);
if (criticLeaks.length) console.log(`\nWARNING: ${criticLeaks.length} persona line(s) slipped into critic-speak — instrument needs mending before findings are trusted.`);
console.log(`\nsaved ${outFile}`);
