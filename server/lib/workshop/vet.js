// The front door: he vets the pitch himself.
//
// v1.7's own-work-recognition rule is the gate. A visitor who pitches the plot
// of a play he has already written must be told so — that is a measured
// behaviour, not a courtesy — and the run stops. Only a genuinely new story
// proceeds. He is also asked what the source is, because that is how he
// actually worked: a chronicle, a novella, a tale someone told.
import { say, extract } from "./twin.js";

const SHAPE = {
  verdict: "already-written | new | unclear",
  hisPlay: "the title he names if he says it is already written, else null",
  source: "the source he asks after or names, else null",
  question: "the question he puts back to the visitor if unclear, else null",
};

export async function vetPitch(state, pitch, deps) {
  const prose = await say(
    state,
    `${pitch}\n\nBefore anything else, sir — tell me plainly whether this is a tale you have already made and played, or whether it is new to you. And if it be new, what source would you want for it?`,
  );
  const parsed = (await extract({
    prose,
    instruction:
      "A visitor pitched a story to a playwright. Did the playwright say the story is ALREADY one of his own written and played works, or that it is NEW to him, or was he unclear? If he named one of his own plays, give its title.",
    shape: SHAPE,
    ...deps,
  })) || {};
  const raw = String(parsed.verdict || "").trim().toLowerCase();
  // Exact values first; the fuzzy fallback once risked reading an echoed enum
  // ("already-written | new | unclear") as a refusal.
  const verdict = raw === "new" ? "new"
    : raw === "already-written" ? "already-written"
      : raw === "unclear" ? "unclear"
        : /already|written|mine|my own/.test(raw) && !/new/.test(raw) ? "already-written"
          : /new/.test(raw) && !/already/.test(raw) ? "new"
            : "unclear";
  return { verdict, hisPlay: parsed.hisPlay || null, source: parsed.source || null, question: parsed.question || null, prose };
}
