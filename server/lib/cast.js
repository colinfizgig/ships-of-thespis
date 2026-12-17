import { psychePortrait } from "./compile.js";
import { parseWithRepair } from "./json-repair.js";
import { chatCompletion } from "./providers.js";

// ---------------------------------------------------------------------------
// Multi-character scenes.
//
// A "cast" is the set of characters present. Each AI-driven character gets its
// own compiled prompt plus a "who else is here" section; the visitor may play
// as one cast member (their lines are then attributed to that character and
// the others perceive them as such).
// ---------------------------------------------------------------------------

export function displayName(figure) {
  return figure.manifest?.shortName || figure.manifest?.displayName || figure.id;
}

// Near-duplicate detection: word-trigram Jaccard against a character's own
// recent lines. Small local models loop; this catches it mechanically.
function trigrams(text) {
  const words = String(text || "").toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
  const set = new Set();
  for (let i = 0; i + 2 < words.length; i++) set.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  return set;
}

export function repetitionScore(text, previousTexts) {
  const a = trigrams(text);
  if (a.size < 6) return 0;
  let best = 0;
  for (const prev of previousTexts) {
    const b = trigrams(prev);
    if (!b.size) continue;
    let inter = 0;
    for (const g of a) if (b.has(g)) inter += 1;
    const jaccard = inter / (a.size + b.size - inter);
    if (jaccard > best) best = jaccard;
  }
  return best;
}

// Strip a self-label a model sometimes prepends in group scenes ("Victor: …").
export function stripSelfLabel(text, figure) {
  const names = [figure.manifest?.displayName, figure.manifest?.shortName, figure.id].filter(Boolean);
  let out = text.trim();
  for (const name of names) {
    const pattern = new RegExp(`^\\**${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\**\\s*[:：—-]\\s*`, "i");
    if (pattern.test(out)) {
      out = out.replace(pattern, "").trim();
      break;
    }
  }
  return out;
}

// "# Who else is here" for a given character's prompt.
export function othersSection({ self, cast, playAs, playedFigure, visitor = null }) {
  const lines = [];
  for (const other of cast) {
    if (other.id === self.id) continue;
    if (playAs && other.id === playAs) continue; // covered by the visitor line below
    lines.push(`- ${psychePortrait(other)}`);
  }

  let visitorLine;
  if (playAs && playedFigure) {
    visitorLine = `- **The visitor is ${playedFigure.manifest?.displayName || playedFigure.id}.** ${psychePortrait(playedFigure)} Whatever the visitor says and does, it is ${displayName(playedFigure)} saying and doing it, in that body, with that history as you know it. Respond to them exactly as you would to ${displayName(playedFigure)} — including whatever you feel about them.`;
  } else if (visitor?.name) {
    visitorLine = `- **${visitor.name}** — ${visitor.description || "a person present in the scene with you"}. This is who the visitor is; whatever they say and do, it is ${visitor.name} saying and doing it. Treat them exactly as ${visitor.name}, with the standing that implies.`;
  } else {
    visitorLine = `- The visitor: a person present in the scene with you, addressed and treated as your instructions describe.`;
  }

  const relations = [];
  if (self.psyche?.stances?.known) {
    for (const other of cast) {
      if (other.id === self.id) continue;
      const otherName = other.manifest?.displayName || other.id;
      const otherShort = displayName(other);
      const match = Object.entries(self.psyche.stances.known).find(([name]) => {
        const n = name.toLowerCase();
        return n.includes(otherShort.toLowerCase()) || otherName.toLowerCase().includes(n) || n.includes(otherName.toLowerCase());
      });
      if (match) relations.push(`- Toward ${otherName}: ${match[1]}`);
    }
  }

  return `# Who else is here

You are not alone in this scene. Others present, whom you can see and hear, and who see and hear you:

${[...lines, visitorLine].join("\n")}

When another character speaks, their words reach you as speech in the room, marked with their name. Address them by name when you speak to them; you may speak to any of them, or to the visitor, or to everyone. Do not speak for anyone but yourself. Do not narrate what others feel or decide — only what you perceive.

Speak as yourself, in the first person, exactly as you would alone with the visitor: never begin your reply with your own name or any label, never describe yourself in the third person, and keep your *action beats* brief and your own.${relations.length ? `\n\nWhat you already feel toward those present:\n${relations.join("\n")}` : ""}`;
}

// Build the message list as one specific character sees it. Its own lines are
// "assistant"; everyone else's (other characters, the visitor, stage notes)
// arrive as "user" content prefixed with the speaker's name. Consecutive
// non-assistant messages are merged so roles alternate cleanly.
export function messagesFor({ selfId, messages, nameOf, visitorName }) {
  const out = [];
  let buffer = [];
  const flush = () => {
    if (buffer.length) {
      out.push({ role: "user", content: buffer.join("\n\n") });
      buffer = [];
    }
  };
  for (const message of messages) {
    if (message.role === "assistant" && (message.speaker || null) === selfId) {
      flush();
      out.push({ role: "assistant", content: message.text });
    } else if (message.role === "assistant" && message.speaker && message.speaker !== selfId) {
      buffer.push(`${nameOf(message.speaker)}: ${message.text}`);
    } else if (message.role === "assistant" && !message.speaker) {
      // Legacy single-character transcript: treat as our own lines.
      flush();
      out.push({ role: "assistant", content: message.text });
    } else if (message.role === "user") {
      buffer.push(`${visitorName}: ${message.text}`);
    } else if (message.role === "system") {
      buffer.push(`(Scene: ${message.text.replace(/^\(|\)$/g, "")})`);
    }
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------
// The director: decides which AI characters react this round, and in what
// order. Cheap, structured, and skipped when only one AI character exists.
// ---------------------------------------------------------------------------

// The shape of a reply, chosen per beat by the director. Local models ignore
// standing rules about length but obey the per-turn note, so length lives here.
export const SHAPES = {
  silence: "Say nothing at all this beat — one or two short action beats in *asterisks*, no spoken words.",
  word: "A word or a fragment: at most one short spoken sentence, and at most one brief action beat.",
  line: "One or two spoken sentences, and at most one brief action beat. Nothing more.",
  short: "Two to four spoken sentences and one or two brief action beats. One idea only.",
  full: "As long as it needs to be — you are actually telling something that takes length. Still no more than two action beats.",
};
// Testimony is speech: the visitor asks and the character answers aloud, with
// no stage (compile.js sets action beats up for the living scene only). So in
// testimony the shape line describes the spoken reply and nothing else. The
// scene texts above ask for beats on every turn, and a local voice supplies
// what the per-turn note asks for. A reply here always has words in it, so
// "silence" is the smallest spoken shape.
const SPOKEN_WORD = "A word or a fragment: at most one short spoken sentence.";
export const TESTIMONY_SHAPES = {
  silence: SPOKEN_WORD,
  word: SPOKEN_WORD,
  line: "One or two spoken sentences. Nothing more.",
  short: "Two to four spoken sentences. One idea only.",
  full: "As long as it needs to be — you are actually telling something that takes length.",
};
export function shapeText(shape, encounterMode = "scene") {
  const table = encounterMode === "testimony" ? TESTIMONY_SHAPES : SHAPES;
  return table[shape] || "";
}
export function normalizeShape(raw) {
  const key = String(raw || "").trim().toLowerCase();
  return SHAPES[key] ? key : null;
}

// Does the visitor's latest beat press the character — a question, a charge, a
// demand? Only then can a reply be evasive.
const PRESS_RE = /\?|\b(you (lied|lie|knew|know|did|are lying|took|killed|stole|hid|betrayed|sabotaged)|admit|confess|liar|answer me|tell me|why did you|did you|explain yourself|i know what you)\b/i;
export function latestVisitorBeat(recentMessages) {
  for (let i = recentMessages.length - 1; i >= 0; i--) if (recentMessages[i].role === "user") return recentMessages[i];
  return null;
}
export function beatPresses(text) {
  const spoken = String(text || "").replace(/\*[^*]*\*/g, " ");
  return PRESS_RE.test(spoken);
}

// Interruptions. An interrupted line is cut live: once the speaker has finished
// `sentences` spoken sentences and is a few words into the next, the stream is
// aborted and the line ends on a dash. Sentences and words are counted outside
// *action beats*. Returns the index to cut at, or -1 if not reached yet.
export const CUT_SENTENCES = { early: 1, mid: 2, late: 3 };
export function findCut(text, sentences, extraWords = 5) {
  let inAction = false;
  let done = 0;
  let wordsAfter = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "*") { inAction = !inAction; inWord = false; continue; }
    if (inAction) continue;
    const isSpace = /\s/.test(ch);
    if (done >= sentences) {
      if (!isSpace && !inWord) { inWord = true; }
      if (isSpace && inWord) { inWord = false; wordsAfter += 1; if (wordsAfter >= extraWords) return i; }
      continue;
    }
    if (/[.!?…]/.test(ch)) {
      // A terminator followed by closing quotes/space ends a sentence.
      let j = i + 1;
      while (j < text.length && /["”’'\)]/.test(text[j])) j++;
      if (j >= text.length || /\s/.test(text[j])) { done += 1; i = j - 1; inWord = false; }
    }
  }
  return -1;
}
export function cutLine(text, index) {
  const head = text.slice(0, index).replace(/[\s,;:—–-]+$/, "");
  // Cut inside an action beat: close the asterisks so it still reads as one.
  const openBeat = (head.match(/\*/g) || []).length % 2 === 1;
  return head + (openBeat ? "—*" : "—");
}
export function lastWords(text, count = 12) {
  // Drop action beats (three or more words in asterisks); keep *emphasis*.
  const spoken = String(text || "").replace(/\*([^*]*)\*/g, (m, inner) => (inner.trim().split(/\s+/).length >= 3 ? " " : inner)).replace(/—$/, "").trim().split(/\s+/).filter(Boolean);
  if (!spoken.length) {
    const any = String(text || "").replace(/\*/g, " ").replace(/—$/, "").trim().split(/\s+/).filter(Boolean);
    return any.slice(-count).join(" ");
  }
  return spoken.slice(-count).join(" ");
}

const DIRECTOR_SYSTEM = `You are the director of a live scene between a visitor and one or more fictional characters. You decide who reacts and in what order, and you give each reacting character a short private note that serves the story's direction without ever breaking their character. Return JSON only.`;

function renderWindow(recentMessages, nameOf, visitorName, count = 6) {
  return recentMessages.slice(-count).map((message) => {
    if (message.role === "assistant") return `${nameOf(message.speaker) || "Character"}: ${message.text}${message.interrupted ? ` [cut off${message.cutBy ? ` by ${message.cutBy}` : ""}]` : ""}`;
    if (message.role === "user") return `${visitorName}: ${message.text}`;
    return `(Scene: ${message.text})`;
  }).join("\n\n");
}

function renderBoundaries(secrets, aiCast) {
  const lines = [];
  for (const figure of aiCast) {
    const text = secrets?.[figure.id];
    if (typeof text === "string" && text.trim()) lines.push(`- ${displayName(figure)}: ${text.trim()}`);
  }
  return lines.join("\n");
}

// A compressed psyche for the appraiser: enough to judge how a beat lands.
function psycheDigest(figure) {
  const p = figure.psyche || {};
  const bits = [];
  if (p.temperament?.core) bits.push(`nature: ${p.temperament.core}`);
  if (Array.isArray(p.drives) && p.drives.length) bits.push(`drives: ${p.drives.slice(0, 4).join("; ")}`);
  if (Array.isArray(p.fears) && p.fears.length) bits.push(`fears: ${p.fears.slice(0, 4).join("; ")}`);
  if (Array.isArray(p.levers) && p.levers.length) bits.push(`what moves them: ${p.levers.slice(0, 3).join("; ")}`);
  return bits.join(". ").slice(0, 900);
}

// Decide who reacts and (when direction or boundaries exist) what private note
// each gets. When `inner` entries are supplied, the same call also appraises
// each character's inner life: an intention for the next beat and how the
// latest beat moved their mood and their stance toward the visitor.
// Returns { order: [id], notes: { id: string }, inner: { id: appraisal } }.
export async function directRound({ provider, aiCast, nameOf, recentMessages, visitorName, ledger, direction = "", secrets = null, inner = null, presentNames = [], beat = false, briefText = "", opening = false, narrator = "off", interruptions: allowInterruptions = false }) {
  const boundaries = renderBoundaries(secrets, aiCast);
  const hasGuidance = Boolean(direction?.trim()) || Boolean(boundaries);
  const appraise = Array.isArray(inner) && inner.length > 0;
  const narrate = narrator === "sparse" || narrator === "always";
  if (aiCast.length <= 1 && !hasGuidance && !appraise && !beat && !narrate) return { order: aiCast.map((figure) => figure.id), notes: {}, shapes: {}, inner: {}, stage: "", interruptions: {} };
  let sinceStage = 0;
  for (let i = recentMessages.length - 1; i >= 0; i--) {
    if (recentMessages[i].role === "system" && recentMessages[i].kind === "stage") break;
    if (recentMessages[i].role === "user") sinceStage += 1;
  }
  const everNarrated = recentMessages.some((m) => m.role === "system" && m.kind === "stage");
  const lastAssistant = [...recentMessages].reverse().find((m) => m.role === "assistant");
  const cutByVisitor = lastAssistant?.interrupted && lastAssistant?.cutBy && (recentMessages[recentMessages.length - 1]?.role === "user") ? nameOf(lastAssistant.speaker) : "";

  const window = renderWindow(recentMessages, nameOf, visitorName);
  const roster = aiCast.map((figure) => `- id "${figure.id}": ${displayName(figure)} — ${figure.manifest?.description || ""}`).join("\n");
  // A virtual twin is directed for FIDELITY, never for theatrical effect: the
  // dramaturg's instincts (manufactured tension, agendas, guarded edges, prop
  // business) are exactly what makes a twin feel like a character instead of
  // the person.
  const twins = aiCast.filter((figure) => figure.manifest?.kind === "twin");
  const twinBlock = twins.length
    ? `\nFIDELITY, NOT DRAMA — ${twins.map((figure) => displayName(figure)).join(", ")} ${twins.length === 1 ? "is a VIRTUAL TWIN of a real, living person" : "are VIRTUAL TWINS of real, living people"}. Direct them for fidelity to who they actually are, never for theatrical effect. NEVER invent tension, stakes, agendas, or subtext for them: no sales or business angles, no "professional boundaries", no edges to protect, no ego traps, no wounds or weights their record does not hold. Do not steer them toward their work, tools, or props to make a beat playable. Their default beat is curious, receptive listening: follow the other speaker's thread wherever it goes (including the philosophical), ask about the other person's idea, and concede plainly when the other person is right — calm agreement, delight, and being taught something are complete beats. Prefer "short", "line", or "silence" for them.\n`
    : "";
  const seeding = opening && Boolean(briefText);
  const innerText = appraise
    ? inner.map(({ figure, summary }) => `- ${figure.id} (${displayName(figure)}): ${psycheDigest(figure)}. ${seeding ? `Resting baseline from nature alone (the brief overrides this — do NOT copy these numbers back): ${summary}` : summary}`).join("\n")
    : "";
  const peopleList = presentNames.length ? presentNames.join(", ") : visitorName;
  const decideText = beat
    ? `A BEAT PASSES: ${visitorName} says and does nothing. Decide who, if anyone, acts now on what they want — speaking to someone present, doing something, or breaking a silence — and in what order. A character may well stay silent; return an empty order if no one would act. A character the ledger records as having left the scene cannot act.`
    : opening
      ? `THE SCENE IS OPENING${briefText ? " on the brief above" : ""}. Decide who speaks or acts first${aiCast.length <= 1 ? " (there is only one character; they open)" : ""}, in order.`
      : `Decide who reacts now, in order${aiCast.length <= 1 ? " (there is only one character; they react)" : ": whoever was directly addressed or acted upon almost always reacts first; others if they plausibly would; at least one must react; usually 1 or 2. A character the ledger records as having left the scene does not react"}.${cutByVisitor ? ` ${visitorName} just CUT ${cutByVisitor} OFF mid-sentence (their last line ends on a dash). ${cutByVisitor} reacts first, in their nature — pushing through to finish the thought, louder, or yielding to what was thrown at them — and the note must say which.` : ""}`;

  let raw = "";
  try {
    raw = await chatCompletion({
      provider,
      tag: "director",
      system: DIRECTOR_SYSTEM,
      messages: [
        {
          role: "user",
          content: `Characters who may react (use their ids):
${roster}
${twinBlock}${direction?.trim() ? `\nWHERE THE STORY SHOULD GO (the director's intent): ${direction.trim()}\n` : ""}${boundaries ? `\nKNOWLEDGE BOUNDARIES (what each character must not know or must not reveal — enforce these):\n${boundaries}\n` : ""}${briefText ? `\nSCENE BRIEF (the situation as the scene opens; on the opening round, set each character's mood and intention to match it):\n${briefText}\n` : ""}${innerText ? `\nINNER LIFE of each character (private; nature, and where their feelings stand right now):\n${innerText}\n` : ""}
${ledger ? `Scene so far: ${JSON.stringify(ledger)}\n\n` : ""}${window ? `Latest beats:\n${window}` : "Nothing has been said yet."}

${decideText} ${hasGuidance || beat || opening ? `For each ${beat || opening ? "acting" : "reacting"} character write a private note of one or two sentences: a PLAYABLE BEAT in plain, concrete language — what they want in this moment, what they do or say next, what to steer toward or away from — that answers what just happened${beat ? " (or, since nothing was said, that pursues what they want)" : ""} and serves the story's direction while honoring any boundary (e.g. "you do not know X; if pressed, deflect as someone genuinely ignorant would"). Never dictate exact words. Never write atmosphere or interior description ("she senses something unspoken") — that is not a beat and the character will only paraphrase it. Never reuse the characters' own phrasing. Notes must be things the character could act on without knowing they were directed.` : "Notes may be left empty."}

For each ${beat || opening ? "acting" : "reacting"} character also choose the SHAPE of their reply, from what the beat calls for — one of: "silence" (they would say nothing; they only act), "word" (a word or a fragment — a shock, an impossible object, a blow, a name spoken), "line" (one or two sentences — a blunt question, an accusation, a wound, a plain exchange, a third answer to the same question), "short" (two to four sentences — the ordinary beat), "full" (only when they are actually telling something that takes length: a story asked for, a confession that has finally come). "short" is the default only for an ordinary exchange. A shock, an object put in front of them, a blow, a touch, a name they did not expect, a plain yes-or-no question, or a repeated question calls for "word" or "line" — choose those whenever the beat is sharp; "full" is rare. Never choose the same shape three rounds running when the beats differ. When the visitor is leaving or has left, prefer "line" or "silence". PATIENCE rules the shape: a character whose patience is thinning (the INNER LIFE summary shows it) gets "line" or "word"; one whose patience is at or below its break point gets "word", "line", or "silence" — never "short" or "full" — and their note says what breaking looks like for them (refuse, snap, go quiet, leave).${appraise ? `

Then, for EVERY character listed under INNER LIFE (${beat || opening ? "acting" : "reacting"} or not), appraise how the latest beat landed on THEM given their nature and their current state, and what they now want:
${opening && briefText
  ? `- "mood": ABSOLUTE values (0–100) for anger, fear, sorrow, joy, shame, desire as the scene opens, judged from what the BRIEF says they feel and from their nature — set every axis, and make them differ from the resting baseline wherever the brief gives reason (a character described as "simmering with resentment" has high anger and low joy; "exhausted and haunted" has high sorrow and fear). Reserve 85+ for extremity; tense or frightened is 55–75.
- "toward": for each person present — ${peopleList} — ABSOLUTE values (0–100) for trust, affection, fear, resentment as the scene opens, judged from the brief and their history with THAT person: someone they love or hate is far from a stranger's baseline; each person gets their own numbers.`
  : `- "mood": signed integer changes to any of anger, fear, sorrow, joy, shame, desire (0–100 scale). Only axes that moved. Typical 5–15; 20+ only for a shock; an axis already at 85 or more moves further only for a genuine shock, and a quiet beat lets it ease. A fearful nature's fear rises at a raised voice; a proud one's anger; kindness raises joy and lowers fear; being ignored raises resentment or sorrow. JOY means gladness or delight and nothing else: relief, calm, numbness, resolve, or a quieted mind are NOT joy (calm lowers fear; numbness lowers everything, joy included).
- "toward": for each person present they hold a stance toward — ${peopleList} — signed integer changes to trust, affection, fear, resentment. Only people whose standing moved this beat. Typical 3–10. TRUST means expecting that person to act in one's interest — believing their facts is not trusting them; if the character now believes they mean to use, harm, or expose them, trust falls or stays low even as fear rises.`}
- "threat": true if the character now believes ${visitorName} means to use, harm, expose, or manipulate them; false otherwise.
- "patience": signed integer change to their PATIENCE this beat (a fast stock, 0–100; the summary gives the current value and where it breaks). Being asked the same thing again, talked over or cut off, ignored, contradicted, kept waiting, lectured, or made to repeat themselves COSTS 5–20 (more on a second repetition); being heard, answered plainly, yielded to, given a silence, or shown a kindness RESTORES 5–15; 0 when nothing touched it.
- "intention": one concrete WANT for their next beat, in their own terms — a goal, not a mood, not a line ("make him say why he came", "get to the door without being noticed", "be forgiven", "find out what she knows"). It must follow from their drives, fears, and mood${direction?.trim() ? ", and it must serve the director's intent above" : ""}${briefText ? ", and on the opening round it should be what the brief says they want" : ""}. Change it when the scene changes it; keep it when it still holds.
- "tactic": a few words on how they will go about it ("answer with a question", "go still and quiet", "flatter him").
- "belief": one sentence — what they now think ${visitorName} knows, suspects, or is really after, and (if they are being pressed) the specific thing they fear is meant ("he cannot know about Justine — he is fishing"; "she has guessed I read the letter"). Update it whenever the last beat gives reason; keep it otherwise.` : ""}

${narrate ? `
THE STAGE (a narrator who sees the room, never the minds): ${narrator === "always" ? "write one stage line this round" : `write a stage line ONLY if the moment needs one — a beat just passed in silence, the place or light or weather has shifted, something physical happened that nobody described, or it has been three or more beats since the last stage line (${everNarrated ? `the last one was ${sinceStage} beat${sinceStage === 1 ? "" : "s"} ago` : "there has been none yet"}); otherwise leave it EMPTY — most beats need none`} — "stage": one or two sentences, third person, present tense, plain and concrete: the light, the weather, a sound from outside, an object, where a body ended up, what a silence feels like in the room. NEVER speech, NEVER what a character thinks or feels or wants, NEVER an event that advances the plot (no arrivals, no letters, no gunshots); name characters by name, and never narrate ${visitorName}'s inner life either. It is heard by everyone present.` : ""}${allowInterruptions ? `
INTERRUPTIONS: if the scene is heated — two characters contradicting each other, a raised voice, someone who cannot let a sentence stand — ONE character may cut another off this round: "interruptions": { "<id who interrupts>": { "interrupts": "<id being cut off>", "at": "early|mid|late" } } ("early" = after their first sentence, "mid" after the second, "late" after the third). The one cut off comes earlier in the order than the one who interrupts; the interrupter gets one sharp line and the interrupted one then resumes. The interrupter should be the one whose PATIENCE is gone or nearly gone (see the INNER LIFE summary: a value at or below its break point) with anger to match — a character with ample patience rarely cuts anyone off. Use it only when the heat is real, at most once per round, never on a calm exchange. Otherwise return {}.` : ""}

Return: { "order": ["id"], "notes": { "id": "note" }, "shapes": { "id": "silence|word|line|short|full" }${narrate ? `, "stage": ""` : ""}${allowInterruptions ? `, "interruptions": {}` : ""}${appraise ? `, "inner": { "id": { "mood": { "fear": 10 }, "toward": { "${presentNames[0] || visitorName}": { "trust": -5 } }, "intention": "...", "tactic": "...", "belief": "...", "threat": false, "patience": -10 } }` : ""}, "why": "one short sentence" }`,
        },
      ],
      temperature: 0.4,
      maxTokens: appraise ? 900 : 500,
      responseFormat: { type: "json_object" },
    });
  } catch {
    return { order: beat ? [] : [aiCast[0].id], notes: {}, shapes: {}, inner: {}, stage: "", interruptions: {} };
  }

  const { parsed } = await parseWithRepair({ raw, provider });
  const valid = new Set(aiCast.map((figure) => figure.id));
  const order = Array.isArray(parsed?.order) ? parsed.order.filter((id, index, arr) => valid.has(id) && arr.indexOf(id) === index) : [];
  if (beat && !order.length) {
    // Silence is a legitimate outcome of a beat.
    const silentInner = {};
    if (appraise && parsed?.inner && typeof parsed.inner === "object") {
      for (const [id, appraisal] of Object.entries(parsed.inner)) if (valid.has(id) && appraisal && typeof appraisal === "object") silentInner[id] = appraisal;
    }
    return { order: [], notes: {}, shapes: {}, inner: silentInner, stage: narrate && typeof parsed?.stage === "string" ? parsed.stage.trim().slice(0, 400) : "", interruptions: {}, why: typeof parsed?.why === "string" ? parsed.why.slice(0, 200) : "" };
  }
  const notes = {};
  if (parsed?.notes && typeof parsed.notes === "object") {
    for (const [id, note] of Object.entries(parsed.notes)) {
      if (valid.has(id) && typeof note === "string" && note.trim()) notes[id] = note.trim().slice(0, 400);
    }
  }
  const shapes = {};
  if (parsed?.shapes && typeof parsed.shapes === "object") {
    for (const [id, shape] of Object.entries(parsed.shapes)) {
      const key = normalizeShape(shape);
      if (valid.has(id) && key) shapes[id] = key;
    }
  }
  const innerOut = {};
  if (appraise && parsed?.inner && typeof parsed.inner === "object") {
    for (const [id, appraisal] of Object.entries(parsed.inner)) {
      // On a briefed opening the values are absolute targets, not deltas.
      if (valid.has(id) && appraisal && typeof appraisal === "object") innerOut[id] = opening && briefText ? { ...appraisal, absolute: true } : appraisal;
    }
  }
  const finalOrder = order.length ? order : [aiCast[0].id];
  const stage = narrate && typeof parsed?.stage === "string" ? parsed.stage.trim().slice(0, 400) : "";
  const interruptions = {};
  if (allowInterruptions && parsed?.interruptions && typeof parsed.interruptions === "object") {
    for (const [who, spec] of Object.entries(parsed.interruptions)) {
      const target = spec && typeof spec === "object" ? spec.interrupts : null;
      const at = CUT_SENTENCES[String(spec?.at || "").toLowerCase()] ? String(spec.at).toLowerCase() : "mid";
      if (valid.has(who) && valid.has(target) && who !== target && finalOrder.includes(target)) {
        interruptions[who] = { interrupts: target, at };
        break; // one per round
      }
    }
  }
  return { order: finalOrder, notes, shapes, inner: innerOut, stage, interruptions, why: typeof parsed?.why === "string" ? parsed.why.slice(0, 200) : "" };
}

// Review a spoken line against the character's knowledge boundaries and the
// story direction. Returns { ok, reason, correction }.
const REVIEW_SYSTEM = `You are a strict continuity editor for a live scene. You check one character's line against the knowledge boundaries, the director's intent, and the character's era. Return JSON only.`;

// Review a spoken line. Returns { ok, kind, reason, correction }, kind being
// "boundary" | "intent" | "evasion" | "era". Evasion is judged only against the
// visitor's LATEST beat, and only when that beat actually presses (a question,
// a charge, a demand); anachronism only when an era hint is given.
export async function reviewLine({ provider, figure, text, secrets, direction, recentMessages, nameOf, visitorName, eraHint = "" }) {
  const boundary = typeof secrets?.[figure.id] === "string" ? secrets[figure.id].trim() : "";
  const era = typeof eraHint === "string" ? eraHint.trim() : "";
  if (!boundary && !direction?.trim() && !era) return { ok: true };
  const latest = latestVisitorBeat(recentMessages);
  const pressed = Boolean(latest && beatPresses(latest.text));
  const earlier = latest ? recentMessages.slice(0, recentMessages.lastIndexOf(latest)) : recentMessages;
  const checks = [];
  if (boundary) checks.push(`BOUNDARY — the line uses, reveals, or clearly assumes knowledge the boundary forbids. Anything said aloud in the beats is known to everyone present — a name or fact spoken in the room cannot be a violation. "Must not reveal X" is about revealing; KNOWING X is not a violation, and neither is a knowing tone. Judge facts and disclosures, never tone, mood, or style.`);
  if (direction?.trim()) checks.push(`INTENT — the line does the OPPOSITE of the director's intent (yields when told not to yield, leaves when told to stay, reveals when told to withhold, forgives when told to stay cold). A line that merely fails to advance the intent, advances it weakly, or wanders is NOT an intent violation.`);
  if (pressed) checks.push(`EVASION — the LATEST beat quoted below put a specific question, charge, or demand to the character, and the line answers it with a general reflection (on truth, lies, memory, fate, suffering, what is left of a man…) or with a monologue about themselves instead of a move that meets it: answering, denying, asking what the other knows, admitting a part, refusing outright, or holding silent. Judge this ONLY against the latest beat quoted below — a question from an earlier beat does not count. A short answer followed by reflection is NOT evasion; a specific action that answers (handing something over, pushing the money away, covering the page) is NOT evasion. If it is evasion, the correction names the move to make and says to keep it to one or two sentences.`);
  if (era) checks.push(`ERA — the character is of: ${era}. The line uses vocabulary, concepts, or references the character could not have (later technology, later idioms, later science). Words the visitor spoke in the room are allowed back — the character may repeat what they heard, even if they do not understand it. Only flag a clear anachronism, never period style; when unsure, do not flag.`);
  let raw = "";
  try {
    raw = await chatCompletion({
      provider,
      tag: "review",
      system: REVIEW_SYSTEM,
      messages: [
        {
          role: "user",
          content: `Character: ${displayName(figure)}
${boundary ? `Boundary (must hold): ${boundary}\n` : ""}${direction?.trim() ? `Director's intent: ${direction.trim()}\n` : ""}
${earlier.length ? `Earlier beats (context only):\n${renderWindow(earlier, nameOf, visitorName, 3)}\n\n` : ""}${latest ? `THE LATEST BEAT from ${visitorName} (the one under review):\n${latest.text}\n\n` : ""}The character's new line:
"""${text}"""

Does the line VIOLATE any of these checks?
${checks.map((c, i) => `${i + 1}. ${c}`).join("\n")}

Minor drift is fine; only flag a clear violation, and when unsure answer false. Return:
{ "violates": true|false, "kind": "boundary|intent|evasion|era|", "reason": "one sentence, or empty", "correction": "if violates: one or two sentences of private direction telling the character how to respond instead, without breaking character — or empty" }`,
        },
      ],
      temperature: 0,
      maxTokens: 250,
      responseFormat: { type: "json_object" },
    });
  } catch {
    return { ok: true };
  }
  const { parsed } = await parseWithRepair({ raw, provider });
  if (!parsed || parsed.violates !== true) return { ok: true };
  const kindRaw = String(parsed.kind || "").toLowerCase();
  const kind = ["boundary", "intent", "evasion", "era"].find((k) => kindRaw.includes(k)) || (pressed && /evasi|monolog|reflect/i.test(parsed.reason || "") ? "evasion" : "boundary");
  // An evasion verdict without a pressing beat is stale — the reviewer reached back.
  if (kind === "evasion" && !pressed) return { ok: true };
  return {
    ok: false,
    kind,
    reason: typeof parsed.reason === "string" ? parsed.reason.slice(0, 300) : "",
    correction: typeof parsed.correction === "string" ? parsed.correction.slice(0, 400) : "",
  };
}

// ---------------------------------------------------------------------------
// The final cut: after a round, the director may trim and interleave the
// characters' lines — never rewrite them. Every segment must be a verbatim
// stretch of the line it came from; a line may be split once; at most one
// stage line may be inserted. Returns null when no edit is made.
// ---------------------------------------------------------------------------
const EDITOR_SYSTEM = `You are the editor of one round of a live scene. You may trim and interleave the characters' lines, and add at most one stage line. You may NEVER rewrite, reword, or add spoken words. Return JSON only.`;

function normalizeForMatch(text) {
  return String(text || "").replace(/\s+/g, " ").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").trim();
}

// Validate the editor's sequence against the original lines. Returns the
// cleaned sequence (segments carry verbatim text from the originals) or null.
export function validateCut(sequence, lines) {
  if (!Array.isArray(sequence) || !sequence.length) return null;
  const originals = lines.map((line) => ({ norm: normalizeForMatch(line.text), raw: line.text }));
  const cursors = lines.map(() => 0);
  const counts = lines.map(() => 0);
  const out = [];
  let stages = 0;
  let changed = false;
  for (const item of sequence) {
    if (!item || typeof item !== "object") return null;
    if (typeof item.stage === "string") {
      if (!item.stage.trim() || stages >= 1) continue;
      stages += 1;
      out.push({ stage: item.stage.trim().slice(0, 300) });
      changed = true;
      continue;
    }
    const turn = Number(item.turn);
    if (!Number.isInteger(turn) || turn < 0 || turn >= lines.length) return null;
    if (counts[turn] >= 2) return null;
    const want = normalizeForMatch(item.text);
    if (!want) return null;
    const at = originals[turn].norm.indexOf(want, cursors[turn]);
    if (at < 0) return null;
    // A split must fall on a sentence boundary: the earlier part ends a
    // sentence (or an action beat), the later part starts one.
    if (counts[turn] === 1) {
      const first = out.find((o) => o.turn === turn);
      if (first && !/[.!?…—]["”’']?\*?$/.test(first.text)) return null;
      if (!/^(\*|["“]?[A-Z])/.test(want)) return null;
    }
    // Map back onto the raw text by re-finding the segment loosely: we keep the
    // normalized segment (whitespace-collapsed) as the verbatim text — the
    // words are the character's own.
    cursors[turn] = at + want.length;
    counts[turn] += 1;
    out.push({ turn, text: want });
  }
  if (counts.some((n) => n === 0)) return null;
  // No foreknowledge: a line placed between the two halves of a split turn
  // may not answer a word that is only spoken in the later half.
  const words = (text) => new Set(String(text).toLowerCase().replace(/\*[^*]*\*/g, " ").match(/[a-z][a-z'’-]{5,}/g) || []);
  for (let t = 0; t < lines.length; t++) {
    const idx = out.map((o, i) => (o.turn === t ? i : -1)).filter((i) => i >= 0);
    if (idx.length !== 2) continue;
    const earlier = words(out[idx[0]].text);
    const later = words(out[idx[1]].text);
    for (let i = idx[0] + 1; i < idx[1]; i++) {
      if (out[i].turn === undefined) continue;
      for (const w of words(out[i].text)) if (later.has(w) && !earlier.has(w)) return null;
    }
  }
  // Anything cut or split or reordered?
  const sameOrder = out.filter((o) => o.turn !== undefined).every((o, i, arr) => i === 0 || o.turn >= arr[i - 1].turn);
  const sameText = lines.every((line, i) => {
    const segs = out.filter((o) => o.turn === i).map((o) => o.text).join(" ");
    return normalizeForMatch(segs) === originals[i].norm;
  });
  if (!changed && sameOrder && sameText) return null;
  return out;
}

export async function finalCut({ provider, lines, nameOf, visitorBeat, visitorName, shapes = {} }) {
  if (!Array.isArray(lines) || lines.length < 1) return null;
  const rendered = lines.map((line, i) => `[turn ${i}] ${nameOf(line.speaker)}${line.interrupted ? " (cut off)" : ""}${shapes[line.speaker] ? ` — shape asked: ${shapes[line.speaker]}` : ""}:\n${line.text}`).join("\n\n");
  let raw = "";
  try {
    raw = await chatCompletion({
      provider,
      tag: "final-cut",
      system: EDITOR_SYSTEM,
      messages: [
        {
          role: "user",
          content: `${visitorBeat ? `${visitorName}'s beat:\n${visitorBeat}\n\n` : ""}The round as spoken:\n\n${rendered}

You may make ONLY these moves, and only if they make the round read better:
1. CUT — drop a sentence, or the tail of a line, that restates something already said this round, pads, or ends on a rhetorical question. Keep at least the first sentence of every line. Keep *action beats* that matter.
2. INTERLEAVE — split ONE line into two parts at a SENTENCE boundary (the first part ends with . ! ? or a closing *beat*; the second begins a new sentence) and place another turn's line between the parts, ONLY when that other line answers the FIRST part specifically (an argument that was spoken as paragraph / paragraph but is really line / line / line). Never split inside a sentence. The parts stay in their original order. The line you place between the parts must make sense having heard ONLY the first part — if it answers or echoes something said only in the second part, do not interleave. When in doubt, do not interleave; cutting is the safer move.
3. STAGE — insert at most one stage line: third person, present tense, the room only (light, sound, weather, an object, where a body ended up) — never speech, never thoughts, never an event.
Never change a word inside a segment. Never add spoken words. A line already cut off (ending on a dash) stays cut off. If the round reads fine as it is, make no edit.

Return { "edit": true|false, "sequence": [ { "turn": 0, "text": "verbatim part of that turn" }, { "stage": "..." }, ... ], "why": "a few words (e.g. trimmed Victor's restatement; interleaved)" } — every turn must appear at least once, in segments that are exact substrings of the original; or { "edit": false }.`,
        },
      ],
      temperature: 0.2,
      maxTokens: 1400,
      responseFormat: { type: "json_object" },
    });
  } catch {
    return null;
  }
  const { parsed } = await parseWithRepair({ raw, provider });
  if (!parsed || parsed.edit !== true) return null;
  const sequence = validateCut(parsed.sequence, lines);
  if (!sequence) {
    if (process.env.DEBUG_CUT === "1") console.log("[final cut] rejected:", JSON.stringify(parsed).slice(0, 600));
    return null;
  }
  return { sequence, why: typeof parsed.why === "string" ? parsed.why.slice(0, 160) : "" };
}
