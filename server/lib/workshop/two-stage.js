// Arm B of the drafting A/B: compose the scene's SUBSTANCE in modern English
// first (where the base models are strongest), then re-compose it in the
// late manner. The hypothesis it tests is the W4 "veneer archaism" tell read
// backwards: if the pen already composes modern internally and skins it in
// period, making the stages explicit should buy substance (wit, business,
// texture) without losing the period surface. The caution it tests against:
// verse does not translate — it re-composes — so the renderer may simply be
// doing arm A's work with a lossy hand-off in front of it.
//
// Seats: PLAYWRIGHT (modern English, substance only) → RENDERER (the s4
// scrivener spec verbatim as its period authority, plus the hand-off rule).
// Neither is a persona; the twin reviews only the period text (reading
// modern English to a 1613 man is the measured harness-induced anachronism)
// or the scene's ARGUMENT told in his register.
import { SYSTEM as PERIOD_SYSTEM } from "./scrivener.js";

const PLAYWRIGHT_SYSTEM = `You are a dramatist writing ONE scene of a stage play in plain MODERN English. Your whole job is dramatic substance; someone else will handle style later, so spend nothing on period flavor — no archaism, no "thee/thou", just clear modern speech.

What the scene must have:
- Every speech driven by what the speaker WANTS and what blocks it; the thing not said aloud doing work under the lines.
- Wit that works: build-and-turn speeches, one word made to carry two senses, a low character whose logic is sound from a false premise.
- Stage business: objects handled, entrances that change the room, physical action a company could play.
- Texture: minor characters have their own errands; grave matter and comic matter are allowed to touch.

LAYOUT (exactly this, no markdown):
SPEAKER NAME.
The speech, as ordinary modern prose dialogue.

 [Stage direction in brackets: entrances, exits, actions, objects, sounds — one line, functional.]

ABSOLUTE RULES
- Never reproduce, adapt, or echo any line from any existing play or poem. Your work is checked mechanically against the canon.
- Only the characters the direction names.
- Emit ONLY the scene text. No preamble, no commentary, no title.`;

const RENDER_HANDOFF = `

=== THE HAND-OFF (this request only) ===
Below the direction you are given THE MATTER: the same scene already composed in modern English. It is substance, not style. Keep its persons, its order of events, its business, its wants and its unspoken things — and RE-COMPOSE ITS SPEECH ENTIRELY in the manner of 1613 described above. Verse scenes are re-composed as verse from the ground up, never patched word by word; no modern sentence survives; where the matter's wit turns on a word, find the period word that turns the same way. The dramatist's direction still governs: where matter and direction disagree, the direction wins.`;

/** Stage 1: the scene's substance, in modern English. */
export async function draftModern({ brief, scenario, notes = null, previousDraft = null, establishedCast = [], providers, provider, maxTokens = 16000 }) {
  const cast = (scenario.cast || []).map((c) => `${c.name}: ${c.part}`).join("\n");
  const revision = notes
    ? `\n\n=== NOTES ON YOUR LAST DRAFT ===\n${notes}\n\n=== YOUR LAST DRAFT ===\n${previousDraft}\n\nWrite the scene again, answering every note. Keep what was not objected to.`
    : "";
  const request = `=== THE PLAY ===
${scenario.title || "(untitled)"}

=== THE CAST ===
${cast || "(as the direction names)"}${establishedCast.length ? `\nSPEECH PREFIXES ALREADY IN USE — reuse these EXACTLY for anyone who has spoken before: ${establishedCast.join(", ")}` : ""}

=== THE DIRECTION FOR THIS SCENE (act ${brief.act}, scene ${brief.scene}) ===
Where: ${brief.where || "(as fits)"}
On stage: ${(brief.onStage || []).join(", ")}
What each is after: ${(brief.wants || []).map((w) => `${w.who} wants ${w.wants}`).join("; ") || "(as fits)"}
What is different by the end: ${brief.change || "(as fits)"}
Roughly how long: ${brief.lengthLines || 80} lines
What the audience must know that the people on stage do not: ${brief.audienceKnows || "(nothing particular)"}
What the part asks of the player: ${brief.partAsks || "(as fits)"}

In the dramatist's own words: ${brief.prose || ""}${revision}`;
  return providers.chatCompletion({ provider, system: PLAYWRIGHT_SYSTEM, messages: [{ role: "user", content: request }], maxTokens, stream: true, onDelta: () => {} });
}

/** Stage 2: re-compose the matter in the late manner (s4 spec + hand-off). */
export async function renderPeriod({ modernText, brief, scenario, establishedCast = [], providers, provider, maxTokens = 16000 }) {
  const cast = (scenario.cast || []).map((c) => `${c.name}: ${c.part}`).join("\n");
  const request = `=== THE PLAY ===
${scenario.title || "(untitled)"} — for the ${scenario.house || "Globe"}.

=== THE CAST ===
${cast || "(as the direction names)"}${establishedCast.length ? `\nSPEECH PREFIXES ALREADY IN USE — reuse these EXACTLY: ${establishedCast.join(", ")}` : ""}

=== THE DIRECTION FOR THIS SCENE (act ${brief.act}, scene ${brief.scene}) ===
Where: ${brief.where || "(as fits)"}
Verse or prose: ${brief.verseOrProse || "verse"} — ${brief.why || ""}
Roughly how long: ${brief.lengthLines || 80} lines
In the dramatist's own words: ${brief.prose || ""}

=== THE MATTER (modern English, to be re-composed entirely) ===
${modernText}`;
  return providers.chatCompletion({ provider, system: PERIOD_SYSTEM + RENDER_HANDOFF, messages: [{ role: "user", content: request }], maxTokens, stream: true, onDelta: () => {} });
}

/** The two-stage draft, end to end. Returns both texts so the bench can
 * inspect the hand-off; only the period text ever reaches gates or twin. */
export async function draftTwoStage(opts) {
  const modern = (await draftModern(opts)).trim();
  const period = (await renderPeriod({ ...opts, modernText: modern })).trim();
  return { modern, period };
}
