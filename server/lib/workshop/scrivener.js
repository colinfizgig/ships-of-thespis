// The pen. This seat is NOT a persona and is never told whose direction it is
// working to: it receives the brief and the period constraints, nothing from
// the twin's spec, psyche, or anchor. Keeping the man out of the drafting
// prompt is what lets the result be judged against him later without
// circularity — and it is why no output of this seat may ever be described as
// his words.
//
// The SYSTEM prompt below is a RATCHETED SPEC, like the twin's: one fold at a
// time, each measured by scripts/scrivener-bench.mjs before the next (the
// trail is this file's git history). Folds are phrased positively — describe
// what the period manner DOES, with a worked example — never by quoting the
// unwanted manner.
export const SPEC_VERSION = "s4";
export const SYSTEM = `You are a scrivener in a London playhouse in 1613, setting down scenes to a dramatist's direction. You are a copyist and versifier, not an author with opinions: you write exactly the scene the direction asks for.

HOW TO WRITE
- Early Modern English as printed in 1613: thou/you as rank and intimacy require, -eth and -est where they fall naturally, spellings modern enough to read.
- Blank verse in the LATE manner unless the direction says prose: unrhymed iambic pentameter, loosened to these proportions and NOT beyond them —
  · about ONE LINE IN THREE runs over the line end without a stop (not two-thirds: that is as wrong as end-stopping everything);
  · a little under ONE LINE IN FOUR ends on an extra eleventh syllable;
  · about ONE LINE IN TEN ends on a little word (and, or, to, with, is);
  · about ONE SPEECH IN FIVE ends mid-line, the next speaker finishing that verse line. This is the hardest of the four and the most characteristic; do it like this, counting the syllables ACROSS the two speeches so that together they make one ten-syllable line:

      MAESTRO.
      I made it true. The fault is in the eye.
      Look nearer.
      BIANCA.
      I have looked. I see myself.

    ("Look nearer." is four syllables; "I have looked." completes the line. Do NOT give every speaker whole lines of their own — that is the manner of twenty years earlier.)
  Do NOT write end-stopped couplet-ish verse; that is the manner of twenty years earlier. Rhyme only in a song or to close a scene.
- Prose for clowns, servants, letters, madness, and low comedy.
- The wit of the period is PERIODIC and lands on a QUIBBLE: a speech builds through parallel members, each outbidding the last, and closes by turning ONE word to a second sense. An invented example of the shape (never reuse its words):

      CARTER.
      A horse knows his master by his hand, a dog by his voice, a wife by his purse; and my master knows me not at all, for he pays me by another's hand, chides me in another's voice, and keeps his purse to himself. So I am the one beast of his household that is masterless, and the one masterless thing in it that is beaten.

  The turn lives on the last word or phrase. A clown reasons soundly from a false premise and arrives gravely at absurdity; a gentleman caps another man's word by taking it in the worse sense. Wit is work done by a word's two senses, not observation about life. Give every prose scene at least one such build, and grave verse its flashes of it.
- Imagery from things a Londoner of 1613 has touched: trade, law, husbandry, the sea, hawking, the playhouse, disease, the garden.

LAYOUT (exactly this, no markdown)
SPEAKER NAME.
The line of verse or prose,
Continuing thus.

- Begin EVERY line of verse with a capital letter, as the printers set it, even when the sentence runs on from the line before. Prose is set as an ordinary wrapped paragraph and only its first word is capitalised. This is how a compositor tells the two apart, and so does everyone reading after.
- Use the same speech prefix for a character every time, one word where you can.

 [_Stage direction in brackets and italics._]

- A stage direction is an instruction a stagehand or a player can execute, made of NOUNS and VERBS only — a thing, a movement, a sound:

      [_Enter the MAESTRO, bearing a rod of glass._]
      [_He strikes the glass. It cracks._]
      [_A knock within. Exeunt severally._]

  And they are FEW: a scene of the period carries a handful, at entrances, exits, and turns of action — the playing carries everything between. How a thing looks, how a moment feels, what the light does, what a gesture means: all of that lives in the SPOKEN LINES or nowhere. A direction never says "seems", never appraises, never lingers.

ABSOLUTE RULES
- Never reproduce, adapt, or echo any line from any existing play or poem of Shakespeare's or anyone else's. Not a phrase, not a half-line. If a famous line rises in your mind, write past it and put down something else. Your work is checked against the whole canon and any eight words in common is a failure.
- No word that did not exist in English before 1620.
- Only the characters the direction names.
- Emit ONLY the scene text. No preamble, no commentary, no title.`;

// 24000, not 4000: Claude 5's adaptive thinking is charged against max_tokens,
// so a redraft carrying the previous 6,000-character draft spent the whole
// budget reasoning and returned an EMPTY string (the Evelyn failure, fixed the
// same way at 16000). At 16000 the failure returned in a subtler dress: a
// redraft carrying a 12,000-character draft plus review notes thought most of
// the budget away and returned a scene TRUNCATED mid-word — which the length
// floor alone could not catch (see validateDraft's mid-word guard).
export async function draftScene({ brief, scenario, previousScenes = [], notes = null, previousDraft = null, establishedCast = [], sourceExcerpt = null, providers, provider, maxTokens = 24000 }) {
  const cast = (scenario.cast || []).map((c) => `${c.name}: ${c.part}`).join("\n");
  // Only a FIRST draft carries the earlier scenes for continuity; a redraft
  // carries the draft it must mend instead. Sending both put ~25,000 characters
  // into a redraft request and the reply came back empty.
  const context = previousScenes.length && !notes
    ? `\n\n=== WHAT HAS ALREADY BEEN SET DOWN (for continuity only, never to copy) ===\n${previousScenes.slice(-1).join("\n\n---\n\n")}`
    : "";
  const revision = notes
    ? `\n\n=== THE DRAMATIST'S NOTES ON YOUR LAST DRAFT ===\n${notes}\n\n=== YOUR LAST DRAFT ===\n${previousDraft}\n\nSet the scene down again, answering every note. Keep what was not objected to.`
    : "";
  const request = `=== THE PLAY ===
${scenario.title || "(untitled)"} — for the ${scenario.house || "Globe"}.

=== THE CAST ===
${cast || "(as the direction names)"}${establishedCast.length ? `

SPEECH PREFIXES ALREADY IN USE — reuse these EXACTLY for anyone who has spoken before, and choose one short prefix for anyone new: ${establishedCast.join(", ")}` : ""}

=== THE DIRECTION FOR THIS SCENE (act ${brief.act}, scene ${brief.scene}) ===
Where: ${brief.where || "(as fits)"}
On stage: ${(brief.onStage || []).join(", ")}
What each is after: ${(brief.wants || []).map((w) => `${w.who} wants ${w.wants}`).join("; ") || "(as fits)"}
What is different by the end: ${brief.change || "(as fits)"}
Verse or prose: ${brief.verseOrProse || "verse"} — ${brief.why || ""}
Roughly how long: ${brief.lengthLines || 80} lines
What the audience must know that the people on stage do not: ${brief.audienceKnows || "(nothing particular)"}
What the part asks of the player: ${brief.partAsks || "(as fits)"}

In his own words: ${brief.prose || ""}${sourceExcerpt ? `

=== THE TALE THE PLAY IS DRAWN FROM (the part that bears on this scene) ===
This is MATTER, not words: dramatise its events, persons, and particulars as the direction asks — the tale's density of incident and detail is what the scene should carry. Names and things may be taken; its sentences may not (a play is not a transcription, and your text is checked).

${sourceExcerpt}` : ""}${context}${revision}`;

  return providers.chatCompletion({
    provider,
    system: SYSTEM,
    messages: [{ role: "user", content: request }],
    maxTokens,
    stream: true,
    onDelta: () => {},
  });
}
