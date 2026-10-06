// The baseline designer, d0 (spec Part F1): the same frontier model the
// pipeline's designer will use, given the pitch and asked for a complete ink
// game, with no pipeline at all. This prompt is d0's ENTIRE spec, so it is
// versioned here and never tuned toward the instruments: it says nothing
// about choices, state, pacing, endings counts or structure. The one formal
// request — tag each ending — is instrumentation, so the walker can name the
// endings; it asks for nothing a designer would decide.
export const D0_SPEC_VERSION = "d0.1";

export function d0Messages(pitch) {
  return [
    {
      role: "user",
      content: [
        "Write a complete, playable interactive fiction game in ink (inkle's narrative scripting language) from this pitch:",
        "",
        String(pitch).trim(),
        "",
        "Return the whole game as ink source in a single ```ink code block. Tag the final line of each ending with #ending:<short-name>.",
      ].join("\n"),
    },
  ];
}
