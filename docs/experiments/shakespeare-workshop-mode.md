# Spec: workshop mode — a new play from the Shakespeare twin, without letting him hold the pen

Status: **COMPLETE and MERGED (2026-09-06).** W1–W4 (the tragedy), W5 "the
reading" (Part K), W6 "the rehearsal" (Part L), and the comedy commission
are all built, run, and measured; the twin stands at **v2.0** (battery 15/2,
the program's best sheet); the branch `10000-monkeys-with-typewriters` is
merged into `literary-twin` `--no-ff` with zero conflicts, and both
branches are pushed. Findings: report Addenda XIII–XIV. Parts A–E below
are the original design with **AS BUILT** deltas where the build taught
better; Part J is the full status log. Read this with
`docs/experiments/shakespeare-register-donors.md`, which carries the project
summary, the standing rules, and the twin's build. This file is
self-contained for the workshop feature and is the resume point for it.

---

## Part A — Why this exists, and the finding it is built around

Colin asked whether the twin could write him a wholly new play. As specced
it will not: v1.7 added *when asked to perform, you decline and talk
instead* and *no verse, not when asked, not when paid*, and
spoken-words-only outranks everything else in his prompt. Those rules are
fidelity features and stay.

The deeper reason is a measured one. In Colin's own session (2026-09-04) he
was asked for lines and produced a **splice of memorised text**: the
opening of "How weary, stale, flat and unprofitable" welded onto "To be, or
not to be", with an invented middle containing the phrase "things taken
deformatly", which is not English. The local voice model does not compose
Early Modern verse; it recalls Shakespeare and corrupts it at the seams.
Nothing in the twin improves that — the register layers taught
conversational diction, not versification.

So the workshop separates the two jobs the man actually did, and gives the
twin only the one the record supports him doing in a room with a visitor.

**What he demonstrably does well** (same session, judged very-him by the
frontier jury): structure. Open on the ramparts so the audience feels
something is wrong with the air of Denmark; the delay is the true tragedy;
the play-within-a-play as a weapon; what the madness asks of the man
carrying it; what a clown does to lighten the gloom; what the house will
bear and what Burbage can carry. That is dramaturgy, and it is in register
because a sharer really did think in those terms.

---

## Part B — The design: the seats, and the pen is never his

| Seat | Who | Job | Model |
|---|---|---|---|
| **Dramaturg** | the twin, in character, via `/api/chat` | vets the pitch; asks for the source; gives the scenario, the scene briefs, and the notes on each draft | local `gemma4:26b` (his voice, unchanged) |
| **Scrivener** | NOT a character, never named as him | drafts each scene to the brief, in period English; its system prompt is a RATCHETED SPEC (currently **s4**), measured fold by fold on `scripts/scrivener-bench.mjs` | frontier (`claude-sonnet-5`; Opus REFUSES this seat) |
| **Reviewer** | the twin again, in character | reads the draft and gives notes on his own grounds; accepts or sends it back | local |
| **Instruments** *(as built)* | never a persona | four per-draft gates (Part D); three whole-play instruments — arc bands, the promise ledger (LIVE at act boundaries), the per-act judge (Part K) | measurement + local, Sonnet at version boundaries |
| **The house** *(as built)* | five period playgoer types | watches an assembled version and reacts in behaviour only; the house report replaces the scholarly critique as the reading's findings source (Part L) | local (~$0) |

The loop, per scene: **brief → draft → notes → redraft → gates → accept**.
Maximum three redrafts, then the scene is banked with its open notes
recorded. The twin never sees his own accepted text as "his"; he sees a
scene the company's scrivener has set down from his direction, which is
close to how a collaborative playhouse text actually came together, and is
honest about what the machine is doing.

**AS BUILT — the engine.** The loop lives in `server/lib/workshop/run.js`
as a persisted run document plus `advance()`, one step per call: a run
resumes where it stopped, a crash costs one step, and the CLI
(`scripts/workshop.mjs`), the routes (`server/routes/workshop.js`), and
the screen (`src/screens/Workshop.tsx`) are all thin clients of it. Modes:
`autopilot` runs through; `guided` pauses at approve-scenario,
approve-brief, and accept-scene. At scenario time the engine extracts the
pitch's and the dramaturg's own promises into a **live ledger**
(`server/lib/workshop/ledger.js`), reminds him of unlanded ones at each
act boundary while the tone is still wet, and audits each banked scene —
this closed the premise-drift failure class (the tragedy staged 11/14
promises unreminded; the comedy 18/18 live).

**AS BUILT — whole-play passes.** After assembly, `workshop-reading.mjs`
runs a ratchet pass over the finished play: findings (arc distances,
unlanded promises, the house report) are put to the dramaturg **in the
conversation the play was directed in** — a fresh session correctly
DENIES the play is his, by his own-work-recognition rule — and he mends
or strikes each on the record; the scrivener rewrites only the scenes his
briefs name; versions live side by side (`play-v1.md`, `play-v2.md`, …)
with per-scene checkpoints and a pre-stated stop rule.

### B1. The front door: he vets the pitch himself

The v1.7 `own-work-recognition` rule is the gate. Step one of any workshop
run puts the visitor's premise to the twin and requires one of three
answers, parsed from his reply:

- **"already written"** — he names his own play and the run STOPS. (This is
  what saved Colin's Hamlet pitch in the v1.7 replay.)
- **"new to me"** — proceed.
- **"unclear"** — he asks a question; the visitor answers; re-vet.

He should also ask, as he actually worked, **what the source is**: a
chronicle, a novella, a tale. Period-correct and useful — Holinshed, North's
Plutarch, Painter, Boccaccio, Belleforest, Greene's *Pandosto*, Lodge's
*Rosalynde* are all public domain and fetchable. A run may carry a
`--source <file>` and the scrivener drafts from it as he would have.

### B2. What the dramaturg produces (all prose, all in character)

- **The scenario**: the story in acts, the turns, where the interval falls,
  which parts are for which of his fellows, where the clown goes, what the
  house is (Globe or Blackfriars — the roofed house takes act-breaks and
  music, and he knows it).
- **A scene brief**, per scene: who is on, where, what changes by the end,
  who wants what, whether it is verse or prose and why, roughly how long,
  what the audience must know that a character does not, what the part asks
  of the player who carries it.
- **Notes on a draft**: his own grounds only — what a house will bear, what
  a player can carry, whether a speech runs long before the door opens,
  where a clown wants a turn, whether the printer would spoil it.

He is asked for these in his own register, as a man talking, so the
existing chat route and its director/reviewer pipeline serve unchanged.

### B3. What the scrivener is told

The scrivener prompt is **explicitly not a persona**. It is instructed as a
copyist working to a dramatist's direction, given: the scene brief, the
scenario so far, the accepted text of adjacent scenes, the period
constraints (below), and the hard prohibition on reproducing any existing
Shakespeare line. It never receives the twin's spec, psyche, or anchor —
only the brief — so that nothing about the man leaks into a text that will
later be judged against him.

---

## Part C — The integrity rules (these are the point)

1. **Nothing generated ever enters the character package.** Not
   `journal/`, not `register.json`, not `register-sources/`, not
   `witness/`, not `dossier.json` quotes, not the psyche. Every fidelity
   number in `docs/report/witness-loop.md` rests on his corpus being
   genuinely his; synthetic verse leaking back in would silently invalidate
   the whole chain, exactly as benchmark answers would.
2. **Output lives in `data/workshop/<twin>/<play-id>/`**, which is already
   gitignored (`.gitignore` line 4, `data/`). A generated play cannot be
   committed by accident.
3. **Provenance header on every generated file**, naming the drafting model
   and stating in plain words that the text is NOT Shakespeare's and was
   written by a machine to a machine's direction.
4. **A guard script** (`scripts/workshop-guard.mjs`) fails loudly if any
   workshop text, or any 8-gram from it, appears anywhere under
   `characters/`. Run it in the same breath as `freeze-identities --check`.
5. **The twin's own workshop turns are transcripts, not corpus.** They may
   be read by a human, and may motivate a spec fix like any session, but
   they are never imported as own-words.
6. **The temporal boundary still binds.** The play must be one he could
   begin in late February 1613. A pitch matching a post-boundary work of his
   (the Henry VIII collaboration, the Two Noble Kinsmen) is refused by the
   vetting step and never named to him, per `temporal-boundary-1613`.

---

## Part D — The gates: how we stop it being a Shakespeare collage

This is the heart of the build, and it is what makes the output worth
anything. Every draft passes four mechanical gates before the twin is even
shown it. All are cheap, local, and deterministic.

### D1. Plagiarism gate (hard fail)

Any **8-gram** shared with `resources/Complete works of Shakespeare.txt`
(normalised: lowercase, punctuation stripped, spelling regularised) is a
failure; the scrivener is sent back with the offending spans marked. Rare
proper nouns and set phrases of the period get an allowlist. Rationale: the
observed failure mode is recall-and-corrupt, and an n-gram check catches it
exactly. A secondary softer check reports the longest shared n-gram per
scene as a quality statistic even when under the threshold.

### D2. Anachronism gate (hard fail)

A vocabulary built from the Complete Works plus the six donor texts in
`register-sources/` plus the King James Bible (1611, public domain) defines
the period lexicon. Any word outside it is flagged for human or frontier
adjudication. Catches the obvious ("okay", "psychological", "teenager") and
the subtle (nineteenth-century abstractions).

### D3. Metre gate (reported, with target bands)

Brooke's *Shakespeare's Metrical Development* (in the Yale volume already
used for the witness pile) gives the shape of his late verse: rhyme
discarded except in songs; feminine endings exceeding one line in three in
*The Tempest*; run-on lines approaching one in two in the last period;
light and weak endings "a marked mannerism after *Macbeth*"; speeches
ending mid-line rather than in blocks of complete verses.

**Do not take those numbers from Brooke — compute them.** A scansion module
measures *The Tempest*, *The Winter's Tale*, *Cymbeline*, and *Coriolanus*
from the Gutenberg text and derives the empirical band for a 1611–13 play:
syllable-count distribution, feminine-ending rate, end-stopped vs run-on,
light/weak endings, mid-line speech endings, verse/prose ratio by character
rank. The gate reports the draft's numbers against that band. A late play
that scans like 1594 is the tell that the scrivener is writing pastiche
rather than late Shakespeare.

### D4. Continuity gate (hard fail)

Characters, names, titles, and established facts must match the scenario
and the accepted scenes. Mechanical: a name and property table built as
scenes are accepted.

### D5. AS BUILT — what the gates learned

- **Plagiarism**: rebuilt as sorted rolling-hash arrays (3.4s → 4ms per
  draft); across every run of both plays the longest canon borrow was
  **6 words**, always courtesy formula.
- **Anachronism**: needed morphology, hyphen-splitting, productive
  `un-/re-/over-` + `-ness/-less` coinage on known stems (his own habit),
  and the rule that **every word of the dramaturg's own brief is period by
  definition** ("workshop" was once flagged while being his word for the
  setting). Known false-positive class: period words the canon+donors+KJV
  lexicon happens to lack ("glazier"), recorded not patched.
- **Metre**: is **one-shot advisory**, as its header always said — the
  driver treating it as hard made two gates fight to a dead stop. Verse is
  detected by median syllables (capitalisation is a Gutenberg convention
  the scrivener doesn't share); notes give direction, the measured figure,
  the band, and the technique, which is the only form of feedback that
  moved a rate (run-on 63% → in-band). Shared lines never moved by
  instruction — the lever is brief quality.
- **Continuity**: the first scene ESTABLISHES the cast (the dramaturg
  names parts descriptively); later scenes are held to banked prefixes
  plus the brief's words, matched with **singular/plural stems** — before
  that fix the gate rejected the very SERVANT the brief's "servants"
  ordered, and the obedient pen cut the crowd.
- **`validateDraft` runs BEFORE the gates**: every gate looks for
  something wrong IN the text, so all four pass vacuously on no text —
  three empty scenes were once banked as provenance headers over nothing.
- The per-draft gates are necessary and not sufficient: they judge a draft
  against the canon and the cast, never the play against its promises.
  That is what the whole-play instruments (Parts K–L) exist for.

---

## Part E — Measuring the result

The project measures everything; a play is no exception.

1. **Twin acceptance rate**: what share of scenes he passes, and at which
   redraft. Falling redraft counts across a play is the loop learning his
   grounds.
2. **Gate statistics** per scene: longest shared n-gram, anachronism count,
   metre band distance.
3. **Blind pairwise "which is the real one"**: a workshop scene against a
   genuine scene of comparable situation from a late play, labels stripped,
   judged by a frontier model that is not the scrivener, and optionally by
   humans on a page in the demo. Target is not deception; the interesting
   number is how far below 100% detection it lands, reported honestly.
4. **A dramaturgy check**: the twin's briefs judged by the frontier jury for
   whether they are in his attested register (the `plays-are-not-his-speech`
   and `own-work-recognition` claims apply). This is the one part of the
   workshop that touches fidelity, and it is measured with the existing
   instrument.

**No claim is made anywhere that the play is by Shakespeare**, and the
report section will say so in its first sentence.

**AS BUILT — the measurement set grew.** Beyond 1–4 above: **arc
distances** against the empirical late band (`derive-arc-bands.mjs`, the
band shared with the reading via `server/lib/workshop/arc.js`); **ledger
completion** (promises staged vs struck); the **scrivener bench**
(`scrivener-bench.mjs`) so a spec fold to the pen is kept only if the
counted tells improve; and the **house**, measured on 2–3 showings
averaged — the law learned the honest way is that ONE SHOWING IS NOT A
MEASUREMENT (per-voter applause swings ±1 on identical text; only the
average and the signals consistent across showings are real). Evaluation
outputs are version- and judge-tagged so comparison runs can never
clobber a record again.

---

## Part F — Milestones

| M | Deliverable | Gate |
|---|---|---|
| W1 | Vetting step + one scene end to end: brief → draft → notes → redraft → four gates → accept. `data/workshop/` layout, provenance headers, guard script. | A Hamlet pitch is refused by the twin; a genuinely new pitch yields one accepted scene with zero 8-gram hits and zero anachronisms |
| W2 | Scenario builder + a full act (5–8 scenes), continuity table, metre report against the empirical late band | The act reads continuously; metre within band on at least half the scenes |
| W3 | Full five-act play, ~2,200–2,800 lines, with the scenario document and the twin's notes preserved as an apparatus | A complete script plus a transcript of every direction he gave |
| W4 | Evaluation: gate statistics, blind pairwise, dramaturgy judging; report addendum | Numbers reported whatever they say |
| W5a–d *(as built)* | Arc bands; promise ledger (retro, then LIVE in the engine); reading passes; scrivener bench + spec folds s1→s4 | All done — see Part K and the status log |
| W6a–c *(as built)* | The rehearsal house; a house-directed pass; same-house version deltas | All done — see Part L and the status log |
| The comedy commission *(as built)* | Same pitch, mode inverted, full upgraded pipeline end to end; two reading passes; house comparison | 15/15 accepted; 18/18 promises staged; house 0/5 → 3.5–4/5 vs the tragedy |
| Close-out *(as built)* | Post-arc battery (no workshop signature); twin v2.0 fold + re-measure (15/2); merge `--no-ff` to `literary-twin`; Addenda XIII–XIV | All conditions of CLAUDE.md rule 17 met before the merge |

**Cost, actual**: the whole arc — both plays, all passes, all measurement
— came to roughly **$35–40** of frontier spend against the original
$25–60 estimate, most of it Sonnet drafting; every dramaturg, house, and
iteration-judge turn ran local.

**Wall clock**: W1 was an afternoon; the full tragedy about a day; the
comedy ran 15 scenes in about an hour once the pipeline held.

---

## Part G — Files (as built)

**Engine and seats** (`server/lib/workshop/`):
- `run.js` — the persisted run document + `advance()` one step per call;
  holds, checkpoints, the live ledger wiring, `validateDraft`
- `twin.js` — say/extract via `/api/chat` testimony mode + local utility
- `vet.js`, `brief.js` — pitch vetting; scenario + per-act scene grids +
  scene briefs
- `scrivener.js` — the pen; ratcheted spec (`SPEC_VERSION`, currently s4)
- `notes.js` — the review turn, read-aloud in parts, compaction after
- `gates/{plagiarism,anachronism,metre,continuity}.js`, `scansion.js`
- `arc.js` — whole-play measurement, shared by band derivation and reading
- `ledger.js` — promise extraction + staged-vs-reported audit, shared by
  the live engine and the retro script

**Drivers and instruments** (`scripts/`):
- `workshop.mjs` (CLI; resumes by default; `--status`, `--restart`),
  `workshop-guard.mjs` (run after every session)
- `workshop-assemble.mjs` (play.md + apparatus.md, provenance first),
  `workshop-evaluate.mjs` (pairwise + dramaturgy; `--judge`, `--version v1`)
- `workshop-ledger.mjs` (retroactive ledger), `workshop-reading.mjs`
  (the ratchet pass; `--house`, `--dry`, checkpointed),
  `workshop-rehearsal.mjs` (the house; behavioural-register scan)
- `derive-metre-bands.mjs`, `derive-arc-bands.mjs` (empirical bands →
  `resources/{metre,arc}-bands.json`), `scrivener-bench.mjs`
- pitches under `scripts/workshop/pitches/`

**Routes and screen:** `server/routes/workshop.js` (SAFE_ID validation on
every route, per-play advance lock), `src/screens/Workshop.tsx` (+ styles,
App plumbing; twins only).

**Output** (gitignored `data/workshop/<twin>/<play-id>/`): `run.json`,
`scenes/NN.md`, `gates/NN.json`, `notes/NN*.json`, `play.md`,
`play-vN.md`, `apparatus.md`, `ledger.json`, `evaluation*.json`,
`house-vN.json`, `reading-*.json`.

**Reuse unchanged:** `/api/chat` (testimony mode) for every twin turn;
`server/lib/providers.js` `chatCompletion`; `parseWithRepair`; the
battery's warm-up pattern; `characters/shakespeare/claims.json` for the
vetting rules.

**Modified in `characters/`: nothing, ever.** That is the point, and the
conflict-free `--no-ff` merge is its proof.

---

## Part H — Verification (the as-built runbook)

1. `node scripts/workshop.mjs --twin shakespeare --play test --pitch
   "scripts/workshop/pitches/hamlet.txt"` → the twin refuses at vetting,
   naming his own play. A real run: same command with a new pitch,
   `--scenes N --mode autopilot|guided`; it resumes by default after any
   interruption. Server on :3000 required (twin turns go through
   `/api/chat`).
2. After any session: `node scripts/workshop-guard.mjs` → clean, and
   `grep -rc "workshop" characters/` → 0.
3. Whole-play loop: `workshop-assemble.mjs` → `workshop-ledger.mjs`
   (local; `--judge sonnet` at version boundaries) →
   `workshop-rehearsal.mjs` **twice** (one showing is not a measurement)
   → `workshop-reading.mjs --house house-vN.json` → guard → rehearsal
   twice on the new version for the delta.
4. Pen folds: edit `scrivener.js` SYSTEM + bump `SPEC_VERSION`, then
   `scrivener-bench.mjs`; keep the fold only if the counted tells improve.
5. Fidelity, before any merge touching twin-adjacent work:
   `node scripts/witness-battery.mjs --twin shakespeare --only C-frontier
   --runs 3 --targets 6` → no closed class reopens, no workshop signature
   in the not-hims. (Exact flags matter: bare `--only C` matches nothing.)

---

## Part I — Risks, as they resolved

- **"The scrivener will lean on memorised Shakespeare."** RESOLVED BETTER
  THAN FEARED: recall-and-corrupt never reproduced in the frontier pen —
  max canon borrow 6 words across ~90 drafts of two plays, always courtesy
  formula. The real style gap was the opposite failure: modern-literary
  virtues (novelistic directions, epigrammatic wit, veneer archaism),
  which the W4 tells named and the scrivener spec ratchet measurably
  reduced.
- **"His briefs may drift toward his own canon."** INVERTED IN PRACTICE:
  the drift that mattered was away from the PITCH (premise drift), fixed
  by the live ledger; his in-character bleed ran the other way (Stratford
  furniture wandering into Venice briefs — the pen kept the play's world).
  What DID surface, on request, was his late-romance machinery arriving
  unprompted for the comedy — fidelity, not failure.
- **"A frontier pen writes better English than a 26B twin talks."** TRUE
  and visible in the apparatus; stated honestly there. The dramaturgy
  judging also found part of the memoranda drift is HARNESS-INDUCED —
  structured asks pull a 1613 sharer out of register — which is why the
  reading's asks became wanting-roles and the critique became a house.
- **Model refusals are boundaries, not bugs**: Opus refuses the scrivener
  seat while judging happily; it was not probed or worked around.
- **A simulated house is an induction device and a relative instrument,
  never evidence about 1613** — and one showing is not a measurement.
- **Standing residuals**, honestly held: scenes run short of the canon
  band (median 34–44 vs 85–159) and the cast sits at the band floor — a
  scenario-stage lever, not another reading pass; the old playgoer's jig
  stays unbought; detection by a canon-saturated judge remains certain,
  with plausibility the movable number.
- **Do not let the workshop become the twin's purpose.** The fidelity
  experiment is the contribution; this is an application built beside it.
  Held: the battery after the whole arc shows no workshop signature.

---

## Part K — W5: the reading — arc bands, a promise ledger, and ratchet passes

W4's evaluation found the counterfeit's stylistic tells. A close reading of
the finished play found the structural one, and it is bigger: **the play
lost its own premise.** The pitch's engine — a mirror that shows a man as
his dealings have made him — is never staged; the twin's own scenario
promised a clown's turn and a climax of the Duke beholding his corruption,
and neither landed. Every gate passed while this happened, because all four
gates judge a draft against the canon and the cast — none judges the play
against its promises. The dramaturg briefs one scene at a time and never
reads the play whole; drift is the default, not the exception.

W5 adds the missing level: whole-play instruments, and revision passes that
ratchet the play the way spec passes ratchet the twin — one pass, then
measure, stop when a pass goes flat.

### K.1 Arc bands (empirical, from the four late plays)

`scripts/derive-arc-bands.mjs` → `resources/arc-bands.json`, same method
and same source texts as the metre bands (rule 20: measure the late plays,
never quote a scholar's summary). Everything below is computable from the
Gutenberg text with the existing scansion/speech machinery:

- scenes per act, and scene length (lines) distributions
- verse:prose mix per act — the register-mixing the W4 judge called
  "monogeneric" is measurable as the share of prose lines act by act
- distinct speakers per scene, and the introduction curve (what share of
  the final cast has spoken by the end of each act)
- songs per play (stage directions: `Sings`, `SONG`)
- prose/verse alternation rate within acts (comic-relief placement proxy)

The arc gate is **advisory, and fires at the cheapest moment**: the
scenario grid is scored against the bands before a line is drafted, and
again whole-play at each reading. It informs the dramaturg; it never
overrules him.

### K.2 The promise ledger (fixes premise drift)

At vetting/scenario time a utility extraction (not the twin) lists the
play's concrete promises: devices to be **staged, not reported** (the
mirror showing a man his dealings), promised turns (the clown with the
polished plate), the pitched climax. Sources are the pitch and the twin's
own scenario — never the canon, never a scholar. Each promise: `{id,
source: pitch|scenario, text, window: act}`.

Enforcement is the dramaturg's, on the record:
- At each act boundary, promises whose window approaches unlanded produce
  a note **to him**: "Your scenario promised X; Act III is upon us. Where
  does it land — or do you strike it?" He may strike a promise, but the
  striking is recorded in the apparatus. The harness informs; he decides.
- The whole-play audit (a judge pass) verifies each unstruck promise is
  dramatized on stage. Unlanded and unstruck = a revision target.

### K.3 The reading — ratchet passes over the whole play

After assembly of version N:

1. **Instruments run whole-play**: arc distances, ledger audit, and a
   judge critique per act using the W4 tells as rubric (register-mixing,
   functional stagecraft, periodic wit). The judge is instructed to
   critique without quoting canon; the plagiarism gate still guards
   everything downstream.
2. **The dramaturg reads the findings act by act** in a fresh session
   seeded with the scenario, the ledger, and his own prior notes (his
   words; safe to replay to him). He issues revision briefs in his own
   prose — which scenes to mend and how — and may refuse a finding;
   refusals are recorded.
3. **The scrivener rewrites flagged scenes with neighbour context** (the
   adjacent scenes' text, the banked cast, the original brief + the
   revision brief) → four gates → his review → banked into version N+1.
4. **Measure the version**: the W4 evaluation re-run (pairwise
   plausibility, tell count, dramaturgy) + ledger completion + arc
   distances. Versions live side by side (`play-v1.md`, `play-v2.md`);
   run.json grows a `passes` array.

**Stop rule, stated in advance**: a pass must improve at least one
measured axis without regressing pairwise plausibility. A flat pass ends
the ratchet. Detection by a judge who has the canon by heart will remain
certain; the measurable targets are plausibility, tell count, and ledger
completion.

### K.4 Milestones

| M | Deliverable | Gate |
|---|---|---|
| W5a | `derive-arc-bands.mjs`; arc report on the four late plays and on The Glass Full | Bands derived by measurement; the play's distances reported |
| W5b | Promise ledger: extraction, act-boundary notes, whole-play audit; retroactive ledger for The Glass Full | The ledger names the unstaged mirror, the missing clown, the unlanded climax — found by the instrument, not by hand |
| W5c | One full reading pass on The Glass Full → play-v2 | Every revised scene re-accepted by him; gates and guard clean; battery unchanged |
| W5d | v2 vs v1: plausibility, tells, ledger completion, arc distances | Numbers reported whatever they say |

**Cost — two seat plans.** The pipeline is hammered out on the cheap plan
and the seats swap up only when the pipeline holds (the models are
config, not architecture):

| Seat | Cheap (hammer-out) | Fidelity (final numbers) |
|---|---|---|
| Arc bands | measurement, $0 | same, $0 |
| Ledger extraction | local utility, $0 | local utility, $0 |
| Ledger audit / act critique | local voice model, $0 | Sonnet 5 (~$1/pass) |
| Dramaturg | local twin, $0 | same, $0 |
| Scrivener rewrites | Sonnet 5, ~$0.15/draft | Sonnet 5 |
| Evaluation judge | Sonnet 5 (~$1) | Opus 5, once, at the end |

W5a and W5b are **$0**. A cheap reading pass (10 rewrites) is ~$3–5; the
Opus evaluation runs once, on the final version only (~$5). Hammer-out
total ≈ $10, not $30–50. Caveat to log: a local judge is a weaker
staged-vs-reported discriminator than Sonnet; before trusting a
borderline ledger verdict, spot-check it, and note that W5d's final
numbers must come from the fidelity plan so versions are compared by one
instrument.

### K.5 Risks

- **The local dramaturg may accept findings uncritically.** Findings are
  presented as observations, and he must say where and how in his own
  words; a pass built of rubber-stamped briefs will show in the dramaturgy
  judging, which W5d re-runs.
- **Rewrite whiplash**: mending arc may reopen metre/anachronism churn.
  The gates already govern this; metre stays one-shot advisory.
- **Plausibility may not move.** Then the finding is that whole-play
  revision fixes structure but not sentence-level style — report it.
- **The reading must not become the play's author.** The instruments name
  gaps; only the dramaturg says what the mended scene should do. If a
  revision brief ever quotes an instrument verbatim instead of his prose,
  the pass is contaminated and discarded.

Also to fix in W5a: `workshop-assemble.mjs` prints the scenario's
3-entry descriptive cast as "The Persons of the Play" instead of the
banked speech prefixes (the play has eight-plus speaking parts).

---

## Part L — W6: the rehearsal — a house to play it to

The reading (W5) put the instruments' findings to the dramaturg in a
scholar's register, and the register is itself anachronistic pressure: told
"the dialogue lacks periodic wit," a 1613 sharer answers in memoranda. But
**the house is the one instrument he natively reads.** W6 replaces the
scholarly critique with a simulated period audience whose reactions are
behavioural — where they laughed, where they talked, what they repeat in
the yard after — and lets him direct from that, which is the competence
his register attests: what a house will bear, what a player can carry.

### L.1 The audience panel

Five period playgoer TYPES — invented types grounded in public-domain
period description (Dekker's *Gull's Horn-book*, already in the donor
corpus, describes the gallant on his stool and the nut-cracking pit) —
never named real individuals:

- a groundling apprentice: paid his penny, wants blood, bawdy, the clown
- a citizen's wife: wants the story, weeps easily, hates cruelty unpaid-for
- an Inns-of-Court student: wants quibbles, wit, a Latin tag to catch
- a gallant on a stage-stool: wants novelty and to be seen; bores fast
- an old playgoer who remembers Tarlton: misses clowns and songs

Their wants are documented period appetites, not riggings — but they aim
squarely at the play's measured gaps (no clown, no wit, no song), which is
why the panel works as the arc report in costume.

### L.2 The signal is behavioural, never analytical

Per scene, each persona reacts IN CHARACTER: where exactly they laughed,
where they grew restless or talked, what line they repeat to a neighbour,
hisses, tears, whether they would pay again. Personas are forbidden the
critic's register — none may ever say "this lacks register mixing"; they
crack nuts through it instead. Reactions aggregate into a **house
report**: a laughter map, a restlessness map, the repeated lines, and the
period's own pass/fail — applause at the end, or not.

### L.3 The rehearsal pass

The house report is read to the dramaturg as a rehearsal account — plays
of the period were revised between performances on exactly this signal —
and he mends from it through the EXISTING reading machinery: his briefs,
the scrivener, the four gates, his review, versioned assembly. W6 is the
reading loop with the critique seat recast.

### L.4 A new measured axis

The same house run against two versions gives deltas: laughter events per
act, restlessness rate, repeated-line count, would-pay-again votes,
applause. Cheap plan: the local voice model plays the whole house (~$0);
fidelity plan: Sonnet (<$1 a performance). Version-over-version, same
panel, same prompts.

### L.5 Threats, stated up front

- **The audience is a simulation.** A modern model predicting 1613
  laughter is not evidence about 1613. Its two legitimate uses: an
  induction device (findings in the register the dramaturg can act on)
  and a relative instrument (same house, version over version). It
  validates nothing about genuine period reception.
- **A model-audience may reward the modern-literary virtues the project
  is squeezing out.** Countermeasures: persona wants grounded in
  documented period appetite; outputs constrained to behaviour; the
  W4-style pairwise evaluation remains the fidelity check of record.
- **Integrity** is unchanged: the audience is a workshop seat like the
  scrivener — output under `data/workshop/` with provenance headers,
  covered by the guard, reaching the twin only as conversation. Personas
  live strictly before the temporal boundary.

### L.6 Milestones

| M | Deliverable | Gate |
|---|---|---|
| W6a | Audience panel + house report on the current version | The report maps laughter/restlessness to scenes; behavioural register verified (no critic-speak in any persona line) |
| W6b | One rehearsal pass: house report → his mends → rewrites → next version | Every mend traceable to a house signal; gates and guard clean; his refusals recorded |
| W6c | Same house on both versions; deltas + the W5d instruments | Numbers reported whatever they say |

---

## Part J — Status log

- [x] 2026-09-04 Spec written. Twin at v1.9. Metrical chapter located
  (Wikisource, *Shakespeare of Stratford/Shakespeare's Metrical
  Development*) and its qualitative bands recorded above; empirical bands
  still to be derived.
- [x] W1 (2026-09-04): vetting, scenario, brief, scrivener, notes, four gates, guard — all built and run end to end.
  - Refusal path verified: the Hamlet pitch stops the run; he names the play and declines the money.
  - First accepted scene: "the-glass" 1.1, 5 drafts, accepted by him with 8 notes and the praise "the bones are good, the marrow is rich".
  - Plagiarism gate NEVER failed a draft across 14 drafts in 4 runs; longest run shared with the whole canon was 6 words, and inspection shows it is courtesy formula ("i do beseech you let it", "with two or three soldiers"), not borrowed verse. The recall-and-corrupt failure of the local model did not reproduce in the scrivener seat.
  - Guard clean: no generated 8-gram under characters/, nothing tracked by git.
  - FIVE BUGS found by the shakedown, all in the gates rather than the text: (1) metre scored a prose scene; (2) the scrivener writes verse with lowercase continuations, so the Gutenberg-calibrated verse/prose detector read a verse scene as 98% prose — fixed by instructing Folio-style capitalisation of every verse line; (3) the dramaturg names parts descriptively ("his daughter"), so continuity must bank speech prefixes from the first scene and never judge against descriptions; (4) the anachronism lexicon needed morphology and hyphen-splitting, plus the pitch's own vocabulary as the play's domain; (5) the chat route caps a message at 4,000 chars, so a scene is read to him in parts rather than raising the app's guard.
  - Metre finding: the scrivener's run-on rate (35.9%) and mid-line speech endings (21.4%) land inside the late band, but feminine endings run LOW (14.6% vs 21-23%) and light/weak endings run HIGH (16.5% vs 9.5-12.6%). A measurable stylistic signature gap, and the first thing for W2 to push on.
- [x] Engine/UI (2026-09-04), built before W2 because the CLI was the wrong shape to wrap:
  - `server/lib/workshop/run.js` — a persisted run document plus `advance()`, one step per call. All state in the document. A run resumes where it stopped; a server restart that killed the CLI mid-scene cost one step, not the play.
  - `server/routes/workshop.js` — list/create/read plays, `advance` streaming one SSE event per step, and a hold endpoint. Writes only under `data/workshop/`.
  - `src/screens/Workshop.tsx` — pitch a story, watch each step arrive, read the scene with its gate results and his notes, intervene between steps. Reached from a figure's prelude ("Workshop — bring Will a story…"), twins only.
  - `scripts/workshop.mjs` — now a thin client of the same engine; `--status`, `--restart`, resumes by default.
  - Modes: `autopilot` runs through; `guided` pauses at approve-scenario, approve-brief, and accept-scene.
  - Two more bugs found and fixed: the pairwise argument parser mis-paired when a bare flag preceded a valued one; and the continuity gate froze the cast at scene one, so scene 2's Secretary and courtier failed every draft. The cast now grows from each brief, and the scrivener is told which prefixes are already in use (it had been renaming characters between drafts).
- [x] W2 (2026-09-04): five act-length runs (5-6 scenes each), the scenario/brief/draft/gate/notes loop end to end, and the metre report against the empirical band.
  - **Gate met**: across the last two runs, 5 verse scenes scored, 3 with at least half their rates inside the late band.
  - **Run-on solved by targeted feedback.** 63% (wildly over) when the note was one blunt sentence; 33-42% against a 32.9-39.0% band once `metreNotes()` gave direction, the measured figure, the band, and the technique. This is the single clearest result of the workshop so far.
  - **Shared lines are unsolved.** Mid-line speech endings sit at 0-8% against a 19.4-25.6% band across every run. The scrivener gives each speaker whole verse lines; late Shakespeare constantly has one speaker finish another's. Neither an abstract instruction, a numeric target, nor a worked example with the syllables counted across two speeches moved it. Candidate for W3: measure it per-draft and reject the draft outright, rather than reporting it.
  - **Feminine endings run high** (24-38% against 22.5-23.9%) and the advice text had said "one line in five" (20%) where the band is 22-24%, so obeying the note still landed out of band. Instruction and measurement now agree.
  - Bugs found, all in the harness rather than the text:
    1. **Empty drafts banked silently.** Three of six scenes in the first act run wrote a 323-byte file of provenance header and nothing else. Every gate passed because each looks for something wrong IN the text and there was no text; the twin was read an empty scene and said accept. Cause: Claude 5 charges adaptive thinking against `max_tokens`, and a 4,000-token budget carrying the previous draft was spent reasoning (the Evelyn interrogator failed identically earlier in the project). Fixed by raising to 16,000, adding `validateDraft()` BEFORE the gates, retrying once on an empty reply, and not sending previous scenes with a redraft.
    2. **The metre gate was skipping every verse scene.** Verse was detected by capitalisation, which the Gutenberg text does and the scrivener does not, so verse scenes read as prose and the metre notes never reached the scrivener at all. Now detected by syllable length (a verse line is a metrical unit of ~10 syllables; prose wraps at 15-20).
    3. **The mid-line metric was contaminated in the CANON.** "ACT I", "ARIEL, an airy Spirit" and "Enter Mariners." were scoring as short verse speeches. The band survives the clean-up nearly unchanged, so the target was about right, but it now measures what it claims to.
    4. The anachronism gate rejected "unstirred" and "unpersuaded" — the playwright's own coinage habit — and burned whole redraft budgets on it. Productive `un-/re-/over-` prefixes and `-ness/-less` suffixes on known stems now pass.
    5. The scene planner always read act one; it now walks the scenario's whole act/scene grid.
- [x] Review pass before W3 (2026-09-04): six issues found and fixed, verified by probe.
  1. **Path traversal** (integrity-class): only the create route validated `playId`; read/advance/hold joined URL params into a path, and advance() writes there. A crafted id could have put a run document under `characters/`. Now validated in every route and refused by `runDir` itself. Probed: `..%2F` ids return 400.
  2. **No concurrency guard**: double-clicking "Carry on" (or CLI + UI together) interleaved two advance loops on one run document. Per-play lock; probed: concurrent advances return 200 + 409.
  3. **Plagiarism gate 3.4s per draft** (a minute of gate time per act): the longest-run statistic scanned the 5.6MB canon with ~1,200 `includes` per size. Rebuilt as sorted Uint32Arrays of rolling gram hashes for sizes 3-8: warm 3,419ms → 4ms, build 4.8s → 0.8s, verdicts unchanged on probes.
  4. **Unbounded twin conversation**: each review read the whole scene into the chat history, re-processed by the local model on every later turn; a full play would hit the 200-message cap. Read-aloud turns now compact to one short pair after the notes come back; full text kept in transcript.json.
  5. Guided-mode "Send it round again" was a no-op for scenario/brief holds; it now re-asks the twin with the patron's note carried into the ask.
  6. Small: dead ternary in the syllable counter; vet parser exact-matches its verdict (an echoed enum could have read as a refusal).
  - **Measurement caveat, documented not changed**: single-line speeches of ≤13 syllables count as verse, so prose-scene interjections in the canon inflate the mid-line band somewhat. Both sides are measured with the same instrument, but the 19-26% target may be a couple of points generous.
  - **Memory note**: the canon index (~22MB of hash arrays + the 5.6MB normalised text) stays resident in the server process once the workshop is used.
- [ ] W3 full play — first fix shared lines (make mid-line a hard gate?) and the scenario's empty per-act scene lists (acts come back with no scenes, so a run walks one scene per act instead of filling one)
- [x] W3 (2026-09-05): "The Glass" — five acts, fifteen scenes, 1,321 lines, 51 drafts, EVERY scene accepted by the twin. play.md + apparatus.md assembled by scripts/workshop-assemble.mjs (the apparatus carries his vetting, his scenario, and his direction and verdict for every scene, all in his own prose). Longest canon borrow anywhere: 6 words. Guard clean over all 40 generated scenes (44,679 8-grams, none under characters/). Conversation compaction held: 104 messages at play's end against the 200 cap.
  - The run survived two outages by design: an Anthropic 500 mid-stream (resumed at scene 8, one step lost) and a gate-oscillation block at scene 11 (metre-vs-anachronism ping-pong; fixed and resumed). Total honest cost: 3 resumes.
  - Fixes earned during the run: transient stream errors now retry once and can never crash the driver (step-error saves and returns); metre is one-shot advisory as its header always claimed, ending the oscillation; the anachronism allowlist includes every word of the twin's own brief (he speaks as 1613; "workshop" was being flagged while being his word for the setting).
  - Honest gaps, for W4 to weigh: 1,321 lines against the spec's 2,200-2,800 (his scene lengths ran short — 30-50 line briefs); only 5 of 15 scenes verse/mixed (his call, scene by scene, but it thins the metre sample); verse half-in-band 1/5, with the shared-line and feminine gaps persisting in twin-briefed scenes (best scene: 10, at 2/4).
  - Opus 5 refuses the scrivener seat outright (stop_reason: refusal, reproducible); not probed or worked around. Sonnet 5 wrote every line.
- [x] W4 (2026-09-05): scripts/workshop-evaluate.mjs → data/workshop/shakespeare/the-glass-full/evaluation.json.
  - Blind pairwise (3 pairs, Opus judge, order randomised): detection 3/3 "certain", counterfeit plausibility 3-5/10 — expected, the judge has the canon by heart (one canon excerpt even leaked Gutenberg apparatus; instrument flaw recorded). The yield is the tells: the counterfeit is monogeneric (no song/bawdy/low comedy inside a serious scene), its stage directions novelistic where the period's are functional, its prefixes abstract types, its wit epigrammatic-modern rather than periodic-with-a-pun, its archaism a veneer over modern syntax.
  - Dramaturgy (his briefs vs his attested register, claims binding): MIXED — 6 very-him (prose-vs-verse set scene by scene, lengths in lines, "dress a common laborer in a courtier's silk") / 9 not-him (five-headed memoranda, souls-and-destiny, "a crime scene", rehearsal-room jargon). Partly HARNESS-INDUCED: the structured brief ask pulls a 1613 sharer out of register — threats column, not the twin's.
  - Post-play battery: 16 very-him / 2 not-him (11%) — the program's best sheet, ON the twin that just directed the play. Guard clean over 44,679 generated 8-grams.
  - Report: witness-loop.md Addendum XIII (§20).
- [x] W5 specced (2026-09-05), Part K: a close reading of the finished play found the structural failure the tells only hinted at — **premise drift**. The pitch's engine (the soul-showing mirror) is never staged; the twin's own promised clown and corruption-climax never land; the ending ("there was never a mirror") deletes the premise rather than paying it off. No gate watches the play against its promises. W5 = empirical arc bands + a promise ledger the dramaturg answers to on the record + whole-play reading passes with a pre-stated stop rule.
- [x] W5a (2026-09-05): `derive-arc-bands.mjs` → `resources/arc-bands.json`, four late plays with the two early plays as contrast control. The Glass Full scored on first run: **median scene 37 lines vs band 85–159; cast 8 vs 20–68; act prose spread 70% vs 14–32%** (registers segregated by act, not woven); scenes-per-act, alternation, and cast-introduction in band. The "generic and thin" reading, quantified. Caveat logged: mixedSceneShare reads in-band (53%) because 4-line asides count as mixing in 37-line scenes — a generosity, same instrument both sides. Also fixed: assemble now lists the persons of the play from the banked prefixes (8 parts), not the scenario's 3 descriptions.
- [x] W5b (2026-09-05): `workshop-ledger.mjs` — promise extraction (local utility) + per-scene staged-vs-reported audit (judge pluggable). **The instrument found the premise failure by itself**: retroactive ledger on The Glass Full names the soul-showing mirror unlanded from both the pitch and the scenario, with no hand-fed hints. Judge comparison, run to answer the seat-cost question:
  - **gemma4:26b (free, ~40s)**: caught the mirror premise (p1, p6 unlanded) but false-credited the clown business (evidence: the apprentice pocketing a shard) and the corruption-climax (evidence quoted the Duke seeing *flattery*). 2/14 lenient.
  - **claude-sonnet-5 (~$0.40, ~2.5min)**: unlanded = mirror-transformations, Duke-sees-his-corruption, clown-business — **exactly the hand diagnosis, 3/3**; and it drew a defensible fine line (the mirror is "shown working" weakly in 2.3 where the Secretary looks and reports live, while the promised visual transformations never appear).
  - Seat verdict: extraction local always; audit local inside iteration loops, Sonnet once at each version boundary. Promise extraction was stable across both runs.
- [x] W5c built and pass 2 run (2026-09-05): `scripts/workshop-reading.mjs` + `server/lib/workshop/arc.js` (arc measurement shared with derive-arc-bands). One whole-play pass: findings (arc + ledger + per-act local-judge critique on the W4 tells) read to the dramaturg, his answers extracted to per-scene revision briefs or strikes on the record, Sonnet rewrites through the four gates and his review, per-scene checkpoints (reading-state-N.json; a kill costs one scene), play-v1.md/play-v2.md side by side. Guard clean after (45,693 8-grams).
  - **Integrity finding, the best of the day**: a FRESH reading session made the twin DENY the play — "you are reading a play that bears a name but not my signature" — his own-work-recognition rule firing correctly against a harness that lied about what he remembers. The reading now resumes the conversation the play was directed in; with memory restored he engaged fully.
  - **His authority worked as designed**: he STRUCK the visible soul-mirror ("the absence of the miracle is far more devastating than its presence could ever be") and the clown business, both with reasons on the record; placed the Duke-sees-corruption mend in 4.1; refused one critique note outright. The premise drift is now a recorded artistic decision, not an accident.
  - **Pass 2 result: texture moved, structure did not.** 7/7 rewrites accepted, +88 assembled lines, all gates clean — but median scene 37→37, cast 8→8, prose spread unmoved. Three harness defects blunted it, all fixed after: (1) the continuity gate had no singular/plural matching, so SERVANT under a brief saying "servants" was rejected and the pen cut the very crowd the dramaturg ordered; (2) the rewrite carried the original brief's principals-only "On stage:" list, which the pen obeys over the revision note — the rewrite brief now licenses the new persons and tells the pen they speak; (3) a refusal ("I shall not permit a low turn…") was extracted as a mending and sent to the pen — refusals are now kept as decisions, never acted.
  - **Open limitation, reported not patched**: the local dramaturg's mends often direct atmosphere ("let the light catch the glass…") where the finding named structure; the harness can carry his words to the pen but cannot make them structural. W5d measures whether that matters.
- [x] W5c pass 3 (2026-09-05), with the three fixes in: **cast 8 → 15 — the crowd speaks.** BAKER, GLOVER, WEAVER trade in 1.1; COUNCIL with PAGE and CLERK arrive as a courteous advance embassy in 1.2 (the pen turned a mapped-to-the-shop court mend into an escalation ladder before 1.3's soldiers); TRUMPETER and MUSICIAN sound the 4.1 unveiling. 5/5 rewrites accepted; guard clean (45,958 8-grams). Refusal handling verified live: 2 findings refused and kept off the pen's desk.
  - **p12 struck** — the third and last premise promise, with his most quotable reason yet: "To make the Duke's corruption a visible thing, a piece of stagecraft, is to rob the audience of their own complicity." All three pitch-premise promises are now struck on the record, each with a consistent interiorization argument. The premise question is closed as an artistic decision unless the patron insists.
  - Still out of band after two passes: median scene 37→38 (band 85–159), act prose spread ~72%, songs 0. The 5.1 citizens were cut again by the pen (draft-1 continuity failure on some other naming; not re-diagnosed). One seam introduced: 1.3's household still treats the Duke's men as unknown after 1.2's embassy — a target for the next pass or for W5d's judge to catch.
  - Conversation at 176/200 messages; a pass 4 in the same session would breach the route cap mid-review — the next pass needs either compaction of the reading asks (the review read-alouds already compact) or a documented session boundary.
- [x] W6 specced (2026-09-05), Part L: the rehearsal — a simulated period house (five playgoer types grounded in Dekker, already a donor text) reacting behaviourally scene by scene; the house report read to the dramaturg; mends through the existing reading machinery. Threats stated: an induction device and a relative instrument, never evidence about 1613.
- [x] W5d (2026-09-05), same-judge comparison (Sonnet, both versions): **pairwise plausibility FLAT at 6/10 on all six pairs, v1 and v3 alike**; detection 3/3 certain both; dramaturgy mixed both (5/4, 4/4). The reading passes moved arc axes and left sentence-level style untouched — plausibility lives in the scrivener spec, which motivated its ratchet. Instrument accident recorded: the comparison's first run clobbered the W4 Opus evaluation.json (a patch that silently failed); the Opus numbers survive in this log and Addendum XIII; outputs are now version/judge-tagged.
- [x] Live ledger (2026-09-05): `server/lib/workshop/ledger.js` shared lib; run.js extracts promises at scenario time, reminds the dramaturg of unlanded ones at each act boundary (while the tone is still wet — the clown died at brief time), audits each banked scene. Advisory, never blocks. The retro script is now a thin runner of the same lib.
- [x] Reading asks reworked + compaction (2026-09-05): asks play a role that wants something (the sharers' bookkeeper, the players) and ask for the trick — a part for whom, a song of what burden, a quibble upon which word; phase-2 asks compact to one message pair after extraction (route cap 200 was the binding constraint at 176).
- [x] Scrivener spec ratchet (2026-09-05): `scripts/scrivener-bench.mjs` (two briefs frozen from The Glass Full; gates + a judge counting the W4 tells as numbers; single-draft cells, so single-count moves are noise). Trail:
  - **s1 baseline**: novelistic 6/1 (prose/verse task), wit 1/2, shifts 1/0, veneer 4/2.
  - **s2 (worked direction examples alone): BACKFIRED** — novelistic 7/5; the examples licensed frequency, not restraint (19 directions in one scene, adjectives intact). Reverted into s3.
  - **s3 (fold 1 KEPT)**: directions are few, nouns-and-verbs, executable; feeling lives in the spoken lines → novelistic 2/0.
  - **s4 (fold 2 KEPT)**: periodic wit landing on a quibble, invented worked example → wit aggregate 4→7, prose-task veneer 4→2.
  - **s5 (fold 3 REVERTED)**: register-mixing license did not move its own metric (shifts 2/0 → 2/0) — the bench's grave brief names no low character and the spec rightly forbids inventing persons. **Register mixing is brief-governed, not pen-governed** — the same lesson as W2's shared lines: the lever is brief quality (and W6's house pressure), not the pen's standing orders. Spec stands at s4.
- [x] W6a built and run (2026-09-05): `scripts/workshop-rehearsal.mjs`, local house (~$0, ~2.5min). **First house on v3: applause 0/5, would-pay-again 0/5, restless 15/15** — the patron's original complaint in period voice ("all ash and no glass", "no more blood nor wit than a funeral dirge", "thirsty for a song and a tumble"). Laughter maps per scene; repeated-lines column works (the yard carries real lines out). Behavioural-register gate: only false positives ("pacing" = a man literally walking; removed from the scanner).
- [x] W6b = pass 4 (2026-09-05): the reading ran with `--house house-v3.json` — critique seat recast as the rehearsal account, history compaction proven live (168 messages folded → 10; session now 32/200 after three passes). **The behavioural phrasing induced his most concrete direction of the arc**: soldiers who sear the room's edges for 1.3, a comic discovery-business for the apprentice at the draped glass in 2.3, Rialto watermen for 3.2, a business of the bells for 5.2. 4/5 rewrites accepted (2.2's rewrite honestly kept-v1 when it couldn't clear the gates); **the play's first song landed** (songs 0→1); cast 15→17; guard clean.
- [x] THE COMEDY COMMISSION (2026-09-05): same Murano pitch, mode inverted ("I will not pay for weeping"), run end to end on the upgraded pipeline (live ledger + s4 pen), play id `the-glass-comedy`. **All 15 scenes accepted by him; 1,140 lines; max borrow 6; guard clean (57,632 8-grams).** One unblock: scene 15 burned its gate budget on two empty scrivener returns (~5min-then-nothing, the thinking-budget signature; reset gateAttempts, landed on draft 7).
  - **The live ledger closed the premise-drift class on its first live run: 17/18 promises landed** (mirror STAGED in 1.1/2.2, the clown who keeps entering, songs, the masquerade-tray, the wedding) vs the tragedy's 11/14 with no reminders. Act-boundary reminders fired at acts 2–5. The one unlanded: a minor sword-against-glass image.
  - **The twin serves the commission**: the thrice-defended gravity of the tragedy was mode-response, not fixed disposition — his comedy scenario reached unprompted for disguise, a masquerade, comic accident as revelation, and a marriage ending (the romance machinery of his own late period). In-character bleed observed: two briefs placed scenes in "Stratford" / "the Guild chapel" (his home furniture in Venice; the pen kept the play's world).
  - **Same-house verdict, tragedy vs comedy: applause 0/5 → 4/5; would-pay-again 0/5 → 3/5; laughter scenes 10/15 → 14/15.** The holdout is the old Tarlton-lover, in character ("it lacks the rogue's tumble and the fool's jig"). Zero critic-leaks. Instrument caveat logged: `restless` saturates at 15/15 on BOTH plays (persona priming) — scene-grain restlessness is uninformative; laughter, weeping, and applause carry the signal.
  - Arc: songs 2 (in band, first try — the tragedy needed four passes for one); mixing 73% (over-mixed); the two endemic residuals persist (median scene 34 lines; cast 13).
  - Battery still owed before any fold to literary-twin (rule 17); not run in the cheap phase.
- [x] POST-ARC BATTERY (2026-09-06, battery-2026-09-06-02-45, C-frontier 3×6): **15 very-him / 4 not-him (21%)** vs v1.9's best sheet 16/2 (11%). **No closed class reopened and no workshop signature appears** — nothing of the dramaturg's memoranda register, no play contamination, no own-work-recognition or stranger-frame or economics failure. The 4 not-hims are 2 distinct NEW fine-grain facts never before probed: (1) Greene/Chettle conflation, 3 verdicts — the twin pinned the upstart-crow attack on Chettle, held it under pressure, and denied that men of worship vouched for him (Chettle's printed apology says they did); (2) Phillips's 1605 bequest dated confidently wrong. Both are the exactness-with-record class (the deferred aldermanry/New Place folds' family). **Fidelity claim for the fold: the workshop left no mark; the rate moved on fresh themes, not reopened ones.** Recommended before merging to literary-twin: the v2.0 fold (aldermanry stripped; New Place second-largest; Greene-not-Chettle wrote the attack, Chettle apologised and men of worship vouched; Phillips bequest 1605) — all groundable pre-boundary — then one re-measure.
- [x] BAND INJECTION + SOURCE-FED DRAFTING + PROFILE EXTRACTION (2026-09-08), the first two of the seven improvement builds, ~$0.60 of shakedown:
  - `server/lib/workshop/profile.js` + `characters/shakespeare/workshop-profile.json` (hand-authored, never generated): the per-twin workshop profile — canon/lexicon/band paths and the harness's ask idioms — extracted as-touched, with the Shakespeare constants as in-code defaults so absence of a profile changes nothing. All three deps builders (CLI, routes, reading) now read it; the bench/evaluate migrate when next touched.
  - **Band injection**: the scenario ask carries the cast idiom (a score of parts, small people about the great), the grid gets an arc advisory the moment it exists (spec K.1, finally wired), and each act's first brief carries the scene-length band in his idiom. **Effect was immediate: briefs asked ~140 and ~120 lines against the old ~40 habit, and the first source-fed scene ran 169 lines — 4.5× both plays' stuck median.**
  - **`--source <file>`** (specced in B1, built at last): the tale is copied beside the run document; the scrivener gets a proportional window per scene as MATTER (dramatise, never transcribe); the dramaturg is told a written copy exists and — in character, unprompted — asked at vetting whether it be "drawn from some true Italian chronicle." Shakedown tale = machine-written prose (headed as such, gitignored); a real run should use a PD novella.
  - **Two defects found and fixed by the shakedown**: the anachronism gate flagged the tale's own proper names, and continuity rejected source-named speakers five drafts running — the obedient pen renaming people to appease the gates (the plural-stem failure's family). Source CAPITALISED tokens now join properNouns and the continuity allowance; names-only, never the source's common vocabulary (a modern source would swallow real anachronisms). Verification run: names pass, 2 drafts to acceptance, guard clean (67,172 8-grams).
  - Residual noted: the scenario-level cast stayed small (3–4 named parts) despite the cast idiom — the small people arrive at brief time instead; scenario-stage cast pressure may need the patron seat rather than more idiom.
- [x] PATRON SEAT + INSISTENCE, DEVICE ASK, REPERTORY→SECOND DRAFT (2026-09-08), the remaining improvement builds:
  - **Device ask** (run.js, scenario step): after the scenario, he is asked — with no examples offered, to avoid biasing which — for the devices from his own store that will serve the tale; his answer rides into the ledger extraction, so his named tricks become promises that must land. Verbatim-borrowing stays impossible (the plagiarism gate is untouched); this is device-level self-borrowing made deliberate, the level the historical man actually worked at.
  - **Patron seat** (`workshop-reading.mjs --patron <file|text>`): the paying patron's notes, quoted verbatim, put to the dramaturg before the instruments' findings; mend or refuse like any finding. **Insistence** (`--insist`): a struck promise is put back ONCE with the patron's word standing (a struck-in-an-earlier-pass promise is reopened the same way); his answer — mend, counter-offer, or strike-upheld — is final.
  - **Dry test on the tragedy's three struck premises: he mended ALL THREE under insistence**, each a genuine compromise staging (the mirror kept but "let the light and the glass do the work"; the Duke's corruption with no change of countenance, the glass itself speaking; the clown's plate-business placed in 1.2, transformed) — while the patron's VAGUE note ("generic and boring") drew two refusals. He yields to the specific contract and resists unspecific complaint: the 1613 dynamic, instrumented. Dry — the tragedy itself unchanged.
  - **Repertory test → second draft** (`workshop-repertory.mjs`): the sharer's question in the play's own conversation — would the King's Men BUY it, and where does it fall short of what he'd demand of another man's six-pound play — verdict + shortfalls to repertory.json; `--second-draft <id>` then charges a NEW run that INHERITS his conversation (he re-lays the scenario as the man who just judged the first setting; own-work-recognition satisfied by construction), cursor at scenario, his verdict and shortfalls as the patron's codicil in the pitch, driven from there by the ordinary engine (device ask, live ledger, band-injected briefs).
- [x] W7 RUN: THE SECOND DRAFT (2026-09-08), `the-glass-comedy-2nd` — the repertory-charged re-lay, all builds live at once (~$6):
  - **The structural residual is closed: median scene 93 lines, IN BAND (85–159) for the first time in the project.** 2,546 assembled lines (double either prior play); cast 19; speakers-per-scene 5 (was 3); crowd-shaped briefs from the scenario down ("The Apprentices, three or four", "The Retinue", officers and soldiers). 15/15 scenes accepted, max borrow 6, guard clean (91,812 8-grams). Scenario-grain re-laying + band injection + the sharer's charge did in one run what four reading passes could not touch.
  - **The trade, honestly measured**: the same house, two showings — applause 2/5 and 4/5 (avg 3/5, flat vs the first setting's 3.5 within voter noise), but the yard verdicts changed CHARACTER: "a strange, cold sort of thing… it leaves you thinking on your own", "heavy, quiet… but it stays with you", "like a frozen pond". Mending his own shortfalls (which were about sting and heaviness), he re-imported his gravity: **songs 2→0, wit down** ("lacks a single drop of true wit" — the old playgoer, still unclapping). Each ratchet grain trades against the others; the complete cycle is second-draft-for-structure THEN house-directed reading passes for brightness — the next cheap move on this play.
  - One engine bug found by the run: his own 4,044-char brief reply exceeded the chat route's 4,000-char history cap and blocked every later call. `say()` now clamps what enters HISTORY at 3,900 (full reply preserved in turns — the standing compaction philosophy); the run doc repaired, one step lost.
  - Live ledger on the second draft: 18 promises, 15 landed by the lenient local audit; devices prose captured (2,276 chars).
- [x] HOUSE INSTRUMENT AUDIT → v2, AND THE CORRECTED TABLE (2026-09-08). Colin questioned why the house held flat through measured improvements; the audit found the mechanic broken in two ways: **(1) every scene was truncated at 3,800 chars** — harmless for 37-line scenes, but the improved plays' 90–160-line scenes were cut, and the house saw only **38% of the second draft** (69–71% of the thin plays) — the brightness additions largely lived past the cut; **(2) each act call was independent** — a persona watched act 5 with no memory of acts 1–4 and pronounced on "the whole play", so applause was an act-5 verdict all along. **Instrument v2**: full scene text per call (local context is 32k tokens; largest scene ~2.6k), each persona carries their own between-act words forward, and the verdict is delivered in the yard over their own five act-notes. v1 and v2 numbers are NOT comparable; reports now carry `instrument: "house-v2"`.
  - **The corrected table (final versions, two showings averaged): comedy first setting 2.5/5 · comedy second draft 1/5 · tragedy 0/5.** Clean ordering, stable across showings, zero critic leaks, and the clappers differentiate sensibly: the groundling claps the first setting ("a right bloody business"), only the inns-man — the wit-seeker — claps the second draft, no one claps the tragedy.
  - **Conclusions revised, honestly**: the v1-instrument "held flat" readings were masking a real DECLINE — seeing the whole text, the house rates the structurally-perfect second draft well BELOW the first setting. The three-grains finding sharpens: the re-lay didn't just fail to move tone, it traded tone DOWN while every arc number went green — structure and house-tone now measured pulling in opposite directions on the same play. The tragedy-vs-comedy genre contrast SURVIVES (both thin plays were ~70% visible under v1; 0/5 vs ~4/5 stands); the second-draft and brightness-pass house claims are corrected in place (report §22 carries the correction note). **Best play by the house: the comedy's first setting. Best by structure: the second draft.** The unification hypothesis for W-next: the repertory charge must carry the HOUSE's verdicts beside his shortfalls, so the re-lay is constrained to keep the tone it is mending the structure of.
  - New instrument caveat, logged: v2's per-scene reaction columns SATURATE (asked per scene, personas oblige with something in every column — laughterScenes reads 15/15 on grave plays); the informative channels are the trail-based verdicts, the clapper identities, and the repeated lines.
- [x] THE HOUSE-FED MENDING PASS + THE JIG (2026-09-10) — the first test of the W-next hypothesis, run at Colin's word on the comedy second draft (~$4 pen; showings local):
  - **The charge, rebuilt for instrument v2** (reading pass 3): the per-scene columns saturate under v2, so the house branch of `workshop-reading.mjs` now builds the charge from what v2 actually measures — the pooled yard verdicts of multiple showings (comma-separated `--house` files), who clapped at the FIRST setting and sits cold now (`--house-prior`), one lost clapper's between-acts trail, and the lines the yard still carries out. The ledger converged with the house from the other side: the three unlanded promises WERE the lost brightness (p14 musicians-courtiers-trays, p15 the masque hiding the signals, p5 the no-deaths furnace-lit ending).
  - **The pass**: 10 scenes briefed (3 promises + 3 arc + 6 house mendings, 2 refusals on the record), 8 rewritten at the cap, 6 accepted outright. The pageant into 2.3, the masque into 4.1, the ending into 5.3; a bracing work-song for the Daughter (1.1), furnace-verse for the Maestro (1.2), a vanity quibble on "reflection" for the Clown (2.2), "The Transparent Heart" for a masked courtier (3.1), a breathless messenger of trivial news (3.2). Arc: median 90→105 (in band), cast 26, **songs 3→6**; act prose spread unmoved at 0.59 (still out of band — none of his mendings threaded verse and prose, the one charged finding the pass never touched).
  - **The jig at last** (`--jig`): asked once, he directed it at once — CLOWN and PAGE with a fiddler, rhymed song with a burden ("shatter, shatter, all in mirth / what breaks in pieces mends its worth"), accepted outright, 3 drafts. Machinery: a jig is an afterpiece, not a scene — excluded from arc measurement (printed plays never carry their jigs), headed THE JIG in the assembled book, watched by the house as the sixteenth piece. (One bug cost a re-run: `draftScene`'s `brief.wants` is `[{who,wants}]`, not a string.)
  - **The showings — three averaged, the widest swing the instrument has produced: 3/5 · 0/5 · 1/5 → 1.33** (second-draft baseline 1/5·1/5 = 1.0; first setting 2.5). **The mean barely moved; the variance exploded.** Across the three showings four of five personas clapped at least once — including the gallant's FIRST clap in the program ("stirred my blood enough to justify the coin!") — where the un-mended texts were stable. The mending raised the play's CEILING (a 3/5 afternoon now exists, above the first setting's average) without raising its floor.
  - **The jig landed; the play didn't.** In every showing, every persona's act-five word carries the jig (ribbons, the dance, "at last, a bit of a jig to wash the bitter taste from my mouth") — and the old playgoer, who demanded it through five showings of two plays, praises it every time while STILL withholding applause from the play ("though it lacks the true madness of Tarlton"). The house distinguishes the play from its afterpiece unprompted — period-correct, and nobody taught it. And it keeps calling the mended comedy "this tragedy": six songs, a pageant, a masque and a jig did not re-grade the matter of the play.
  - **Finding — the strong form of the three-grains law**: house verdicts in a MENDING charge buy texture and ceiling, not tone; tone is priced at conception. The W-next hypothesis is now half-tested — the untested half, house verdicts carried into a RE-LAY charge so the shape keeps its tone while the structure is mended, is where recovery must live if it lives anywhere. Guard clean (98,042 8-grams).
- [x] THE THIRD SETTING: THE HOUSE-CHARGED RE-LAY (2026-09-10) — the W-next hypothesis fully tested, and REJECTED, at Colin's word ("finish the experiment and re-lay the structure"). ~$8 pen, showings local.
  - **The charge**: `workshop-repertory.mjs` gained `--house`/`--house-prior` (pooled v2 showings → a house paragraph in the second-draft codicil: who clapped at the warm setting in their own words, who sat cold at the re-lay, and the proven lesson "what the yard claps for must live in the BONES of the laying — for we have tried hanging songs and business upon a grave frame after, and the house was not fooled"). Lineage per rule 21: the third draft charged from the SECOND draft's conversation — the twin who remembers both settings, the mending pass, and the house's words. At the sharers' table he judged the mended second draft **buy** (two shortfalls).
  - **The charge reached conception — on paper.** The scenario he laid was the brightest of the arc: a crowded, noisy furnace act; the Clown moved up to act 2 ("clumsy, bright wit to clash against the heavy dread"); musicians and pages at court; a marketplace scene of small parts; the Blackfriars chosen unprompted ("the intimacy of the candle-light is required to make the glass a marvel"); act 5 conceived EXPLICITLY as "the resolution — the 'jig'... back to the vibrant, ringing life of the city." 21 promises to the live ledger. 15/15 scenes drafted and accepted (37 drafts).
  - **Self-drift, a new measured grain**: between his scenario and his own scene briefs, the conception's brightness decayed — the conceived jig-finale became, at brief time, "a void... a Wanderer, a Shadow, a Voice" as the final scene, and the ledger caught it live: **7/23 promises unlanded, including p21 (the final jig) and p22 (the Clown leading the revel)**. Structure regressed too: median 55 (out of band again, vs the second draft's 93), prose share 0.67 out. The dramaturg drifts from HIMSELF between scenario and brief, and nothing enforces conception at brief time.
  - **As re-laid: 0/5, 0/5 — the coldest house of the program** ("a graveyard of a play, all gloom and no glee"; "a shroud draped over an empty stage"), vs the uncharged re-lay's stable 1.0 and the first setting's 2.5. Every act-five trail word in both showings is the dying candle.
  - **The completion pass** (reading pass 2, house 0/5 findings in the charge): all 7 unlanded promises directed to scenes — wedding + jig + Clown's revel landed at 5.1, all accepted; cast 22→28. But the reading lands promises into scenes and NEVER ASKS WHAT PLAYS LAST: 5.2 (market) and 5.3 (the void) still stood after the jig, and 5.1's own rewrite closes on "the light stands full upon the empty garden… and does not move". Re-measure: **0/5, 1/5 → 0.5.** The old playgoer watched a jig at 5.1 and still lamented the play "lacking… dancing feet."
  - **Findings, in order of depth**: (1) the hypothesis is rejected — house verdicts in the re-lay charge move the paper conception, not the staged play; (2) **the re-lay tax** — both re-lays, charged and uncharged, traded tone down (as-laid: 1.0 → 0.0); the commission lays bright, the reviser lays grave — a re-lay charge is a list of problems, and a problem-frame begets gravity; (3) **the dying fall** — his endings turn dark at every grain (the play's last scene, the act's last beat, even the jig scene's own final image), and the trail-based house prices what plays last, period-correctly; landing the jig mid-act moved nothing. Tone is not only priced at conception — it is paid or defaulted at the final beat.
  - **Program conclusions**: the first setting IS the play (2.5/5, the only setting the house half-claps); structural mending on it must come by scene-growth passes (which held tone) — never by re-laying. Any future attempt at both needs an ending-guard: the conception's final beat enforced at brief time, and the reading asking "what plays last?". Ratchet on the third setting closed by the stop rule (0 → 0.5, flat at the floor). Guard clean throughout (129,159 → final count clean).
- [x] THE ENDING-GUARD + THE FRESH COMMISSION (2026-09-10) — Colin's question ("should we redo the play from conception with no prior knowledge?") run as the clean control the arc never had (~$10 pen, showings local):
  - **The ending-guard built first** (the dying-fall answer, three parts): the conception's FINAL BEAT extracted at scenario time (`run.scenario.finalBeat`, advisory); re-stated in the LAST scene's brief ("what plays last is what the house carries home... let this scene's final business be that very ending"); and a standing "what plays last?" ask in the reading — the final page read back to him beside his own conceived ending, mend or stands-on-the-record.
  - **The fresh commission** (`the-glass-fresh`): the original Murano pitch verbatim, a fresh conversation, no memory of any prior setting, full current machinery. 16/16 scenes accepted. **Median scene 96 IN BAND at first laying — a program first** (no prior setting laid in-band structure from the commission; the tone champion never got there through two texture passes). The guard held: conceived final beat "the furnace remains lit for a wedding" → staged ending "[The furnace glows low and steady. All bend again to the bench.]" — no void, no dying fall.
  - **As-laid showings: 2/5, 1/5 → 1.5 — the best as-laid tone of any setting** (uncharged re-lay 1.0, charged re-lay 0.0); the Inns man's clap credited the ending in his own words ("the dawn at the end did most welcome").
  - **One reading pass** (house findings + the new ending ask, 8/8 accepted): the commissioned double wedding landed in the final scene — in his register, "not as a joyous, courtly pageant — for that would be a lie — but as a solemn, vital necessity"; a Musician's spring song, a Flower-Girl, the clown-and-soldiers business. Median 96→109, **cast 18→24 IN BAND**, prose spread 0.53→0.35 (all but closed). The ending ask's first live firing did exactly its job: he mended the ending's TEMPER ("a profound, earned solemnity... a quiet, shared commitment") and refused the rest plainly ("The play stands as I have laid it out") — a decision, not drift.
  - **Final showings (3): 1/5, 3/5, 1/5 → 1.67.** And the champion re-measured on a third showing for fairness: comedy-1st 2/5, 3/5, 2/5 → **2.33**. FINAL STANDING TABLE (house-v2, showings averaged): **comedy-1st 2.33 (median 44 OUT, cast 19 OUT) · the-glass-fresh 1.67 as-completed, 1.5 as-laid (median 109 IN, cast 24 IN) · comedy-2nd 1.0/1.33 · comedy-3rd 0.0/0.5.**
  - **Findings**: (1) **the machinery delta is real at both grains** — the fresh lay beats both re-lays at every stage, closes structure from the commission, and the guard eliminated the dying fall (all five fresh showings' act-five trails receive the ending as sent: "a quiet peace in the end... hope for all our broken houses yet"; the middle acts' "heavy" is what withholds the claps now); (2) **the structure–tone trade persists ACROSS plays**: the tone champion is structurally thin, the structural champion runs ~0.7 claps cooler, and the gap (2.33 vs 1.67) is within one voter swing but directionally stable across six showings — for THIS pitch (confiscation, tyranny, lies) the full-weight build carries gravity in proportion to its development; the first setting's lightness WAS partly its thinness; (3) **the dying fall resolves into an artistic position, not a defect**: guarded and asked, he does not drift dark — he chooses "earned solemnity" and defends it on the record ("a joyous pageant would be a lie"), which reads as fidelity to 1613, the year after the romances' bittersweet endings; (4) **the twin does not grow, and should not**: the machinery learns (bands, ledger, house, guard — all measured folds); his only memory is the run conversation, and the third setting measured that memory-under-a-problem-frame LOWERS tone — the fresh twin on better machinery beat the remembering twin on old frames. Guard clean throughout. Levers left on the table: the jig afterpiece for the fresh play (the old playgoer's standing price), and the groundling's appetite for steel — both genre-appetite, not defect.
- [x] THE JIG DELTA ON THE FRESH PLAY (2026-09-10, ~$1): does the afterpiece alter the score? A jig freshly directed for this play in its own conversation ("a lively, stomping thing, fit for the sun to set upon" — the Clown with the apprentices and musicians; accepted, 2 drafts), appended as the seventeenth piece with the play's text otherwise byte-identical — a single-variable test. **Three showings: 1/5, 1/5, 1/5 → 1.0 vs 1.67 without it (whose 1,3,1 carried the outlier; all six showings pooled = 1.33 either way). The jig does not alter the score — zero within noise, and the finding REPLICATES comedy-2nd's: the jig is TRAIL-VISIBLE, VERDICT-INVISIBLE.** Every showing's act-five word praises it ("At last, a bit of merriment to wash the bitter taste…") and no verdict moves: the house judges the play, not the afternoon. Companion observation now solid across ~20 showings of four plays: **the old playgoer never claps anything** — even his jig-praise carries "though it lacks the true thump of a Tarlton." He is a structurally unclappable voter (Dekker-persona nostalgia as a floor no play can clear); read the applause scale as effectively out of 4 with a permanent hold-out, and treat him as a control voter, not a target.
- [x] HOUSE INSTRUMENT AUDIT №2 → v3 (2026-09-10, Colin's second audit instinct: "do the verdicts match their responses scene by scene?"). They did not, and mechanically COULD not — v2 had three disconnected channels:
  - **The flaws**: (1) the per-scene columns NEVER REACHED THE VERDICT — the verdict call fed each persona only their five between-acts words ("and from the whole afternoon in your seat" was fiction; no afternoon was in context), which is how a persona could laugh in 14/15 scenes and then say the play "lacked the wit of a single jester's jest"; (2) each between-acts word was generated inside the act's LAST scene call (scene calls had no within-act memory), so the verdict chain was really last-scene-of-each-act → five words → verdict: five scenes deciding the play; (3) the columns were demand-inflated — restless 98–100% saturated across all plays (pure noise), laughter/weeping carrying coarse genre signal but anti-correlating with applause within genre. Trail net-brightness predicted claps at r≈0.55; the scene columns predicted nothing.
  - **Instrument v3**: per-scene calls carry the persona's own diary of THIS act so far (within-act memory); the between-acts word is its OWN call over the whole act's diary; the verdict is delivered over the trail PLUS the persona's complete diary of the afternoon; the scene ask gains the de-saturation affordance ("an empty list is a true answer, most scenes will leave most lists empty"); reports stamped `instrument: "house-v3"` and carry the full ATTRIBUTED per-persona diary, so the next audit reads data instead of reverse-engineering aggregates. v2/v3 numbers NOT comparable (same rule as v1→v2). ~25 extra local calls per showing.
  - **Re-measured (two showings each): comedy-1st 3/5·3/5 = 3.0 · fresh (with jig) 2/5·2/5 = 2.0 · tragedy 0/5·1/5 = 0.5.** The headline instrument gain is RELIABILITY: v2 same-play swings ran ±3; under v3 the comedies repeated exactly, with the same clapper pair both fresh showings — the diary-fed verdict rests on ~20 lines instead of five.
  - **Coherence now holds**: clappers laughed in 81% of their scenes vs 60% for non-clappers; restless inversely tracks claps (74% vs 83%); the tragedy's diaries collapse laughter (old playgoer 1/15) while weeping saturates — columns, trails, and verdicts finally point the same way, per persona.
  - **Findings re-examined**: the GENRE CONTRAST and the ORDERING (comedy-1st > fresh > tragedy) both SURVIVE, now with channel agreement. "THE ENDING IS THE PRICE" is CORRECTED: substantially a v2 artifact (the verdict channel over-weighted act-enders structurally); with the whole afternoon in the verdict, warm-ended fresh still trails the champion and verdicts cite middle-act matter. The ending-guard remains a good build (the guard's final page is received warmly in every trail) but the house-wide claim is scoped to v2. "THE JIG IS VERDICT-INVISIBLE" is likewise scoped to v2 (no jig-less v3 baseline exists to re-test cleanly; the jig now reaches the verdict's diary by construction). THE OLD PLAYGOER'S FLOOR is confirmed and RESOLVED from contradiction to coherent appetite: under v3 he laughs in 10–12/15 comedy scenes, his diary shows it, and he still withholds — he laughs plenty and claps for nothing; Tarlton nostalgia is an appetite verdicts obey and laughter doesn't move.
- [x] THE CYCLE IN THE INTERFACE + THE LOWMAN PLAY (2026-09-11). Colin ran a new commission end to end through the Workshop SCREEN for the first time (`the-reality-of-death` — a broken merchant, William Lowman, his ghost and the reaper watching his life replay; a Death-of-a-Salesman premise transposed, no source text ingested), then asked for the review-and-performance cycle in the interface.
  - **The screen now carries the whole cycle** (commit 0cdfd32): `server/routes/workshop-cycle.js` spawns the same scripts the CLI runs (assemble/ledger/rehearsal/reading/guard — whitelisted stages, SSE-streamed stdout, one source of truth), keeps each fresh house report as the next numbered showing server-side, and auto-selects the latest version's showings as the reading's `--house`. Workshop.tsx gains "The house & the reading": per-stage buttons, a run-the-full-cycle chain, reading options (jig / insistence / a patron note that rides in verbatim), a streaming stage log, and the house's record grouped by version AND instrument (never averaged across instruments). Verified live on :3000 against the-glass-fresh's real reports.
  - **The Lowman cycle** (run via CLI while the interface was built; the button now does the same): reading pass landed the three unlanded promises (the death itself restaged as "a sudden, violent rupture in the fabric of the play" at 3.1; the comic neighbors-and-waiters business and the crowded clerks-and-chop-house stage into 1.1), 8 rewrites, **cast 13→20 (IN BAND), median 60→72, first song**; at the ending ask he REFUSED all three suggestions — the judgment-frame ending is a defended choice, on the record.
  - **The house, before and after: 0/5 · 0/5 → 0/5 · 0/5.** The genre law holds on a third grave play: this panel prices tragedy at the floor regardless of craft ("more graveyard than glory"; the old playgoer wants his jig at a funeral too). The play improved structurally and the house's appetite did not move — exactly the tragedy/comedy contrast, replicated on a fresh premise through the interface pipeline.
  - Fix folded in: the reading's trail-based charge now accepts any memory-bearing instrument (`house-v2` onward), not `house-v2` literally — the Lowman reading had fallen back to the legacy per-scene charge because its showings were stamped `house-v3`.
- [x] THE SEVEN-VOTER PANEL (house-v4, 2026-09-11) — Colin's question: can we create playgoers who appreciate a tragedy? The old panel was five mirth-seekers BY CONSTRUCTION — a measured sampling bias (grave plays floored at 0 regardless of craft). Two period-attested tragedy appetites joined, behaviour-bound like the rest, their applause EARNABLE, never automatic: **the revenger** (a grocer's apprentice who knows Hieronimo's mad speech by heart; wants a ghost that cries for justice, blood answered with blood, a death scene that lifts the hair — and knows the true article from the counterfeit) and **the sober citizen** (a churchwarden haberdasher who pays for MATTER: wrongdoing paid home, judgment justly delivered; merely sad without justice earns nothing). Panel change = instrument change: reports stamped `house-v4`, applause /7, never compared to /5 tables; the cycle routes now read each report's own instrument stamp for filing and grouping.
  - **Re-baseline (two showings each): comedy-1st 2/7·3/7 = 2.5 · the-glass-full 1/7·2/7 = 1.5 · the-reality-of-death 1/7·0/7 = 0.5.** The instrument validates both ways: the new voters correctly withheld from the comedy (the revenger: "not enough blood to wash the stains from the stage"), and **the tragedies now SEPARATE** — the gradient among grave plays exists at last.
  - **The finding: our tragedies fail the tragedy-lovers on tragedy's own terms.** Six showings, twelve refusals, two consistent reasons: the revenger — "far too little blood to wash the sin from the stage", "a heavy weeping mess of papers and debts that lacked the good, red blood of a real reckoning" — NO RECKONING IS EVER STAGED; the sober citizen — "more ash in my mouth than truth", "a debt of grief and NO JUSTICE PAID". The panel is no longer biased; the plays genuinely lack the organs 1613 tragedy delivered (a reckoning; justice paid home), and the missing organs are now NAMED, actionable by a reading pass.
  - The Lowman corollary is the elegant one: a Death-of-a-Salesman premise fails 1613 tragedy-lovers precisely because it is a MODERN tragedy — grief with no villain to pay for it. The house, honestly instrumented, rediscovered the modernity of the source: "not a true tragedy" is period-correct criticism of Miller's form. Mending Lowman toward the revenger's appetite would change the play's nature — that is the patron's call, not the harness's.
- [x] DEATH AND THE MERCHANT — the first tragedy to earn the tragedy voters (2026-09-11). Colin re-conceived the Lowman play against the v4 panel's named complaints: a personified DEATH lodges in the merchant's house as a courteous guest (a Meet-Joe-Black / Everyman conceit — morality-play inheritance, so period-native) and begins a "slow, polite audit"; Lowman tries to SELL his way out, lie upon lie, while Death keeps the better book; rival sons quarrel over a phantom inheritance; a mistress's poison passes hand to hand (Death sipping it for the jest); the mirth darkens act by act to a reckoning. The pitch was framed as WANTS not fixes (rule 7), a FRESH commission not a re-lay (the re-lay tax), with the ending left to him.
  - **His conception (the best of the program)**: the Globe chosen for "a tale of commerce and vast lies"; Death "not with a scythe, but with a fine cloak and a quiet manner… beginning his slow, polite audit"; a clown-factor "like Master Armin" who knows the coffers are empty; act 3 "our engine of mirth", act 4 "the comedy of the lie gives way to the tragedy of the debt", act 5 "the ledger that cannot be balanced." All 7 pitch mechanics extracted as ledger promises. The staged ending realises it: DEATH (as THE STRANGER) closes the book of lies, and the Clerk whispers "The book is closed. And I was in it too, somewhere, though I never thought to look."
  - **THE RESULT — the revenger and the sober citizen clapped, robustly: revenger 3/6 showings, sober-citizen 4/6** — the first grave play in the program to earn either. The revenger clapped while NOTING the absence of gore ("lacks a proper bloody reckoning, YET that Stranger sits like a grave-marker and haunts…") — Death's audit substituted for blood and won the blood-hungry voter. The sober citizen: "at last the debts were called in and the house was laid bare to the truth of its own corruption." Colin's Death mechanic turned the lock; both voters named it.
  - **Scores (house-v4, /7): first take mean 2.0 (2 showings: 4/7, 0/7) · after one reading pass mean 2.75 (4 showings: 0, 3, 4, 4).** Either way the highest grave-play numbers in the program by a wide margin (The Glass 1.5, Lowman 0.5). Reading pass: cast 14→18, first song, median 63→64; he REFUSED both ending suggestions, keeping his own.
  - **METHODOLOGY SELF-CORRECTION (logged honestly)**: from the first TWO v2 showings (0/7, 3/7 = mean 1.5) I concluded the reading pass had REGRESSED the play (2.0→1.5) and wrote it up as a third instance of the re-lay/mending tax. Two more showings (4/7, 4/7) reversed it to mean 2.75. **One showing is not a measurement — and neither are two; the analyst violated his own law by trending a 2-vs-2 comparison.** The retraction stands in place of the claim: the reading did not clearly hurt or help this play; both versions sit ~2.0–2.75/7 with high variance, and the design — not any pass — is what broke the tragedy ceiling.
- [x] THE DESIGNED REVISION PASS — Death and the Merchant re-laid to the consult map (2026-09-14). Three consultations in the run's own conversation (consult-1/2/3.json beside the run) converged Colin's design and the dramaturg's stagecraft into one settled map: Death seen taking a porter in the Act-I market (the house knows the guest before the door does); Richard established as the one soul Lowman loves without a lie; the mistress's wrong STAGED (dowry-theft accused before the company at 2.1); her tribute-wine aimed at Lowman by name; **the shell-game of the cup** (Colin's mechanic, the dramaturg's choreography: four interruptions each born of one of Lowman's own deceits — false toast, jewel-purity deferral, clerk's audit, the boy's performance — Death drinking draught after draught with escalating vintage-praise, the unattended cup found at last by the parched boy); the grief re-aimed; Edmund's forgery and the gaol (the twin chose truth-outed ruin over fratricide); the ledger of air; creditors; and a NEW fifth act ending in Lowman dead by his own hand, "choking upon the very fair words he once used to deceive."
  - **New machinery: `scripts/workshop-revise.mjs`** — a designed-revision pass, sibling to the reading pass: takes a map file (`revision-1.json`, kept beside the run) of {mend | new-set | new} targets with a per-scene charge, and drives each through THE ENGINE ITSELF (twin re-briefs in the run's own conversation with the charge riding as the patron's note, scrivener drafts/mends under all four gates, twin reviews the fair copy, bank + live ledger audit). The map updates the scenario grid, cast, and finalBeat first, so briefs and the ending-guard speak the revised design. Backs up run.json and play.md as `*.pre-revision-<date>.*` before touching anything.
  - **The map had to be recalibrated against the BOOK, not his memory**: his consult-2 "STANDS as written" lines misremembered his own play (the book had Lowman deathlike at 2.4's end, Lowman's BODY at 4.1, a fratricide at 4.2, his effective death at 4.4 — the spectral dying fall). Real map: 5 mends (1.1, 1.4, 2.1, 2.4 — a continuity mend his map never named: Lowman must WAKE from the trance and resolve on the feast, else Act III is impossible — and 3.1), 7 new-sets (3.2–4.4), 3 new scenes (Act V; limits 16→19).
  - **The pass: 15/15 targets banked, ALL accepted by him, 49 minutes, no plagiarism flag anywhere (longest shared run 5), and for the first time in the program ALL 15 LEDGER PROMISES LANDED** — p5 ("Death drinks the poison and praises the vintage"), unlanded since commission, landed at the new 3.2. The ending-guard held exactly: the last scene literalises his conceived close (Lowman gasping "the word is fair, I swear it is fair, it will not — out —"; the Stranger: "Fair words were never lies… the mint is called to answer for its light weight, in the one metal it ever truly held." "What metal is that?" "Thy breath."), the great book shut, "So.", darkness.
  - **The house (house-v4, 4 showings): 1, 2, 2, 1 = mean 1.5/7 — and the variance COLLAPSED** (v1i4 swung 0–4, v2i4 swung 0–4; v3 never leaves 1–2). By the mean the revision sits below v2's 2.75; by voter it is a different play: **the sober citizen (justice paid) clapped 3/4 showings — the steadiest tragedy clap the program has produced** ("the debt of blood and lies was called in with a truth that leaves a man hollowed"); **the revenger went 0/4 and said why twice: "no true blood on the floor to wash the soul clean"** — the revision traded the fratricide for the gaol, and the blood voter noticed the swords leaving. The citizens' wife still weeps ("would sit through such misery again just to see the truth of it all brought") but stopped clapping; the old playgoer still wants his jig at the funeral. **Finding: the swords-vs-ruin fork Colin left open is now INSTRUMENTED — the twin's choice of truth-outed ruin buys the justice voter and forfeits the blood voter. Which appetite the play serves is the patron's call, and the panel has priced both options.**
- [x] THE PATRON'S NOTES PASS — revision-2 to the consult-4 map (2026-09-14). Colin read the revised book whole and sent five notes; consult-4 put them to the dramaturg, who accepted and sharpened all five: (1) **the boy made whole** — the revision had fractured Richard (son at the will-reading, waged servant at the feast, son again in mourning — self-drift inside one pass); ruled son throughout, the tasting conceit INVERTED into a father's indulgence (first taste of every fine thing = the accustomed right that carries the cup to him); (2) **the taking-up and the recognition** — the porter's shade rises at the Stranger's touch and "falls into step behind him like a new shadow," Lowman sees it mid-lie, KNOWS the face at his door (white as frost), and his hospitality becomes conscious bribery — "the merchant is not deceived; he is the deceiver, and he knows exactly what he is doing"; the cup-pass at the feast re-read as a knowing sacrifice to the collector; (3) **the negotiation** (2.3 new-set) — Lowman openly tries to buy his way out: name, charities, then everything and his heirs' lives for ten years; the book answers each; it closes "like a coffin lid," no terms — and the pen ended it better than the design asked ("A man may live long upon three words, if they be the last he hath"); (4) **the mistress made whole** — hinted in market and chamber, her hall scene a mirror, exit on her own line "Thou lovest sweet words, Master Lowman — I shall send thee sweeter," her lace on vessel AND silken cloth (the Clerk naming it aloud), and her silent return at the stripping; (5) **joinery** — 1.2 and 5.1 cut by a third (book 160k→146k chars), Robin returned at the stripping with bitter mirth, the silent Boy ruled BOTH shade-of-son and Lowman's own vanished innocence ("thou hast my boy's face, and mine own"). 12 targets through the engine, 12 accepted, guard clean.
  - **MACHINERY INCIDENT — the truncated bank (caught by the monitor on the first scene).** A mend-redraft carrying a 12,000-char previous draft plus review notes thought most of its 16,000-token budget away and returned a scene TRUNCATED MID-WORD at 767 characters — and every guard waved it through: the 400-char floor, the two-prefix check, all four gates (vacuous on short text), and the reviewer, who heard the fragment read and ACCEPTED it. Rule 29's failure mode in yet another seat, in its subtlest dress yet: not empty, truncated. Two folds, both permanent: scrivener budget 16000→24000, and a truncation guard in `validateDraft` (a scene ends on a stop, a dash, a quote, or a direction — never a bare letter or comma), which routes a starved reply into the engine's existing retry. The pass was rewound to its pre-pass backup (backup stamps now minute-grained — a same-day second pass no longer clobbers the first's) and re-run clean.
  - **The house (house-v4, 4 showings): 1, 2, 0, 3 = mean 1.5/7 — flat against revision-1's 1.5 — but the CLAPPER SET broadened from two voters to four.** The citizens' wife returned after 0/4 (clapped 2/4: "I fear I shall see empty chairs in my own house" — the grief lands on her now); **the gallant clapped for the first time in this play's history** ("the gilded wall and the rogue Robin's capon"); the sober citizen held (2/4, "the true cost of a crooked life"); laughter scenes rose to 13–15/19 (Robin's return is cited by three voters). The revenger stayed at 0/4 with the same sentence three ways: "not enough red blood." **Finding: a design pass of this depth shifts WHO claps, not HOW MANY — the genre-appetite cap holds, and the one vote still on the table is priced in blood (the swords fork, unchanged).** The v2i4 2.75 remains the play's highest mean, and it belonged to the book that HAD a fratricide. (2026-09-14, Colin's architecture question: "is the Author→Scrivener split redundant?"). One scene, head-to-head: the twin (gemma4:26b in persona) asked to SET DOWN III.ii himself — his own brief, his own shell-game choreography, in the run's own conversation — his draft judged by the engine's own four gates against the scrivener's banked gates for the same brief (pen-test-1.json beside the run; the draft NEVER banked).
  - **Draft-for-draft (his one shot vs the scrivener's attempt 1): plagiarism BOTH PASS** (his longest shared run 5 — gemma-as-Shakespeare does NOT leak canon lines, a real datum for any future fine-tune); anachronism both fail comparably (his: doorway, thud, dampen, collapses; the scrivener's attempt 1: rubble, solvent, boom, nearby); **continuity HE FAILS** (invented an unlicensed BOY prefix for the son his own brief names Richard) where the scrivener passed; layout broken twice (doubled speech prefix; appraising stage directions — "the light is heavy, golden, and uncertain" — the exact manner s4 forbids); length 2,515 chars against his own ~140-line ask (the scrivener: 8,881).
  - **The decisive failure is structural, not lexical: HIS OWN PEN BROKE HIS OWN LAW.** Within 900 characters Lowman HANDS the cup to the boy — "Come, lad, take the cup; let this vintage be the seal upon our covenant" — the single move the shell-game design exists to forbid, the law the same twin authored in consult-3 ("NO hand ever knowingly gives it to another"). Directing and drafting are separable capabilities: his judgment survives in the brief and the review chair, and dissolves at the pen, where the highest-probability dramatic gesture wins. **The Author→Scrivener split is not redundant; it is the measured floor under the play's structural discipline — and the capability bar any tuned twin-writer must clear is now on the record: not verse, DISCIPLINE.**
- [x] THE COMPLETION PASSES (2026-09-08), both cycles closed and measured (~$5):
  - **Brightness pass on the second draft** (house-directed reading, 7/7 accepted): **songs 0→3 and cast 19→25 — TOTAL CAST IN BAND (20–68) for the first time in the program**, alongside median 90 (in band) and prose spread 0.78→0.59. His mends were pure stage business: a swirling court dance at the heralds, a Town Crier, a ten-year-old page with sweetmeats, a Master Glazier squinting at the miracle. But the house held flat (showings 2/5, 3/5 vs the re-lay's 2/5, 4/5) and its verdicts kept their tone-words — "ghostly", "frost", "where is the merriment". **Finding: a THIRD grain below structure — the conception's TONE, set when the scenario is laid, reachable by neither scene-texture passes nor structural re-lays.** The arc instruments measure structure; the house measures tone; both are now needed. Ratchet closed at v2 by the stop rule (arc axes improved, house flat within noise).
  - **The real insistence pass on the tragedy** (--insist, 8/8 accepted, +184 lines, cast 19): all three struck premises REOPENED and staged — the mirror by shadow-and-lantern on a pedestal (4.1), the revelation played as its effect on the man who looks (2.3), the clown's plate-business in 1.2 — and he used the patron's pass to strike his own weak spots unbidden ("The Duke's rant about the Mercers is a folly"; the Council's ninth-year talk replaced with a Plague Messenger). House v5: **1/5 both showings — the tragedy's first-ever applause** (the citizens' wife, moved by the sorrow) against v4's 0/5. **Finding: the insistence lever delivers the commission's CONTENT; it cannot move the house's GENRE APPETITE — different axes, now separately instrumented** (the tragedy/comedy contrast already showed genre dominates house response). The patron's mirror is in the play at last; the play is still a tragedy, and this house still wants a jig.
  - Instrument: "register" joined "pacing" in the scanner's excluded words — every flag either raised was a thing ON STAGE (a walking clerk, a captain's record book). Guard clean throughout (95,174 8-grams).
- [x] DRAFTING A/B (2026-09-08): does modern-English-first-then-period-translation beat direct period composition? (Colin's method question; the veneer tell argued it might.) `server/lib/workshop/two-stage.js` (playwright seat, modern substance → renderer seat, s4 spec + hand-off) vs the incumbent one-seat s4, same frozen briefs, 2 drafts/cell, blind judge with a new periodPlausibility score. **Direct composition wins on every axis**: novelistic directions 2.25 vs **8.5** (the renderer faithfully carries the modern draft's direction bloat, swamping the few-and-functional fold), veneer 2.75 vs 3.5 (re-composition from modern RETAINS the modern syntax skeleton — the veneer tell was not separable internal drafting after all), plausibility 6.25 vs 4.0, wit 3 vs 2.5 (**the promised gain never materialised: wit doesn't survive translation — a pun re-composes or dies, the verse caution generalised**), metre and borrows flat. Decision: the pipeline stays one-stage; two-stage.js kept as the measured negative result. Caveats: n=2/cell, one judge family, one hand-off design. Instrument bug found and fixed: the bench judge at 2000 max_tokens was silently starved by adaptive thinking (three cells zero-filled — the Evelyn failure in a new seat); now 6000, and the affected cells were re-judged from saved texts, never re-drafted.
- [x] COMEDY READING PASSES (2026-09-05), two passes, ratchet closed at v3 by the stop rule:
  - **Pass 2** (house-v1 findings): 6/6 accepted; p11 (the sword against the glass) landed at last — 18/18 promises; median 34→39, cast 13→16. House v2 read as a regression (applause 4→3) until a **second showing of the same text** showed the swing was voter noise: applause 3/5 again but a DIFFERENT three (the groundling and gallant trade places between showings; scene 3.3 swung 5/5→0/5 laughter with no text change). **Methodology folded into practice: one showing is not a measurement — average 2–3.**
  - **Pass 3** (consistent signals only — the cold scenes cold in every showing, the Tarlton-lover's standing demand): 6/6 accepted; his crowd complete — a twelve-year-old bellows-boy, an elderly Clerk with a cumbersome scroll, a piper behind the arras, a Town Crier; median 39→44, **cast 19 (one part from the band floor)**; 1,403 lines; guard clean (60,805 8-grams). One scene (3.3) banked with "glazier" still flagged — a LEXICON false positive (the word is well pre-1613; the canon+donors+KJV lexicon simply lacks it), recorded not patched.
  - **House trajectory (showings averaged): v1 ≈ 4/5 · v2 = 3/5, 3/5 · v3 = 4/5, 3/5.** Flat within noise while the arc climbed — the same texture-moves-structure-doesn't split as the tragedy, now measured with a noise-aware instrument. **Stop rule applied: ratchet closed at v3.** Persistent residuals are appetite, not defect: the old playgoer withholds applause in all five showings of both plays (he wants the clown's jig proper — a closing jig is period practice and a cheap W-next), and the groundling wants steel. The comedy stands: all 15 scenes his, 18/18 promises staged, the house at 3–4 of 5 where the tragedy held 0.
- [x] W6c same-house delta v3→v4 (2026-09-05): **laughter scenes 10→13/15; every mended scene moved** (1.3 laughter 0→3 with a NEW repeated line — "We come to break your house, old man, not your sayings"; 2.3 0→1 — "Some doors, once looked through, cannot be looked through twice"; 5.2 0→2 — "The bride, the corpse, are bedded soon"). **But applause held at 0/5 and restlessness at 15/15**, and the yard verdicts are unchanged in substance: a five-act funeral. The house now points past scenes at the PLAY — no comedy anywhere in it, an ending in ash — which is scenario-level, and the dramaturg has thrice defended the somber interiorized version on the record (both clown strikes, "sacrilege" at V.2). **Genuine artistic impasse, cleanly instrumented: the dramaturg's play against the house's appetite.** In 1613 the sharers usually won that argument; whether the patron insists here is Colin's call, not the harness's.
