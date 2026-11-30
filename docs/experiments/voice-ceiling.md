# Voice ceiling: who should speak the character?

**Status: harness written 2026-11-29, NOT YET RUN.** No numbers exist. Update the
status log below after every run, including failed ones (rule 14).

## Question

Every measured twin so far is spoken by the local model (gemma4:26b) reading a
frontier-authored character sheet. The report lists the frontier-voice ceiling
as unmeasured (limitation 7; future work). This experiment measures it: same
twin, same sheet, same questions, and only the speaking model changes.

## Design

| Held constant | Value |
|---|---|
| Twin and sheet | `marcus`, the spec version in its manifest at run time |
| Interrogator | `claude-sonnet-5` (the battery's own); drafts each probe set once |
| Judge | `claude-fable-5-2`, cited verdicts, same critic script and rules |
| Structural seats (director, appraisal, review, ledger) | the local model, at the local voice's context size (except the `opus-directed` arm) |
| Compiled prompt | same context budget and reply length for every arm |

| Arm | Speaks the character |
|---|---|
| `local` | gemma4:26b (settings as they stand) |
| `sonnet` | `claude-sonnet-5-5` |
| `opus` | `claude-opus-5-5` |
| `opus-directed` | `claude-opus-5-5`, which also takes the structural seats (director, appraisal). Against `opus`, the difference is the director's share. First time those seats run on a Claude model. |

Each probe set is drafted once (by the first arm to meet it) and replayed
verbatim to the other arms. Follow-up questions are still asked live, because
they react to the reply. The `local` arm replays probe set 1 a second time for
the instrument's test-retest (rule 31); a difference between arms smaller than
that floor is a direction, not a finding.

## Read the result with these in mind

- **The judge is new.** Fable 5.2 has not judged before; these rates compare
  across the three arms here and with nothing earlier in the report.
- **Frontier voices think.** `thinkingHeadroom: 8000` is added to `max_tokens`
  for a frontier voice only (rule 29); the local voice does not think.
- **Follow-ups differ by arm**, so replies-per-run can differ.
- **One subject.** Marcus only.
- **Same model family** in the interrogator, judge and frontier voice seats.

## What changed in shared code (additive, flag-gated)

- `server/lib/providers.js`: `settings.provider === "anthropic"` resolves a
  frontier voice (non-local to every privacy gate and to the
  teacher-contamination guard); `thinkingHeadroom` on a provider adds to
  `max_tokens` in the Anthropic branch. No UI offers this provider.
- `scripts/witness-interrogator.mjs`: `--targets-out` / `--targets-file`.
- New: `scripts/voice-ceiling.mjs` (edits `data/settings.json` per arm and
  always restores it).

## Run

Restart the API server first so it loads the providers change, with
`ANTHROPIC_API_KEY` in its environment (rule 23), and have Ollama up.

    node scripts/voice-ceiling.mjs --twin marcus --sets 1
    node scripts/voice-ceiling.mjs --twin marcus --sets 3 --dir <the outDir printed above>

The second command resumes: finished runs are skipped.

## Status log

- 2026-11-29: harness written and syntax-checked; provider resolution checked
  offline (frontier voice resolves as non-local; `requireLocal` refuses it).
  No run yet.
