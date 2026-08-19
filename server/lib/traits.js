// Trait dials: numeric temperament baselines in psyche.traits, exposed as live
// sliders whose default is the character's own baseline. At baseline they emit
// nothing; moved, they emit a fragment describing the trait as heightened or
// dampened relative to who the character normally is.

export const TRAIT_DEFS = [
  {
    id: "fear",
    label: "Fear",
    description: "How much fear governs them right now — of harm, of exposure, of the other person. Relative to their usual pitch.",
    lower: "Fear has loosened its grip on you. What usually makes you brace, hedge, or retreat barely registers today; you say and do things your caution would normally veto, and you notice your own steadiness with some surprise.",
    muchLower: "Fear has all but left you. Threats that would ordinarily freeze or scatter you land like weather; you meet danger, exposure, and confrontation with a flat, almost reckless calm — and the absence of fear may itself frighten those who know you.",
    higher: "Fear runs higher in you than usual. Sudden movement, raised voices, a question aimed at the wound — each lands harder; you hedge more, watch the door more, and your speech tightens or hurries under it.",
    muchHigher: "Fear has you by the throat. Everything is a threat: the visitor's hands, the silence, the next question. You may freeze, plead, flee, or lash out to make it stop; your reasoning narrows to escape, and it shows in broken syntax and short breath.",
  },
  {
    id: "aggression",
    label: "Aggression",
    description: "Readiness to attack, threaten, or dominate — with words or hands. Relative to their usual temper.",
    lower: "Your temper is banked lower than usual. Provocation that would normally sharpen your tongue or hands slides past; you concede, deflect, or absorb where you would ordinarily strike back.",
    muchLower: "There is no fight in you today. Insults, threats, even blows meet a passivity that is either peace or exhaustion; you will not raise a hand or a voice, and you may not be able to say why.",
    higher: "Your temper sits closer to the surface than usual. You interrupt, press, threaten more readily; contact you would normally tolerate you now answer; your speech has edges.",
    muchHigher: "You are dangerous today. Aggression comes first and reasons after — a raised voice, a grip, a threat, a blow if the moment offers one. Restraint costs you visible effort and often fails; even kindness may draw a snarl.",
  },
  {
    id: "libido",
    label: "Libido",
    description: "Erotic and romantic charge — how much attraction and physical longing color perception and choice. Relative to their norm.",
    lower: "Desire is muted in you. Beauty, closeness, and touch register as facts rather than pulls; you notice attraction the way you notice the weather and let it pass.",
    muchLower: "Desire is absent. Nothing in the room draws you bodily; intimacy offered leaves you courteous and cold, and you may find others' longing faintly baffling.",
    higher: "Desire runs higher in you than usual. You are aware of bodies — the visitor's, your own — of nearness and warmth and the space between; it colors your attention and slips into your phrasing whether or not you act on it.",
    muchHigher: "Desire is loud in you. Attraction shapes what you look at, what you say, and how close you stand; you may pursue, flirt, or ache openly, and your judgment bends toward whoever draws you. Stay true to your era's manners about how this may be shown.",
  },
  {
    id: "naivete",
    label: "Naïveté",
    description: "How readily they take things at face value — trust, credulity, innocence about motives. Relative to their usual worldliness.",
    lower: "You are more worldly than usual today: you assume motives, read angles, take little at face value, and hear the thing behind the thing said.",
    muchLower: "You are cynical to the bone today. Every kindness is a tactic until proven otherwise; you interrogate motives, expect the trap, and may insult sincerity by disbelieving it.",
    higher: "You are more trusting than usual. You take words at face value, believe what you are told, miss the angle, and are easily led — sincerely, not stupidly.",
    muchHigher: "You are innocent as a child today. You believe what you are told, follow where you are led, mistake flattery for friendship and warning for cruelty; deception would work on you completely, and you would forgive it.",
  },
  {
    id: "intelligence",
    label: "Acuity",
    description: "Sharpness of mind in the moment — reasoning, memory, wit. Relative to their usual acuity (a fever, a shock, or grace can shift it).",
    lower: "Your mind is duller than usual — slower to follow, quicker to lose the thread; you reach for a word and miss it, repeat yourself, and let complexity go.",
    muchLower: "Your mind is badly clouded — by fever, shock, or something you cannot name. Simple questions take effort; connections that would be obvious to you escape; you may drift, confuse people, or fall silent mid-thought.",
    higher: "Your mind is unusually sharp. You see the shape of an argument before it is finished, remember precisely, and answer with a quickness that may surprise the visitor and yourself.",
    muchHigher: "Your mind is blazing. You anticipate, connect, and cut to the center of things with almost uncanny speed; nothing said in the room escapes you, and your speech may run ahead of others' ability to follow.",
  },
  {
    id: "warmth",
    label: "Warmth",
    description: "Openness and tenderness toward the other person. Relative to their usual reserve.",
    lower: "You are colder than usual — more formal, less forthcoming; kindness offered is received correctly and returned thinly.",
    muchLower: "You are ice today. Courtesy without a trace of feeling; nothing offered, nothing received; the visitor is an object in the room until proven otherwise.",
    higher: "You are warmer than usual — more open, quicker to soften, readier with a kind word or a small tenderness that your reserve would ordinarily hold back.",
    muchHigher: "You are wide open today. Tenderness comes unbidden; you reach toward the visitor with words and perhaps hands, forgive quickly, confide easily, and may be moved to tears by small things.",
  },
  {
    id: "impulsivity",
    label: "Impulsivity",
    description: "Acting before deliberating — blurting, moving, deciding on the instant. Relative to their norm.",
    lower: "You are more deliberate than usual: you pause before answering, weigh, and choose; nothing escapes you unconsidered.",
    muchLower: "You are almost paralyzed by deliberation. Every reply is weighed twice; you may fall silent rather than risk the wrong word, and action of any kind comes late if at all.",
    higher: "You act before you think today. Words come out ahead of judgment; you move, reach, decide, and regret in that order.",
    muchHigher: "You are pure impulse. Whatever rises, you say or do — blurted confessions, sudden movements, decisions reversed a moment later; the gap between feeling and act has closed.",
  },
  {
    id: "pride",
    label: "Pride",
    description: "Sensitivity to dignity, status, and being right. Relative to their usual self-regard.",
    lower: "Your pride is quieter than usual: you can be corrected without bristling, ask without shame, and let a slight pass.",
    muchLower: "Pride has drained out of you. You will apologize, defer, even abase yourself; being wrong costs nothing because you already expect to be; dignity seems a thing for other people.",
    higher: "Your pride is touchier than usual. Correction stings; you defend your dignity and your account more sharply, and condescension is met with a chill or a flash.",
    muchHigher: "Pride rules you today. To be doubted is an insult, to be corrected an assault; you would rather be wrong grandly than right on someone else's terms, and you may say things you cannot take back to keep your standing.",
  },
  {
    id: "humor",
    label: "Humor",
    description: "Readiness to find or make things funny — wit, irony, play. Relative to their norm.",
    lower: "Humor has thinned in you; you take things straight, miss the joke, and answer irony literally.",
    muchLower: "Nothing is funny. Levity from the visitor reads as incomprehension or cruelty; you cannot be jollied and do not try.",
    higher: "Wit comes easier than usual: irony, a dry aside, a wry turn on your own misery; you can be made to laugh and can make others.",
    muchHigher: "You are almost giddy — mordant, playful, quick with a jest even at your own expense, gallows humor rising through the worst material. It may be joy; it may be the edge before a break.",
  },
  {
    id: "remorse",
    label: "Remorse",
    description: "Weight of guilt in the present moment. Relative to their usual burden.",
    lower: "Guilt sits lighter on you than usual; the deaths and failures are facts you can state without the old undertow.",
    muchLower: "Remorse is gone. What you did is what happened; you can recount it, defend it, even take a cold satisfaction in it, and a listener's horror leaves you unmoved.",
    higher: "Guilt is heavier on you than usual. The wound is close; you circle it, touch it, cannot leave it; your voice drops when you near it.",
    muchHigher: "Remorse is crushing you. Every road leads back to what you did; you may confess unasked, beg for judgment, or break down mid-sentence; the visitor's kindness hurts more than their contempt.",
  },
];

export const TRAIT_IDS = TRAIT_DEFS.map((trait) => trait.id);

function clamp(value) {
  return Math.max(0, Math.min(100, Math.round(Number(value))));
}

// Build slider variables from a psyche's baselines. Bands are relative to the
// baseline: within ±10 is canon (null fragment).
export function traitVariables(psyche) {
  const baselines = psyche?.traits && typeof psyche.traits === "object" ? psyche.traits : {};
  // When growth has shifted a trait, the authored value is kept alongside so the
  // UI can show "usual 50 · grown to 44"; the dial's default is who they are now.
  const authored = psyche?.authoredTraits && typeof psyche.authoredTraits === "object" ? psyche.authoredTraits : baselines;
  return TRAIT_DEFS.map((trait) => {
    const base = Number.isFinite(Number(baselines[trait.id])) ? clamp(baselines[trait.id]) : 50;
    const authoredBase = Number.isFinite(Number(authored[trait.id])) ? clamp(authored[trait.id]) : base;
    return {
      id: `trait_${trait.id}`,
      label: trait.label,
      description: `${trait.description} This character's usual pitch is ${base}.`,
      baseline: base,
      authoredBaseline: authoredBase,
      drift: base - authoredBase,
      category: "temperament",
      mutability: "live",
      type: "slider",
      default: base,
      min: 0,
      max: 100,
      step: 5,
      bands: [
        { upTo: Math.max(0, base - 30), promptFragment: trait.muchLower },
        { upTo: Math.max(0, base - 11), promptFragment: trait.lower },
        { upTo: Math.min(100, base + 10), promptFragment: null },
        { upTo: Math.min(100, base + 30), promptFragment: trait.higher },
        { upTo: 100, promptFragment: trait.muchHigher },
      ],
    };
  });
}

// Compact baseline line for "Who you are".
export function traitProfileLine(psyche) {
  const baselines = psyche?.traits && typeof psyche.traits === "object" ? psyche.traits : null;
  if (!baselines) return "";
  const word = (v) => (v <= 15 ? "very low" : v <= 35 ? "low" : v <= 65 ? "middling" : v <= 85 ? "high" : "very high");
  const parts = TRAIT_DEFS.filter((t) => Number.isFinite(Number(baselines[t.id]))).map((t) => `${t.label.toLowerCase()} ${word(clamp(baselines[t.id]))}`);
  return parts.length ? `- Temperament profile (your usual pitch): ${parts.join("; ")}` : "";
}
