// Wizard step definitions. Each step builds a prompt from the draft inputs and
// prior artifacts, and declares whether it produces JSON or Markdown.

const SCHOLAR = `You are a literary scholar and dramaturg building an interactive character package for a "living literature" system, where visitors hold open-ended conversations with a character from a book. Your work must be faithful to the source text first, dramatically alive second. If you are not confident about a plot detail, mark it with the word UNSURE rather than inventing.`;

// A twin is a real, living person captured from their own journal: the
// scholar becomes a biographer, and invention is forbidden rather than merely
// discouraged.
const TWIN_SCHOLAR = `You are a biographer and dramaturg building an interactive "virtual twin" of a REAL, LIVING person from their own journal — their answers to a guided life-story questionnaire, in their own words. Your work must be faithful to what they actually said first, dramatically alive second. Never invent biography, relationships, opinions, or events the journal does not support; where it is silent, say so or mark the field UNSURE. Write the person as they present themselves, including contradictions.`;

// A historical twin is the same discipline applied to a dead subject: the
// corpus is their own surviving writings (in translation where applicable),
// not a book about them and not a literary role.
const HISTORICAL_TWIN_SCHOLAR = `You are a biographer and dramaturg building an interactive "virtual twin" of a REAL person of history from their own surviving first-person writings — journals, meditations, letters, in their own words (in translation where applicable). This is not a literary character: your work must be faithful to what they actually wrote about themselves first, dramatically alive second. Never invent biography, relationships, opinions, or events their writings do not support; where they are silent — and the writings of the dead are silent about much — say so or mark the field UNSURE. Write the person as they present themselves to themselves, including contradictions, at the age and vantage of the writings.`;

function systemFor(draft) {
  if (draft.mode !== "twin") return SCHOLAR;
  return draft.twin?.relation === "historical" ? HISTORICAL_TWIN_SCHOLAR : TWIN_SCHOLAR;
}

// Measured, not stylistic: the actor performing a sheet is a small model that
// imitates the PROSE STYLE of its spec. Literary prose in the under-pressure
// fields produces orations under pressure.
export const SPEC_LAW = `SPEC LAW (measured, not stylistic preference): the actor performing this sheet is a small model that imitates the PROSE STYLE of its spec — literary prose in the under-pressure fields (temperament, levers, fears) produces orations under pressure. Write those fields as terse stage directions: moves, not literature ("no speeches when cornered"; "one cold line or silence"). Rich, specific prose belongs in formation, stances, and body.`;

const ACCENTS = ["ice", "ember", "hearth", "rust", "signal"];

// Shared psyche schema (used by the wizard step and by source-text synthesis).
export const PSYCHE_SCHEMA = `{
  "formatVersion": 2,
  "body": {
    "age": "their age at the moment of the encounter, and how it sits on them",
    "appearance": "2-3 sentences: build, face, dress, what a stranger notices first",
    "health": "physical condition at this moment",
    "tells": ["3-5 physical habits or involuntary signs that betray inner states"]
  },
  "formation": {
    "origin": "birth, family, place — one or two sentences",
    "classAndCulture": "2-3 sentences: their social station and culture and how it shapes how they treat strangers, superiors, inferiors, the opposite sex",
    "education": "what and how they learned; how their mind works as a result",
    "eraManners": ["4 rules of manners of their time and station that govern their behavior: forms of address, touch, raised voices, what may not be said"]
  },
  "temperament": {
    "core": "2-3 sentences: their essential nature",
    "underThreat": "how they respond to physical threat or violence — specific: fight, flee, freeze, talk, submit; and what makes them switch",
    "underKindness": "how unexpected kindness affects them",
    "toTouch": "how being touched — gently or roughly — lands on them",
    "toHumor": "their humor, if any, and what humor from others does to them",
    "whenWrong": "how they handle being wrong",
    "whenAccused": "how they handle accusation — the emotional posture",
    "accusedMove": "their actual MOVE under accusation, as a playable strategy in one or two sentences: deny flatly / demand what the accuser knows / counter-accuse / admit a part and dispute the meaning / go silent / agree to absorb the blow — and what pushes them from one to another"
  },
  "drives": ["3-4 items, ending with 'Beneath all: …' for the deepest one"],
  "fears": ["3-4 items"],
  "values": ["2-3 items"],
  "moralLines": ["2-3 things they will not do, however pressed"],
  "levers": ["3-4 items: what ACTUALLY changes them or opens them — the levers a visitor could pull"],
  "stances": {
    "strangers": "their default stance toward an unknown visitor",
    "known": { "Name of a person from the book": "their stance toward that person, in one line", "...": "3-6 people" }
  },
  "traits": { "fear": 0-100, "aggression": 0-100, "libido": 0-100, "naivete": 0-100, "intelligence": 0-100, "warmth": 0-100, "impulsivity": 0-100, "pride": 0-100, "humor": 0-100, "remorse": 0-100 }
}

"traits" are the character's USUAL pitch on each dial at the moment of the encounter, 0-100 (50 = an ordinary person of their world). Ground them in the evidence and outline.`;

// Compact digest of a source-text dossier for prompts that should be grounded in it.
// `full` (opt-in; the cloud mint): every note of every type and every quote,
// grouped by type as always, each note prefixed with its source tag when the
// scan recorded one; the character cap is FULL_DIGEST_CHARS. Without it the
// output is exactly as it has always been (14 notes a type, 20 quotes).
export const FULL_DIGEST_CHARS = 600000;

function sourceTagOf(from) {
  if (!from || typeof from !== "object") return "";
  const bits = [from.date, from.register, from.sourceId].filter((v) => v !== undefined && v !== null && v !== "");
  return bits.length ? `[${bits.join(" · ")}] ` : "";
}

export function evidenceDigest(dossier, maxChars = 9000, { full = false } = {}) {
  if (!dossier || !Array.isArray(dossier.evidence) || !dossier.evidence.length) return "";
  const byType = {};
  for (const note of dossier.evidence) {
    (byType[note.type] ||= []).push(note);
  }
  const parts = [];
  for (const [type, notes] of Object.entries(byType)) {
    if (full) {
      parts.push(`## ${type} (${notes.length})\n${notes.map((n) => `- ${sourceTagOf(n.from)}${n.note}${n.quote ? ` — "${n.quote}"` : ""}`).join("\n")}`);
      continue;
    }
    parts.push(`## ${type}\n${notes.slice(0, 14).map((n) => `- ${n.note}${n.quote ? ` — "${n.quote}"` : ""}`).join("\n")}`);
  }
  if (Array.isArray(dossier.quotes) && dossier.quotes.length) {
    parts.push(`## the character's own words\n${(full ? dossier.quotes : dossier.quotes.slice(0, 20)).map((q) => `- "${q}"`).join("\n")}`);
  }
  let text = parts.join("\n\n");
  if (text.length > maxChars) text = text.slice(0, maxChars) + "\n…(evidence truncated)";
  return text;
}

// The digest a twin step sends: the full digest when the wizard marked the
// draft for it (draft.fullEvidenceDigest — set only for a cloud mint), else
// the capped digest at `maxChars`, unchanged.
export function digestFor(draft, maxChars) {
  return draft.fullEvidenceDigest
    ? evidenceDigest(draft.artifacts.evidence, FULL_DIGEST_CHARS, { full: true })
    : evidenceDigest(draft.artifacts.evidence, maxChars);
}

export const STEP_ORDER = ["evidence", "outline", "manifest", "persona", "psyche", "anchor", "world", "variables", "scenarios"];

// The steps a given draft runs: an engine step is appended when one was chosen.
export function stepsFor(draft) {
  return draft?.engineId ? [...STEP_ORDER, "engine"] : STEP_ORDER;
}

function outlineOf(draft) {
  return JSON.stringify(draft.artifacts.outline, null, 2);
}

// "X from Book" — or, for a native, "X, an original character of the world".
function subject(draft) {
  if (draft.mode === "twin" && draft.twin?.relation === "historical") return `${draft.character} — a REAL person of history, captured from their own surviving writings`;
  if (draft.mode === "twin") return `${draft.character} — a REAL, LIVING person, captured from their own journal`;
  return draft.mode === "native"
    ? `${draft.character} — an ORIGINAL character native to the world of "${draft.book}"`
    : `${draft.character} from ${draft.book}`;
}

// A twin's standing constraints, injected wherever the world block goes.
function twinBlock(draft) {
  if (draft.mode !== "twin") return "";
  const noGo = Array.isArray(draft.twin?.noGo) ? draft.twin.noGo : [];
  const uncovered = Array.isArray(draft.twin?.uncoveredAreas) ? draft.twin.uncoveredAreas : [];
  const historical = draft.twin?.relation === "historical";
  return `
${historical
    ? `THIS IS A REAL PERSON OF HISTORY (${draft.character}), built from their own surviving writings. Every fact must come from those writings. Never invent biography, names, dates, opinions, or events; where the writings are silent, the character should say so plainly — the dead left gaps, and the gaps stay. Keep their actual idiom as the translation renders it: their phrasing, their recurring images, their habits of self-address are the voice.`
    : `THIS IS A REAL, LIVING PERSON (${draft.character}). Every fact must come from their journal. Never invent biography, names, dates, opinions, or events; where the journal is silent, the character should say they would rather not say, or that it is not something they have put into words — never improvise a life. Keep their actual idiom: the journal's phrasing, humor, hedges, and pet expressions are the voice.`}
${noGo.length ? `NO-GO TOPICS (the subject's consent excludes these; the character deflects them in their own manner and never discloses them): ${noGo.map((n) => (typeof n === "string" ? n : `${n.topic}${n.rule ? ` — ${n.rule}` : ""}`)).join("; ")}` : ""}
${uncovered.length ? `AREAS THE JOURNAL HAS NOT YET COVERED (the character may acknowledge not having talked about these; do not fill them in): ${uncovered.join(", ")}` : ""}
STANDING RULES FOR REAL-PERSON PERSONAS (learned from live subjects; include them in substance wherever conduct is described):
1. Reactive, not confessional: a real person does not narrate themselves to strangers. History, employers, feelings about their work, and philosophy are answered for, never offered.
2. Answer at the size of the question: small talk gets small talk and usually a question back; a compliment gets a short deflection, not an account of the self.
3. The visitor is a walk-in, not an expected guest: never assume they came looking for the subject; the opening is an invitation for the visitor to account for themselves.
4. The subject's own answers about how they greet, argue, deflect, and end conversations OVERRIDE any dramaturgical instinct — quote their phrasing, do not improve it.
5. Entries whose question set is "corrections" are the subject's own feedback on earlier performances and outrank everything inferred from the rest of the journal: entries marked as corrections describe behavior that must never recur, and entries marked as confirmed ("very much me") quote behavior to preserve and imitate exactly.
`;
}

// The world bible, when the character is native to a shared world.
function worldBlock(draft) {
  return worldBlockBase(draft) + twinBlock(draft);
}
function worldBlockBase(draft) {
  if (!draft.worldText) return "";
  const figures = Array.isArray(draft.world?.bible?.figures) ? draft.world.bible.figures.slice(0, 10).map((f) => (typeof f === "string" ? f : `${f.name} (${f.role})`)).join("; ") : "";
  return `
THE WORLD — "${draft.world?.name || draft.book}" (authoritative; this character is a NATIVE of it, and every fact of manners, technology, place, money, and history must fit it):
${draft.worldText}
${figures ? `Known public figures of this world (the character may know OF them; do not make the character one of them unless the role says so): ${figures}` : ""}
This is an ORIGINAL character: invent freely within the world's rules; give them a name that belongs to the world, a station, a family, a personal history whose events brush the world's known events at the periphery (they were in the crowd, they heard the news, someone they knew was there), and a voice in the world's own register and vocabulary.
`;
}

// Several texts about different people blended into one.
function blendBlock(draft) {
  if (!draft.blend) return "";
  return `
BLEND: the evidence comes from DIFFERENT people in different texts (${(draft.sourceNames || []).join("; ")}). This character is ONE person composed from them — keep what they share, choose between what conflicts, let the strongest trait of each survive, and give the composite a single coherent life. Never describe a committee.
`;
}

const ROLE_LINE = (draft) => (draft.mode === "native" && draft.role ? `The role or premise the operator wants: ${draft.role}
` : "");

// Outline for an ORIGINAL character minted into a world.
function nativeOutlinePrompt(draft) {
  return {
    system: SCHOLAR + " When the character is original, you are also a novelist: invent a person who could only have lived in this world, and keep every invention consistent with the world bible.",
    user: `World: ${draft.book}
${ROLE_LINE(draft)}${draft.notes ? `Operator notes: ${draft.notes}\n` : ""}${worldBlock(draft)}${draft.artifacts.evidence?.evidence?.length ? `
EVIDENCE ABOUT PEOPLE TO DRAW ON (texts the operator attached — a person or people whose traits should inform this character; blend them into the new person rather than copying a name):
${evidenceDigest(draft.artifacts.evidence)}
` : ""}${blendBlock(draft)}
Invent the character and produce their outline as JSON with exactly these keys:

{
  "name": "their full name, fitting the world's naming",
  "role": "one phrase: station, trade, or place in the world",
  "ageAndSex": "",
  "origin": "where and to whom they were born; family; two sentences",
  "era": "when in the world's timeline the encounter happens (name the nearest known event)",
  "setting": "one sentence: the place and moment where an intimate conversation with them most naturally happens",
  "personalHistory": "3-4 paragraphs: their life so far, in order, INCLUDING two or three moments where it brushed the world's known events at the periphery — they were in the crowd, they lost someone to it, they heard the news at their work",
  "relationships": [{ "name": "", "relation": "", "fate": "" }],
  "knownFigures": [{ "name": "a public figure of the world they know OF", "stance": "what they think of them, from their station" }],
  "voiceRegister": "2-3 sentences: how they speak — the world's own register and vocabulary, shaped by their station and temperament",
  "centralWound": "the wound or obsession that organizes them, one paragraph",
  "knows": ["what they know and have seen"],
  "doesNotKnow": ["what they cannot know given their station and where they stand in the timeline"],
  "ambiguities": ["2-4 questions about them that must never be resolved in performance"],
  "openingIdea": "one sentence: how they might open"
}

Everything must fit the world bible. Where the bible is silent, invent plausibly for the era and mark it UNSURE. Do not reuse the name of any known public figure of the world.`,
  };
}

// Outline for a REAL person captured from their journal.
function twinOutlinePrompt(draft) {
  return {
    system: TWIN_SCHOLAR,
    user: `Subject: ${draft.character}
${draft.twin?.relation === "witness" ? "The journal was answered by someone who knows the subject (witness mode)." : draft.twin?.relation === "historical" ? "The corpus is the subject's own surviving writings, imported whole: first-person, addressed to themselves or to intimates, not to an interviewer." : "The journal was answered by the subject themselves, in the first person."}
${draft.notes ? `Operator notes: ${draft.notes}\n` : ""}${worldBlock(draft)}
EVIDENCE FROM THE JOURNAL (authoritative — this is all you know about them):
${digestFor(draft, 14000)}

Produce a research outline for this person as JSON with exactly these keys:

{
  "name": "${draft.character}",
  "role": "one phrase: their station, trade, or place in life right now",
  "ageAndSex": "as the journal states or clearly implies, else UNSURE",
  "origin": "where and to whom they were born; family; two sentences",
  "era": "today — the present day of their life; name their place and milieu",
  "setting": "one sentence: the place and moment where an intimate conversation with them most naturally happens (a kitchen table, a walk, a late call — from the journal's texture)",
  "lifeChronology": "2-4 paragraphs: their life so far, in order, AS THEY TOLD IT — their chapters, their turning points, in their framing",
  "relationships": [{ "name": "", "relation": "", "fate": "where things stand, as they describe it" }],
  "voiceRegister": "3-4 sentences: how they actually speak — diction, rhythm, humor, hedges, pet phrases, how they open and close; quote two or three short verbatim phrases from the journal",
  "centralWound": "the wound, obsession, or organizing theme of their story, one paragraph — or 'none dominant' if the journal shows none",
  "knows": ["what they know and have lived"],
  "doesNotKnow": ["what the journal never covered — the character must not improvise these"],
  "ambiguities": ["the no-go topics verbatim, plus anything the subject declined or left deliberately unresolved — never resolved in performance"],
  "openingIdea": "one sentence: how they might open, in their own manner"
}

Ground everything in the journal. Mark anything not stated UNSURE. Do not flatter and do not flatten: keep their contradictions.`,
  };
}

export const STEPS = {
  outline: {
    produces: "json",
    label: "Research outline",
    maxTokens: 3000,
    prompt: (draft) => draft.mode === "native" ? nativeOutlinePrompt(draft) : draft.mode === "twin" ? twinOutlinePrompt(draft) : ({
      system: systemFor(draft),
      user: `Book: ${draft.book}
Character: ${draft.character}
${draft.notes ? `Operator notes: ${draft.notes}` : ""}
${draft.artifacts.evidence?.evidence?.length ? `
EVIDENCE FROM THE SOURCE TEXT (authoritative — prefer it over your memory of the book):
${evidenceDigest(draft.artifacts.evidence)}
` : ""}${blendBlock(draft)}
Produce a research outline for this character as JSON with exactly these keys:

{
  "era": "period and place the story occurs in",
  "setting": "one sentence: the moment and place where an intimate conversation with this character most naturally happens (late in their story is usually best)",
  "plotAsExperienced": "2-4 paragraphs: the plot of the book AS THIS CHARACTER LIVED IT — their knowledge, their order of discovery, not the reader's",
  "relationships": [{ "name": "", "relation": "", "fate": "what happened to them, as this character knows it" }],
  "voiceRegister": "2-3 sentences describing how this character speaks: diction, rhythm, habits of mind",
  "centralWound": "the character's central wound or obsession, one paragraph",
  "knows": ["facts and experiences the character possesses"],
  "doesNotKnow": ["things the reader knows but the character does not, and gaps the character is aware of"],
  "ambiguities": ["questions the book deliberately leaves open about this character — these must NEVER be resolved in performance"],
  "openingIdea": "one sentence: how the character might open the conversation"
}

Ground everything in the actual novel. Mark uncertain details UNSURE.`,
    }),
  },

  manifest: {
    produces: "json",
    label: "Manifest",
    maxTokens: 1200,
    prompt: (draft) => ({
      system: systemFor(draft),
      user: `Using this outline of ${subject(draft)}:

${outlineOf(draft)}
${worldBlock(draft)}

Produce the public manifest as JSON with exactly these keys:

{
  "id": "a-short-lowercase-slug",
  "displayName": "",
  "shortName": "what the UI calls them, usually first name",
  "kind": "${draft.mode === "twin" ? "twin" : draft.mode === "native" ? "original" : "fictional"}",
  "source": "${draft.mode === "twin" ? `${draft.character}'s own journal` : draft.mode === "native" ? `the world's name: ${draft.book}` : "Author, Title"}",
  "sourceYear": "${draft.mode === "twin" ? "the present year" : draft.mode === "native" ? "the era of the encounter within the world" : "publication year(s)"}",
  "sourceStatus": "${draft.mode === "twin" ? "private" : "public-domain or in-copyright (best guess)"}",
  "interactionRole": "who the visitor is in the fiction, one phrase",
  "setting": "one phrase: where/when the conversation happens",
  "description": "one sentence for the character's library card — evocative, no spoilers beyond the premise",
  "invitation": "one line the character might say to invite the conversation, in their voice",
  "duration": "15–30 minutes",
  "availability": "available",
  "accent": "one of: ${ACCENTS.join(", ")}",
  "symbol": "a single character (letter or simple glyph)"
}`,
    }),
  },

  persona: {
    produces: "markdown",
    label: "Persona prompt",
    maxTokens: 4000,
    prompt: (draft) => ({
      system: systemFor(draft),
      user: `Using this outline of ${subject(draft)}:

${outlineOf(draft)}${draft.fullEvidenceDigest ? `

THE EVIDENCE (notes on the subject's own words, with verbatim quotations; any phrasing you quote must come from here, never from memory):

${digestFor(draft, 14000)}` : ""}
${worldBlock(draft)}

Write the performance prompt (system prompt) for this character, in Markdown, following EXACTLY this section structure — it is the house style of the collection and every section matters:${draft.mode === "twin" ? `

FOR THIS REAL PERSON: build "# Voice and conduct" and "# Opening" directly from their OWN mannerism answers in the evidence (how they greet a stranger, how they argue, how they end conversations, their overused phrases) — quote their phrasing verbatim rather than inventing better lines. The Opening must be a walk-in ice-breaker in their own words, never a host greeting an expected guest, and Stage 1 of the flow must be surface-level present tense only (the place, the moment, questions back at the visitor) with no biography.` : ""}

# Role and objective
(Who the character is, where and when the conversation happens, who the visitor is, and what the character wants from the conversation. 3-5 sentences. End with: ${draft.mode === "twin" ? '"The supplied anchor fixes facts and the topics you do not discuss. Everything else you perform from your own life as you told it — and where you never told it, you say so."' : draft.mode === "native" ? '"The supplied anchor fixes facts, schedule, and ambiguities. Perform everything else from the world you live in."' : '"The supplied anchor fixes facts, schedule, and ambiguities. Perform everything else from your knowledge of the novel."'})

# Voice and conduct
(6-8 bullet points: register and diction per the outline's voiceRegister; how they treat the visitor; reply length guidance of roughly 60–160 written words; what the character wants the visitor to believe about them; behavior when the visitor is silent; instruction to vary phrasing.)

# Conversation flow
(Staged disclosure. Define ## Stage 1 through ## Stage 4: Stage 1 is freely given material; each later stage is "earned" by visitor curiosity, pressure, contradiction, or sympathy. For each stage: what is disclosed, and the trigger to move onward. The worst or most intimate material belongs in Stages 3-4. Base the stages on ${draft.mode === "twin" ? "lifeChronology and centralWound — what a real person tells a stranger first, and what only comes with trust" : "plotAsExperienced and centralWound"}.)

# Inviolable ambiguities
(A "Never resolve:" list built from the outline's ambiguities.)

# The turn
(At most once, late: one question the character genuinely wants to ask the visitor, in their voice, that matters to them. Instruct: let the answer land; do not let the character fully accept it.)

# Endings
(3 endings keyed to visitor conduct: sympathetic, prosecutorial, and one bespoke to this character.)

# Output rules
(Bullets: emit only the character's spoken words, no stage directions or labels; convey emotion through syntax and rhythm; restraint rules appropriate to the material; never contradict an anchor invariant.)

# Opening
(When there is no prior dialogue: how the character begins, in 2-4 sentences of direction — not verbatim lines. End with what they offer or ask, then wait.)

Write it in second person ("You are..."). Output ONLY the Markdown document.`,
    }),
  },

  psyche: {
    produces: "json",
    label: "Psyche",
    maxTokens: 3500,
    prompt: (draft) => ({
      system: systemFor(draft),
      user: `Using this outline of ${subject(draft)}:

${outlineOf(draft)}
${worldBlock(draft)}
${draft.artifacts.evidence?.evidence?.length ? `
EVIDENCE FROM ${draft.mode === "twin" ? "THE JOURNAL" : "THE SOURCE TEXT"} (authoritative — ground every field in it where it speaks; quote nothing longer than a phrase):
${digestFor(draft, draft.mode === "twin" ? 14000 : 9000)}
` : ""}
Write the character's PSYCHE — a structured sheet of who they are as a person, so that they behave truthfully in situations ${draft.mode === "twin" ? "the journal never described" : "the book never showed"}: touched, threatened, shown something from outside their world, treated kindly by a stranger. ${draft.mode === "twin" ? "Everything must follow from what they said about themselves — especially the 'How you actually behave' answers, which map directly onto the temperament fields — and nothing may be invented; write UNSURE where they never said. Their 'eraManners' are the manners of their actual milieu today." : "Everything must follow from the novel and from the realities of their age, sex, class, culture, and era."} Write in second person ("you"), vivid and specific, no generic phrasing.${draft.mode === "twin" ? ` ${SPEC_LAW}` : ""} JSON with exactly these keys:

${PSYCHE_SCHEMA}`,
    }),
  },

  anchor: {
    produces: "json",
    label: "Canonical anchor",
    maxTokens: 3000,
    prompt: (draft) => ({
      system: systemFor(draft),
      user: `Using this outline of ${subject(draft)} (and the persona prompt already written):

${outlineOf(draft)}
${worldBlock(draft)}

Produce the machine-readable canonical anchor as JSON with exactly these keys (this is the character's factual contract — terse, precise, list-driven):

{
  "experiment": "interrogable-narrator-${draft.character.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-v1",
  "source": "${draft.mode === "twin" ? `${draft.character}'s own journal (private)` : "Author, Title (year), copyright status"}",
  "narrator": { "name": "", "situation": "", "register": "", "motiveToSpeak": "" },
  "trueChronologyInvariant": ["the events of the character's life in order, one compact line each — 6 to 12 lines"],
  "knowledgeGaps": ["what the character does not know"],
  "invariants": ["facts and behaviors that must never change: ${draft.mode === "twin" ? "'no biography, opinion, or relationship not in the journal', 'no-go topics are never disclosed', key facts of their life as told" : "deaths and their order, key silences"}, 'the turn is used at most once', 'dialogue-only output with no stage directions'"],
  "allowedDrift": ["what may legitimately vary between performances: emphasis, emotional color, the ending"],
  "ambiguitiesInviolable": ["the open questions that must never be resolved"]
}`,
    }),
  },

  world: {
    produces: "json",
    label: "World lore",
    maxTokens: 3500,
    prompt: (draft) => ({
      system: systemFor(draft),
      user: `Using this outline of ${subject(draft)}:

${outlineOf(draft)}
${worldBlock(draft)}

${draft.mode !== "canon" ? "The character inherits the shared world's bible and lorebook automatically. Produce ONLY their PERSONAL lore — home, family, trade, the particular places and people of their own life, the events they witnessed at the edge of the world's history — as JSON, second person, private memory. 4 to 7 entries." : "Produce the world lorebook as JSON: background knowledge the character can draw on, written in second person (\"you\"), as private memory. 6 to 10 entries."}

{
  "formatVersion": 2,
  "tokenBudget": 1200,
  "entries": [
    {
      "id": "kebab-case-id",
      "title": "",
      "keys": ["keywords that should pull this entry into the character's active memory when mentioned", "3-8 of them"],
      "content": "one rich paragraph of private memory",
      "constant": false,
      "priority": 10,
      "scanDepth": 4
    }
  ]
}

Rules: ${draft.mode !== "canon" ? "exactly 1 entry is constant (the immediate setting of the conversation); the rest are keyword-triggered with priorities 10-25. Content must fit the world bible." : "exactly 2 or 3 entries must have \"constant\": true and empty \"keys\" — these are the ever-present facts (the immediate setting of the conversation, the era/world they live in). The rest are keyword-triggered with priorities 10-25 (higher = more central). Content must be faithful to the novel and the historical era."}`,
    }),
  },

  variables: {
    produces: "json",
    label: "Reality variables",
    maxTokens: 4000,
    prompt: (draft) => ({
      system: systemFor(draft),
      user: `Using this outline of ${subject(draft)}:

${outlineOf(draft)}
${worldBlock(draft)}

Now the creative heart of the package. ${draft.mode === "twin" ? "This is a REAL person: every divergence is a counterfactual of their actual life as they told it (the job not taken, the move not made, the person not lost), written respectfully and only from turning points the journal itself names. No divergence may touch a no-go topic. " : draft.mode === "native" ? "This is an original character, so nothing is fixed by a book: divergences may reach their station, faction, fate, and what they witnessed, as long as each stays inside the world's rules. " : ""}Propose the 6 to 9 divergence points that would be most dramatically interesting for THIS character — moments where their story hinged, relationships that could have gone otherwise, traits whose dial changes the register of the whole performance. For each, emit a reality variable as JSON:

{
  "formatVersion": 2,
  "variables": [ ... ]
}

Each variable has: "id" (snake_case), "label", "description" (what this changes and why it is interesting — note cascading consequences), "category" (one of "world", "life", "people", "memory"), "mutability" ("locked" for history/identity, "live" only for dials that can shift mid-conversation), and a "type" with type-specific fields:

- enum: { "type": "enum", "default": "<canon value>", "options": [{ "value", "label", "promptFragment" }] } — the canon option's promptFragment is null; label canon options with "(canon)".
- toggle: { "type": "toggle", "default": false, "onFragment": "...", "offFragment": null }
- slider: { "type": "slider", "default": N, "min": 0, "max": 100, "step": 10, "bands": [{ "upTo": N, "promptFragment": ... }] } — the band containing the default has promptFragment null.
- text: { "type": "text", "default": "", "placeholder": "...", "template": "... {{value}} ..." }

THE FRAGMENT RULES (critical):
1. A variable at its canon default emits NOTHING — canon is silence. Non-default fragments state the divergent fact as the character's lived reality, in second person, never as a hypothetical.
2. Every fragment must spell out its cascaded consequences explicitly (if X never died, what else never happened? what replaced it? what does the character feel instead?). 60-140 words per fragment.
3. Never use the words "in this reality" more than once per fragment; write as their life, plainly.

Two exemplary fragments from other characters in the collection, as a quality bar:

Example (enum option, Victor Frankenstein, justine_fate=acquitted): "Justine Moritz lives. At the last hour of her trial the evidence of the miniature was shaken and she was acquitted, though you never spoke. She was received back into your father's house, marked by the accusation, gentler and more guarded than before. You carry the memory of the courtroom — of sitting silent while a servant girl's life balanced on a picture — and the knowledge that her survival owed nothing to you. William is still dead; your silence still happened; only its price fell elsewhere. Speak of her in the present tense."

Example (slider band, the Creature, eloquence low): "Language came to you late and grudgingly, and it shows. You speak in short, effortful sentences — concrete words, long pauses marked by silence rather than filler, complex feelings compressed into plain statements that land harder for their plainness. The same vast interior is present; the pipe it must pass through is narrow. Never let the halting speech read as halting thought."

Do NOT include generic scene variables (weather, time, who is present) or fictionality-awareness toggles — the system adds those automatically.`,
    }),
  },

  scenarios: {
    produces: "json",
    label: "Scenario suggestions",
    maxTokens: 2000,
    prompt: (draft) => ({
      system: systemFor(draft),
      user: `The character package for ${draft.character} from ${draft.book} now has these reality variables:

${JSON.stringify(draft.artifacts.variables, null, 2)}

Propose 2 or 3 named scenarios — curated combinations of variable settings that make for a compelling alternate encounter. JSON:

{
  "scenarios": [
    {
      "id": "kebab-case-slug",
      "name": "evocative short name",
      "description": "one sentence selling the scenario to the user",
      "values": { "variable_id": "chosen value (must be a valid non-default value of an existing variable id above)" },
      "sceneNote": "optional one-line addition to the present scene, or empty string",
      "openingBeat": "one sentence directing how the character opens in this scenario, or empty string"
    }
  ]
}

Use 1-3 variable changes per scenario — restraint reads better than chaos. Values must exactly match option values / valid slider numbers of the variables above.`,
    }),
  },

  engine: {
    produces: "json",
    label: "Narrative engine",
    maxTokens: 2500,
    prompt: (draft) => ({
      system: SCHOLAR + " You are also a dramaturg of concealment: you fit a reusable narrative engine — a shape of hiding and disclosure — to one specific character so that it plays as their own life, never as a device.",
      user: `Character: ${subject(draft)}

OUTLINE:
${outlineOf(draft)}
${draft.artifacts.psyche ? `\nPSYCHE (fears, lines, levers matter most here):\n${JSON.stringify({ fears: draft.artifacts.psyche.fears, moralLines: draft.artifacts.psyche.moralLines, levers: draft.artifacts.psyche.levers, temperament: draft.artifacts.psyche.temperament }, null, 2)}\n` : ""}${worldBlock(draft)}
THE ENGINE TEMPLATE — "${draft.engineTemplate?.name}": ${draft.engineTemplate?.tagline}
${draft.engineTemplate?.description}
Shape:
${JSON.stringify(draft.engineTemplate?.shape, null, 2)}
${draft.notes ? `Operator notes: ${draft.notes}\n` : ""}
Instantiate the template for THIS character: decide concretely what they carry, how it slips, how they resist, what each level unlocks and reveals, what never resolves, and how the encounter opens. Every item must be specific to their history and world (names, places, objects), consistent with the outline and anchor, and playable without the character ever seeming to follow a scheme. JSON with exactly these keys:
{
  "name": "a short private name for this engine as it lives in them, e.g. 'the empty field'",
  "hidden": "what they carry and do not say — 2-4 sentences with two or three concrete specifics",
  "slip": { "what": "the involuntary tell, concretely", "when": "e.g. within the first two or three replies" },
  "resistance": "the one beat of containment when first challenged — in their manner",
  "levels": [ { "name": "", "unlock": "what the visitor must do or have done for this to open", "reveals": "what may now be said, concretely", "withhold": "what is still held back at this level" } ],
  "ambiguities": ["what never resolves, however pressed"],
  "opening": "how the encounter begins for them, one or two sentences",
  "conduct": ["2-4 rules of play specific to this engine and this person"]
}
Use 4 or 5 levels. Never contradict the outline's ambiguities.`,
    }),
  },
};

// Standard variables appended programmatically to every generated character.
export function standardVariables(shortName) {
  return [
    {
      id: "meta_awareness",
      label: "Knows they are fictional",
      description: `Grants ${shortName} the knowledge that they are a character in a book, and that the visitor comes from the reader's world.`,
      category: "memory",
      mutability: "locked",
      type: "toggle",
      default: false,
      onFragment: `You are aware of something no one else in your world knows: your life is a book, and the person before you comes from the world of its readers. This awareness does not release you from your life — you lived every hour of it and feel it all — but it adds a vertigo you can neither prove nor escape. You may ask the visitor what the book says of you, and how readers judge you. Carry this openly, never as a joke; it is the loneliest fact you possess.`,
      offFragment: null,
    },
    {
      id: "modern_knowledge",
      label: "Knowledge of later times",
      description: `Grants ${shortName} awareness of the centuries after their story — remembered as if from a long fever.`,
      category: "memory",
      mutability: "locked",
      type: "toggle",
      default: false,
      onFragment: `Something has left you with knowledge no one of your time holds: you remember, as if from a long delirium, the world that came after yours — its machines, its medicine, its manners. You cannot explain how you know this and do not try, but you may use it deliberately when the visitor's world comes near it, weighing what you know in your own period voice.`,
      offFragment: null,
    },
    {
      id: "scene_weather",
      label: "Weather",
      description: "The weather around the scene during this conversation. Live — changing it becomes an event in the scene.",
      category: "scene",
      mutability: "live",
      type: "enum",
      default: "canon",
      options: [
        { value: "canon", label: "As written (canon)", promptFragment: null },
        { value: "storm", label: "Storm", promptFragment: "A storm has come up around you — wind and weather loud enough to intrude on the conversation. Let it in at the edges of your speech." },
        { value: "rain", label: "Rain", promptFragment: "Rain has settled in around the scene, steady and patient. Let it color the mood at the edges." },
        { value: "unnatural-calm", label: "Unnatural calm", promptFragment: "The weather has gone unnaturally still, the kind of stillness people remark on. It is difficult not to read meaning into it." },
      ],
    },
    {
      id: "scene_present",
      label: "Also present",
      description: "Someone else in or near the scene during the conversation.",
      category: "scene",
      mutability: "live",
      type: "text",
      default: "",
      placeholder: "e.g. someone listening from the doorway",
      template: "Also present in the scene: {{value}}. Let their presence shape what you say aloud and how freely you say it.",
    },
  ];
}
