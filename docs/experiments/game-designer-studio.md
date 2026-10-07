# Spec: studio mode — a generic game designer, measured by play

Status: **DRAFT, decisions 1–4 taken (2026-10-06): ink first; the
designer is a spec; Sonnet 5.5 on the frontier seats; twins join as
consultants (Part L).** Branch `game-designer`, cut from `literary-twin` at
`969b5c3`. Nothing built yet. Read this with
`docs/experiments/shakespeare-workshop-mode.md`: studio mode reuses that
architecture (director seat, pen seat, per-draft gates, a live promise ledger,
a house) and differs from it in one decisive way, set out in Part A.

---

## Part A — Why this exists, and what changes when the author is nobody

The workshop answered "can the Shakespeare twin direct a new play?" Its
fidelity half was measurable because there was a real man to be faithful to.
A **generic** game designer has no corpus, no vantage date and no held-out
record. The battery cannot measure it. Without a new instrument, "a better
game designer" means only that the output looks better to us.

So the claim has to move from **fidelity** to **quality**, and this spec rests
on the property that makes quality measurable for games and not for plays:
**a game can be executed.** A design written in an executable form can be
compiled, walked exhaustively by a bot, and played by simulated players. That
gives numbers that neither the designer's spec nor a judge's taste wrote.

The research says the same thing from the other side. Every system that
reports reliable design metrics (Browne's Ludi, Ludii/GAVEL, ScriptDoctor on
PuzzleScript, VGDL/GVGAI) measures a *formalised* game by playouts. Every
GDD-generating agent we found (OpenGame, GameGPT, CrewAI pipelines, and
openagenticgame-gdd, which turns out to be templates rather than agents)
checks structure or whether the output builds, never whether the design is
good. MAGE (2026) found that build pass rate is **anti-correlated** with
mechanism correctness. That is our `validateDraft` lesson at scale: a design
can pass every check and still be empty.

**The thesis.** A director/pen pipeline with gates, a live ledger and a
playing house produces measurably better interactive games than a frontier
model given the same pitch with a plain prompt. "Measurably" means: on
held-out pitches, with a noise floor, and on instruments the designer never
sees.

---

## Part B — The medium (decision 1 — see Part J)

**Recommended first target: choice-based interactive fiction, authored in
ink.**

- **Executable headless.** inkjs (MIT) compiles and runs ink in Node, so a
  bot can call `currentChoices` and `ChooseChoiceIndex` in a loop with no
  browser. G0 must confirm the bundled compiler. Twee/SugarCube needs a DOM
  to play, which is possible (JSDOM or the existing Playwright pane) but
  heavier for thousands of playouts.
- **The theatre lineage holds.** Knots are scenes, choices are the turns,
  variables are the state a play's audience tracks in its head. The promise
  ledger, the continuity gate and the house all carry over almost unchanged.
- **Colin ships this medium.** The Twine/SugarCube stories on the
  Interactive Narratives site and the twee compiler mean an ink→Twee export
  (or authoring straight in Twee) is a short step once the instruments hold.

**Second target (G7, optional): small abstract or card games** in a minimal
JS rules DSL, scored by the GAVEL-style playout metrics (Part E2). This is
where "mechanics" in the narrow sense live; IF exercises narrative design and
choice design.

**Not a target: prose-only video-game GDDs.** They can only be judged, not
played. Every judge-only number is the weakest instrument we have. A GDD
*section* does survive as the designer's first artefact (Part C2), because it
is what the pen and the gates are held to.

---

## Part C — The seats

| Seat | Who | Job | Model |
|---|---|---|---|
| **Designer** | the generic author/designer: a **ratcheted spec** (`d0`, `d1`, …), not a character package | vets the pitch; writes the design brief; plans the structure; briefs each unit; gives notes on drafts; **consults the twins** (Part L); reads the playtest report and revises | frontier: `claude-sonnet-5-5` (Sonnet 5 as fallback) |
| **Pen** | not a persona | writes ink for one unit to its brief | frontier: `claude-sonnet-5-5` |
| **Consultants** | the twins, in character, via `/api/chat` testimony mode, unchanged | answer the designer's asks, put to them in their own world's terms; play the game; react to the house report | local `gemma4:26b` (their voice, unchanged) |
| **Instruments** | never a persona | gates (Part D), ledgers (D5), bot walkers (E1) | deterministic + local utility |
| **The house** | hand-written player types | *play* the compiled game through the ink runtime and report in behaviour only | local (~$0), 2–3 showings averaged |
| **Judge** | not a persona | per-choice and whole-game rubric (E3), blind pairwise vs baseline (E4) | Opus 5, at version boundaries only |

### C1. Why the designer is a spec, not a character (decision 2)

A character package (`characters/<id>/`, `kind: "original"`) would route the
designer through `/api/chat` like the twins. But the twin machinery exists to
hold a *person* steady: anchor, psyche, register, temporal boundary. A
generic designer has none of these, and a psyche invented for one (fears,
moral lines, a voice) is decoration that rule 8 says will quietly outrank the
prompt. The precedent that fits is the **scrivener**: a non-persona seat whose
system prompt is a ratcheted spec (s1→s4), kept fold by fold only when a
bench shows the counted tells improved. The designer is the scrivener's
method applied to the director's chair.

It also keeps rule 17 trivially true: studio mode lives in new files
(`server/lib/studio/`, `scripts/studio-*.mjs`) and touches neither
`compile.js`, `characters.js` nor anything under `characters/`.

*If Colin wants a persona anyway* (a named designer you can chat with in the
Thespis UI), it can be added later as a thin `kind: "original"` package that
*consults* the studio's outputs. It must never feed back into the spec being
measured.

### C2. What the designer produces

1. **Pitch vetting**: is this pitch an existing game or story? (The
   own-work-recognition analogue, here aimed at plagiarism of *someone
   else's* work.) "Already exists" stops the run; "adaptation" requires a
   public-domain source file (`--source`), as the workshop's did.
2. **The design brief**, condensed from the consensus GDD outline the repo
   research found (Part I). Only the sections an IF game uses:
   - high concept: one-line pitch, player fantasy, audience, length target
   - **design pillars** (≤3), each a sentence the designer can say yes or no
     against
   - **target aesthetics** (MDA's eight, choose 1–3). These are declared
     *promises*, and the ledger audits them.
   - **structure pattern**, chosen by name from Ashwell's eight (Time Cave,
     Gauntlet, Branch-and-Bottleneck, Quest, Open Map, Sorting Hat, Floating
     Modules, Loop-and-Grow) and declared, so the graph gate can check it
   - **state model**: the variables/qualities, what writes each and what reads
     each (the storylet discipline: content, prerequisites, effects)
   - **the core loop** in two sentences (openagenticgame's one-question gate
     at stage 1, adopted as a hard check)
   - endings: how many, what earns each
   - **the pacing plan** (Level Design Book, *Pacing*): a beat sheet, and an
     **intensity graph** giving each beat an intended intensity 0–5, with
     rest beats placed on purpose and set pieces named. Skill or knowledge
     beats follow teach–test–twist. This is a promise, so the pacing ledger
     (D5) and the house (E3) audit it.
   - **gating** (Level Design Book, *Typology → Gates*): which beats are
     gated, hard or soft, by which key (an item, a quality, a relationship).
     In ink a gate is a conditional on state, so every key the brief names
     must be written somewhere the player can reach before the lock.
3. **Unit briefs** (one per knot or storylet): who and where, what the player
   wants here, the choices offered and **what each choice changes in state**,
   which promise the unit serves, target length.
4. **Notes on drafts**, on the designer's grounds: is the choice real, is the
   consequence perceivable, does the beat serve its pillar.
5. **Revision briefs** after a playtest report (Part F).

### C3. What the pen is told

The brief, the design brief, the accepted text of adjacent units, the
variable table, and ink syntax rules. It never sees the judge rubric or the
house's persona descriptions (Part G, rule 3).

---

## Part D — The gates (per draft, before the designer sees it)

All cheap, local and deterministic. Same discipline as the workshop: hard
gates send the pen back with the offending spans marked; advisory gates get
one dedicated redraft and never block.

- **D0. `validateDraft`, first.** Non-empty, minimum length, at least one
  choice or divert. Every gate below passes vacuously on nothing.
- **D1. Compile gate (hard).** inkjs compile errors and warnings: dangling
  diverts, undefined variables, unreachable gathers. The compiler is a free,
  exact gate (ScriptDoctor's loop).
- **D2. Continuity gate (hard).** Character names, variable names and
  established facts match the design brief and the banked units. Reuse the
  workshop's stemmed matching *idea*; copy it into `studio/`, don't import
  across.
- **D3. Plagiarism gate (hard).** Any 8-gram shared with the source text
  (when adapting), or with a reference corpus of public-domain fiction, is a
  failure. Report the longest shared n-gram as a statistic, as before.
- **D4. Graph gate (hard on errors, advisory on shape).** After each banked
  unit, build the knot/choice graph:
  - *hard*: a dead end that isn't an ending; a knot unreachable from start
  - *advisory*: distance from the declared Ashwell pattern (branching
    factor, re-merge rate, state carried through bottlenecks). A declared
    Branch-and-Bottleneck that carries no state through its bottlenecks is
    hard, because that is exactly the design failure the pattern exists to
    avoid.

### D5. Ledgers (live across the whole build)

- **Promise ledger**: the workshop's mechanism unchanged in kind. It extracts
  from the pitch and the design brief, reminds the designer at each act or
  chapter boundary, and audits each banked unit. Promises include the target
  aesthetics: "this game promises *discovery*; Act II has offered no
  discovery beat. Where does it land, or do you strike it?"
- **State ledger**: every variable must be written by some unit and read by
  some later unit. Written-never-read is a broken promise (a choice that
  silently doesn't matter). Read-never-written is unreachable content.
- **Choice ledger**: per choice, the state delta it causes. Feeds the
  false-choice detector (E1).
- **Pacing ledger**: the declared intensity graph against what was banked.
  The designer rates each banked unit; the house later reports intensity as
  felt (E3). This is the arc-bands idea, except the band is the designer's
  own declared curve, not a corpus measurement: there is no canon for a
  generic designer to be held to.
- **Lock-and-key ledger**: every gate's key is reachable on some path before
  its lock (the bot walkers verify this mechanically). A lock with no
  reachable key is hard. A key with no lock is a broken promise.
- **Ambiguity ledger** (for weird-genre pitches, and any pitch that declares
  held-open questions): no path resolves a held-open question except at an
  ending the brief permits. See L2b.

---

## Part E — Measuring the result

### E1. Bot walkers (mechanical; deterministic; ~free)

Run against the compiled game, every version:
- **exhaustive explorer** (bounded): reachable knots, reachable endings, the
  ending distribution, shortest and longest path to each ending
- **random walker** ×N: mean playthrough length, choices per playthrough,
  ending distribution under naive play
- **false-choice rate**: share of choice points whose options reach
  identical state *and* identical text within k steps. This is the
  meaningful-choice failure the research names first, and it is mechanically
  detectable.
- **agency**: share of choice points with more than one option (GAVEL's
  agency, carried over)
- **state utilisation**: share of declared variables read at least once on a
  typical path

### E2. Playout metrics for mechanical games (G7 only)

GAVEL's set (arXiv 2407.09388, CC BY 4.0): balance, decisiveness,
completion, agency, coverage, strategic depth (MCTS vs random), combined as a
floored harmonic mean. Add Browne's drama and lead-change measures, and the
RAPP **skill gap** (a good game separates strong agents from weak ones).

### E3. The house (experiential; the workshop's rehearsal, but they *play*)

Hand-written player types, keyed to what a player wants rather than to a
theory. Examples: one who plays to *see what's behind every door*, one who
plays *for one character*, one who plays *to win*, one who is *tired and
skims*, one who plays *against the author*. Each persona gets a stated
motive, plays the actual compiled game turn by turn through the ink runtime,
and keeps a behavioural log: what they chose and why, in their own words,
and **where they quit**. Quit point is the house's strongest signal, the IF
equivalent of the groundlings leaving.

**Protocol** (Level Design Book, *Playtesting*, as concepts): the harness
briefs each player minimally and never explains the game mid-play (a blind
playtest); observation comes first and the debrief questions second; what a
player *suggests* is treated as a sign of an underlying problem, never as the
fix. The house also reports **felt intensity** per beat, which closes the
pacing ledger.

Rules carried from the workshop: behavioural register only (scan for
critic-speak); **2–3 showings averaged, one showing is not a measurement**;
a relative instrument, never evidence about real players. The research
supports the "relative" framing: LLM playtesters play worse than humans but
*rank* difficulty in strong agreement with them (arXiv 2410.02829).

Personas are written by hand. MeepleLM and AutoBG build theirs from scraped
reviews, which we don't ingest (rule 4).

### E4. Judges (at version boundaries)

- **Per-choice rubric**, in our own words, built from concepts: can the
  player form an intention (Church); is there a real tradeoff with no
  dominant option (Meier); are the options distinct, the consequences
  perceivable, and do they express character (the 2026 meaningful-choice
  criteria).
- **Whole-game rubric**: each declared aesthetic delivered; ludonarrative fit
  (do the rewarded choices say what the theme says); GameFlow's eight
  elements as headings, rewritten.
- **Blind pairwise vs baseline**: the headline number (Part F).

### E5. Human sessions (rule 13 transplanted)

Colin plays each version cold, as a player who wants something, and files
verdicts by hand. The workshop found five failures in one human session that
nine battery runs missed. Expect the same here.

---

## Part F — The claim, the baseline and the ratchet

1. **Baseline `d0`**: the same frontier model as the designer seat (if the
   designer is on Sonnet 5.5, so is `d0`), given the pitch and "write a
   complete ink game", with no pipeline. Compiled, walked, housed and judged
   identically.
2. **Pipeline `dN`**: the full studio.
3. **Pitch sets**: a **development set** (pitches we iterate on) and a
   **held-out set** written and frozen *before* the first fold, never shown
   to a human while folding. This is the benchmark-leakage rule transplanted:
   a held-out miss may motivate a fold only if the fold is grounded
   elsewhere.
4. **Designer spec folds**: one fold, then measure, as rule 10 and the
   scrivener ratchet do. Each fold is grounded in a *concept* from the design
   literature (cite it in the commit), never in a judge's phrasing.
5. **Noise floor before any before/after claim** (rule 31): replay the
   unchanged version on the frozen held-out set once more and report
   test-retest.
6. **Stop rule, stated in advance**: a fold must improve at least one of
   {false-choice rate, house quit depth, per-choice rubric, pairwise vs
   baseline} beyond the noise floor, with no regression on the others.

**Reading passes** work as the workshop's do: findings (ledger gaps, walker
stats, the house report) go to the designer **in the run's own
conversation**; the pen rewrites only the units the revision briefs name;
versions sit side by side (`game-v1.ink`, `game-v2.ink`).

---

## Part G — Integrity rules (adapted)

1. **Generated games never become exemplars.** No studio output enters the
   designer spec, the pen spec, the house personas, or the judge rubric as an
   example. This is the generic designer's version of corpus purity, and it
   stops the pipeline teaching itself its own habits.
2. **Copyright.** Prompts, specs and rubrics use only our own wording and
   [OPEN] text. Frameworks enter as *concepts and names*: MDA's eight
   aesthetics, Ashwell's pattern names, Costikyan's components, GameFlow's
   headings, Schell lens *names*. Never their prose. Real GDDs (Doom Bible,
   Deus Ex, BioShock and the rest) can be read, not redistributed. A human may
   read them; they never enter a prompt. openagenticgame-gdd has **no
   license**: use it for ideas only, never its text. Openly licensed and
   quotable: Schreiber's *Game Design Concepts* (CC BY; verify the version),
   Plymouth State's *Creating Games* (CC BY 4.0), GAVEL and OpenGame-Bench
   (CC BY 4.0), the artsybarrels GDD template (CC BY 4.0).
3. **The designer never sees the instruments' wording.** The judge rubric,
   house personas and walker thresholds are hidden from the designer and the
   pen. Findings reach the designer as observations ("4 of 5 players quit at
   the ferry"), never as rubric language. Goodhart is this project's rule 7
   in a new form.
4. **Provenance header** on every generated file: machine-written, which
   seats, which spec versions.
5. **Output in `data/studio/<game-id>/`** (gitignored). A guard script
   (`studio-guard.mjs`) fails if studio text, or any 8-gram from it, appears
   in `server/lib/studio/*spec*`, the house personas, the rubric, or
   anywhere under `characters/`.
6. **Report what the run says.** The headline may well be that `d0` is close
   to `dN`. That is a finding.

---

## Part H — Milestones

| M | Deliverable | Gate |
|---|---|---|
| G0 | inkjs headless: compile + run + choose from Node; `validateDraft` + compile gate; `data/studio/` layout, provenance, guard | A hand-written 5-knot ink file compiles, is walked exhaustively, and an empty draft is rejected before the compiler |
| G1 | Bot walkers (E1) + graph gate (D4); baseline `d0` on 3 dev pitches | Walker stats for `d0`, reported whatever they say |
| G2 | Designer `d1` + pen + per-unit loop + state/choice ledgers; one short game (~15 knots) end to end | Compiles, zero dead ends, every variable read, promise ledger live |
| G3 | The house (E3), 2–3 showings; per-choice and whole-game judges (E4) | House report on `d0` and `d1`, test-retest on one |
| G4 | Freeze the held-out pitch set; pairwise `d0` vs `d1`; noise floor | The headline number, inside or outside the floor |
| G5 | Reading pass (designer revises from the house in its own conversation) → v2 | v2 vs v1 on every instrument |
| G6 | Designer spec ratchet `d2…` on the dev set, measured on held-out | Stop rule as stated in F6 |
| G7 *(optional)* | Mechanical games: rules DSL + GAVEL metrics | Same claim, second medium |
| G8 *(optional)* | Twee/SugarCube export via Colin's compiler; human sessions on the Narratives site | Colin plays it |

**Cost guess**: comparable to the workshop arc ($35–40). The pen and the
designer are the frontier spend; walkers are free; the house runs local.
Judges only at version boundaries. Rule 29 budgets apply: ≥12000 max_tokens
for the designer and pen, ≥6000 for small-JSON judges.

---

## Part I — Sources (and what each may be used for)

**Linked by Colin:**
- `Roobyx/awesome-game-design` (CC0 list): archive pointers (gamedocs.org,
  VGHF, valvearchive), template list, postmortems. Reading for humans.
- `mikewesthad/Game-Design-Document-Resources` (MIT list): one-page GDD
  shape (mantra, ≤3 pillars, features, interface, art, sound, roadmap) and
  classic GDD links. Reading for humans.
- `wanghaisheng/openagenticgame-gdd` (**no license**): 15 Markdown GDD
  chapters plus prompt templates and weighted rubrics, mobile-F2P leaning.
  Ideas we take: the "core loop in two sentences" gate, core vs meta loop,
  the narrative-coherence dimensions (temporal, character, world, dialogue,
  emotion). It has no agents and no code; the rubrics are bare weights with
  no anchors.

**Consensus GDD outline** (recurring across the Unity, Bakker, one-page,
LazyHatGuy and Chris Taylor templates): overview/high concept → pillars →
gameplay (core loop, progression, win/lose) → mechanics/systems → player →
story/setting/characters → levels/content → interface → AI/NPCs → art/audio
→ technical → flow → assets → production → monetization → appendices. Studio
mode's design brief keeps the parts an IF game uses (C2).

**Frameworks (concepts and names only):** MDA; Church's formal abstract
design tools; Costikyan's components; Koster's game atoms; Dormans'
Machinations (source/sink economy, re-implementable for G7); Björk &
Holopainen's pattern names and conflict relations (no license found on the
Chalmers wiki); Sid Meier's interesting decisions; Sicart's mechanics as
verbs; Ashwell's eight choice patterns; Emily Short's storylets and
quality-based narrative; Hocking's ludonarrative dissonance; GameFlow; HEP
and PLAY heuristics (categories only).

**Research:** Gallotta et al. 2024 (LLMs and games survey); GAVEL
(2407.09388, CC BY); ScriptDoctor (2506.06524); Cardiverse (2502.07128,
novelty by graph index); MAGE (2605.07342, compile vs correctness);
OpenGame-Bench (2604.18394, CC BY); RAPP skill gap; expressive range analysis
(Smith & Whitehead 2010); LLM difficulty testers (2410.02829); MeepleLM and
AutoBG (persona playtesters, built on scraped reviews, so we use the idea
only); NARRA-Gym (interactive-narrative agents judged with personas).

Unverified and not to be relied on: "fires in the desert" as a Failbetter
primary source; GD-KS; the licenses of OpenGame's repos.

**The Level Design Book** (book.leveldesignbook.com, added by Colin): the
most substantial **openly licensed** source we have. Its text is **CC BY-NC-SA
4.0**, but the cited quotes, screenshots and illustrations belong to their
owners and are excluded. Written for 3D levels, it transfers to IF more than
the title suggests:
- *Pacing*: beats, the beat sheet, the intensity graph, rest, set pieces,
  teach–test–twist → the pacing plan (C2) and the pacing ledger (D5)
- *Typology*: corridor, hub-and-spoke, loopback, string of pearls, time cave
  → cross-checks Ashwell's patterns for the graph gate (D4)
- *Gates*: hard and soft gates, lock and key, forward and backward gating →
  the lock-and-key ledger (D5)
- *Critical path* and *Wayfinding* → signposting in IF: does the player know
  where they can go?
- *Prospect–refuge* and *Real-world studies* (Disneyland) → Evelyn's walks
  (L2)
- *Playtesting* and *Player persona*: blind playtest protocol, tester types,
  and personas as reductive but useful (its Bartle summary) → the house (E3)

**Licence handling:** we use its concepts in our own words, cited by chapter.
If its text is ever placed verbatim in a spec or prompt, ShareAlike makes that
derived text CC BY-NC-SA, and NonCommercial binds the project. Concepts-only
keeps both questions closed.

---

## Part J — Decisions

**Taken (Colin, 2026-10-06):**
1. **Medium: ink first.** Headless via inkjs; Twee/SugarCube export later
   (G8).
2. **The designer is a spec** (C1), not a character.
3. **Frontier seats: `claude-sonnet-5-5`**, Sonnet 5 as fallback. `d0` uses
   whichever the designer uses. Rule 29 budgets apply.
4. **Twins join as consultants**: the reason for this branch. See Part L.

**Standing:**
5. **Branch discipline.** Rule 16 applies: drift flows `literary-twin` →
   `game-designer` only; fold back `--no-ff` with the battery clean and the
   guard clean. Any twin spec fold (Part L, tier 3) is made on
   `literary-twin` and merged in, never made here.

**Still open:**
6. **First consultant.** Shakespeare is the best-measured twin (v2.0, 15/2)
   and the workshop already proved his dramaturgy asks. Evelyn is the most
   novel transfer (gardens to level design). Recommended: Shakespeare first,
   as the control; then Evelyn.
7. **Which pitches.** The dev and held-out sets need writing. Colin's own
   stories on the Narratives site are natural *dev* pitches. Held-out pitches
   should come from someone, or something, that never sees a fold.
8. **New weird-genre twins** (raised 2026-10-06; each would be a full twin
   build on `literary-twin`, not studio work). Ranked for consultancy:
   **Conan Doyle** (rich public-domain own-words corpus: *Memories and
   Adventures* 1924, *Through the Magic Door* 1907, the spiritualist
   non-fiction; craft in fair-play clue design, which is lock-and-key gating;
   the believer's side of the weird's hesitation); **Blackwood** (*Episodes
   Before Thirty* 1923; landscape as antagonist, i.e. level design; little
   posthumous myth to contaminate him); **Lovecraft** (highest genre fit, but
   his conversational voice lives in letters whose published editions are
   modern and copyright is murky, posthumous mythos contamination is the
   worst of any candidate, and models already saturate his tropes, so the
   twin's marginal value is lowest); **Burroughs** (off-genre, thin own-words
   corpus, a trademark-active estate; but the Jetan rules in *The Chessmen
   of Mars*, 1922, are a public-domain game design by a pulp author, a
   candidate G7 test game with no twin needed). Recommended: build none
   until C1/C4 show that consultation moves a number at all.

---

## Part L — The twins as consultants

### L1. Why, and the one thing that must not happen

The workshop showed a twin gives real craft in his own register (Shakespeare
on structure, the house, what a player can carry), and that structured asks
pull him out of it. Studio mode asks whether that craft **transfers**: does a
game designed with Shakespeare's notes on its structure, or Evelyn's on its
walks, play measurably better than one designed without them?

What must not happen: consulting makes the twin less himself. Every number the
project has rests on the twins being faithful. So a consultant is the
workshop's dramaturg again: a pure consumer of `/api/chat` testimony mode,
nothing written back, nothing under `characters/` touched (rule 17).

### L2. The panel

Each grounding below is a **candidate**. Before a twin's first consult,
verify it in his own corpus within his vantage (rule 11), and drop any
that isn't there.

| Twin | The craft he brings, in his terms | The game questions it answers | Candidate grounding to verify |
|---|---|---|---|
| **Shakespeare** | structure; the house; what a player can carry; where the clown goes; promise and payoff | pacing and rest beats, set pieces, act structure, which promises to strike | the workshop record itself (his briefs, judged in register) |
| **Wilde** | dialogue and wit; secrets and double lives (concealed identity is the plot engine of *Earnest*, i.e. hidden state); the decorated room | dialogue choices, character voice, what a choice reveals about the chooser, environmental storytelling | *Earnest*; the "House Beautiful" lectures, if they are in his pile |
| **Evelyn** | gardens: walks, prospects, the reveal; Italian villa waterworks built to surprise the visitor | spatial structure, wayfinding, prospect–refuge, gated reveals, the designed surprise | his diary of the Italian tour (1644–45); his garden writing |
| **Pepys** | a player: cards, the theatre every week, gaming he watched and recorded; also the Navy Office's accounts | the house's most valuable member; player motivation; resource economies (what drains a store) | his diary entries on gaming, play-going and the Navy accounts |
| **Marcus** | what is in one's power; choosing under fate | meaningful choice under constraint; what argument a game's choices make | *Meditations*. Lower priority. |
| **`colin`** | **excluded while any studio seat is non-local** | | Rule 5: living twins stay local. Revisit only for an all-local run. |

### L2b. The genre consultants: the Weird Tales natives

Colin's own game ideas are largely anchored in the weird tale, so the panel
gets a second kind of member. `elias-thorne` (Chicago, January 1934, a pulp
writer selling to Farnsworth Wright at a cent a word) and `clara-v-sterling`
(late 1938, an aviatrix who writes as "C.V.S." for *Weird Tales*) are
`kind: "original"` natives of `worlds/the-world-of-weird-tales/`. They are
not twins. They have no corpus, no witness pile and no battery, and their
histories are invented. What they offer is not craft transferred from a real
record. It is **the genre's grammar, spoken from inside it**.

| Native | The craft he or she brings | The game questions it answers |
|---|---|---|
| **Elias** | the discipline of dread; atmosphere that leaks before the thing appears; revising one paragraph until the shadows "have weight"; what Wright will buy and what the Eyrie's readers rank | tension without payoff; withholding; when to show the thing (or never); what a pulp audience pays for |
| **Clara** | blank spaces on the chart; coordinates that don't match twice; instruments that can't be trusted; a pilot's precision about danger | exploration and Open Map structure; wayfinding that fails on purpose; the unreliable instrument as a mechanic; the explorer-motive player |

**The thing both prompts already encode.** Each has a section of
*inviolable ambiguities*: never resolve whether the weird is real; never
name the thing. That is the genre's central design rule, the hesitation
between natural and supernatural explanation that the weird depends on. It
becomes an instrument that comes from the **genre, not from their text**
(Part G, rule 3):

- **Ambiguity ledger** (added to D5): the design brief declares its
  held-open questions ("is the lighthouse keeper alive?"; "what is under the
  ice?"). The pen is the likeliest violator, because frontier models love to
  explain the monster. A judge pass per banked unit, plus a whole-game pass
  over every walker path, checks that no path resolves a held-open question
  except at an ending that the brief says may resolve it. A resolution
  elsewhere is a hard fail.

**What is different about consulting them:**
- **Translation frames sit in their world, not in 1613.** Elias's Chicago
  in 1934 has radio serials, pulp serials with cliffhangers, the Eyrie's
  reader votes (a period-native *house*: "the Eyrie ranks this chapter
  last"), and, if verified, the pinball tables of the early-1930s Chicago
  makers. Clara's frame is the chart and the logbook: a route where every
  fork is a heading.
- **Their stage arcs are live in testimony mode.** Elias's Erasure ending
  fires if the visitor pushes for the supernatural to be *real*; Clara
  leaves mid-sentence when her flight is called. A consult that asks "so is
  the creature real?" will end the session. The translator must ask about
  the *story's* creature, as one writer to another, and the harness must
  detect an ending and resume rather than misread it as advice. Their
  `moralLines` are benign for this. Elias's refusal to plagiarise even a
  half-remembered line agrees with the plagiarism gate. Clara's refusal to
  print "a lie dressed as testimony" may make her bristle at a fiction
  presented as fact, so frame the game as a tale, never as a report.
- **Bootstrapping is freer, but not free** (see L3, tier 3o).
- **Measurement is thinner.** No battery exists for them. The before/after
  check is their own frozen held-out probes (`ho-` probes in
  `characters/<id>/probes.json`, rubric-judged, hashed by
  `freeze-probes.mjs`). Their value to the game is measured, as everyone's
  is, by the ablation (L4).

**A third native, later and only as an idea:** an *editor* is the consultant
whose craft is closest to the designer's own critic. Farnsworth Wright was
real (d. 1940). His Eyrie columns in issues up to 1930 are public domain in
the US, so he could be a genuine **historical twin** built from his own
words. That is a full twin build with its own spec, not part of this branch.

### L3. Bootstrapping: knowledge and capabilities, in four tiers

Colin asked whether the twins can be equipped for the job. They can, but
*where* the equipment goes decides whether we still have a twin.

**Tier 1 — Translation (no twin change; the default).** A translator seat
(utility, not a persona) recasts each of the designer's asks in the twin's own
world before it reaches him: a play where the house chooses which door the
hero goes through; a garden where the visitor picks the walk and the gardener
must please every choice; a game at cards. A second utility pass maps his
answer back into design terms, as `twin.js` `extract()` already does. Asks
come from a **wanting role** (a patron commissioning an entertainment), never
an interviewer asking for a framework. That is the workshop's lesson about
asks that pull a twin out of register.

**Tier 2 — Capabilities, through the harness (no twin change).**
- **He plays.** The compiled game is put to him turn by turn through the ink
  runtime, in a period frame (a book of fortunes; a play where you choose).
  He chooses and says what he thinks, as a man would. He is a house member
  who is also a craftsman, and his quit point and his remarks feed the house
  report. Pepys first.
- **He reads the house.** Walker and house findings are rendered in his
  terms ("of twenty who set out, fourteen turned back at the ferry"), never
  in rubric language.
- **He remembers.** Revision consults resume his consult conversation
  (rule 21), because a fresh session doesn't know the game.

**Tier 3 — Knowledge he genuinely had (a twin spec change, made on
`literary-twin` only).** If a twin's record holds real material on play,
gardens or games that his spec doesn't surface, a fold may add genuine
pre-boundary source material to his register or journal: his own words
first, then period public-domain texts he can be shown to have known. This
is ordinary twin work under rules 1–3 and 10–11: one fold, the battery after,
grounded in the record and **not in what the studio wanted from him**. It is
merged into `game-designer` afterwards (rule 16).

**Tier 3o — for the originals (Elias, Clara).** With no fidelity claim to
break, enrichment carries less risk, and the genre consultants are where
bootstrapping can go furthest. Three rules still hold:
1. **Genuine period material only, never generated text.** A consultant fed
   studio output becomes an echo of the studio, and the ablation then
   measures nothing.
2. **Public domain only (rule 4).** As of 2026, US works published in 1930
   or earlier are public domain, so *Weird Tales* issues from 1923 to 1930
   (many are on Gutenberg and the Internet Archive) are safe. Later issues
   are public domain only where the copyright was not renewed, which must be
   checked story by story; the Lovecraft and Howard estates contest claims.
   Lovecraft's essay "Supernatural Horror in Literature" in its 1927
   *Recluse* printing is public domain and is the period's own craft essay
   on the form. Whether Elias would have read a 1927 amateur-press essay is
   an anchor decision to make on purpose and record, not to slip in.
3. **Changed on purpose, not by accident.** Their packages live under
   `characters/`, so the change is made off this branch, as a declared,
   versioned fold to the character, with the held-out probes run before and
   after. Rules 7 and 8 bind them as they bind the twins, because
   `compile.js` is the same.

**Tier 4 — Modern tuition (not recommended).** Putting MDA or level-design
vocabulary into a twin's spec breaks the temporal boundary (rule 3), turns
the twin into a costume, and takes every fidelity number with it. It also
buys nothing. The generic designer already knows MDA; the consultant's
distinctive value is only what *he* knew that the designer doesn't. A visitor
may explain a modern idea to him **within a consult session**, as a human
would. His reaction, ignorance first and then his own reframing, is in
character and may be the most interesting output. But it is scoped to the
session and never written back. If "Shakespeare who knows game design" is
ever wanted, it is a separate `kind: "original"` package labelled as
invention, outside the panel and outside every claim.

### L4. Measuring the consultants

1. **Does consultation help?** Ablation on the held-out pitches: `dN` with
   the panel against `dN` without, everything else identical, with the noise
   floor. Pre-register a prediction per consultant before the run (rule 31),
   for example "Evelyn's consults reduce lock-and-key failures" or
   "Shakespeare's consults flatten the gap between declared and felt
   intensity".
2. **Did he stay himself while consulting?** The workshop's dramaturgy
   check: consult turns judged in register against his claims.
3. **Did consulting change him?** The battery after the consult arc, on each
   twin used (rule 12's exact flags): no closed class reopens, no studio
   signature in the not-hims. Required before any merge back.
4. **Uptake ledger.** Each consultant suggestion → the designer accepts it,
   or declines it with a reason, on the record. Without this, no effect can
   be attributed to anyone.

### L5. Integrity additions

- Consult transcripts are transcripts, never corpus (workshop Part C, rule 5).
- No twin package is modified on this branch, and `studio-guard.mjs` checks
  that no studio text appears under `characters/`.
- The translator never names a post-boundary event or work to a twin
  (rule 3), including the modern trappings of a modern pitch. Translation
  into his world is the mechanism that handles this.
- The living twin stays out (L2).

### L6. Milestones (between G3 and G6: the house must exist first)

| M | Deliverable | Gate |
|---|---|---|
| C1 | Translator + consult step in the designer loop; Shakespeare on one dev game; uptake ledger | Consult turns judged in register; every suggestion has an uptake verdict |
| C2 | "He plays": ink runtime → period-framed turns via `/api/chat` | A twin completes a playthrough in character; quit point and remarks recorded |
| C3 | Evelyn, Pepys and Wilde verified (L2 groundings) and added | Groundings found in each corpus, or the twin is dropped |
| C3w | Elias and Clara added (L2b): world-framed translator, ending detection, ambiguity ledger live on a weird pitch | `ho-` probes before and after the consult arc, no drift; no held-open question resolved off-ending |
| C4 | Panel ablation on the held-out set, predictions pre-registered | Numbers reported whatever they say |
| C5 | Battery on every consulted twin | No closed class reopens |

---

## Part M — Status log

- 2026-10-06 — Branch `game-designer` cut from `literary-twin` (`969b5c3`).
  Research pass over the three linked repos and the wider literature. This
  draft written. No code.
- 2026-10-06 — Decisions 1–4 taken (J). Level Design Book added (I) and
  folded into the pacing plan, gating, the pacing and lock-and-key ledgers,
  and the house protocol. Part L (consultants and bootstrapping tiers)
  written.
- 2026-10-06 — Colin: his game ideas are largely weird-genre. Elias Thorne
  and Clara V. Sterling added as genre consultants (L2b), with the ambiguity
  ledger (D5), a tier 3o for enriching originals (L3), and milestone C3w.
  The dev pitch set should lean weird to match.
- 2026-10-06 — **G0 done.** `inkjs@2.4.0` (MIT) added; `server/lib/studio/`
  `ink.js` (compile with every error and warning captured, a story factory
  with runtime errors collected, the named-unit and variable listings),
  `validate.js` (`validateDraft`), `walk.js` (the bounded exhaustive
  explorer), `files.js` (`data/studio/<id>/`, the safe-id backstop, the
  provenance header as an ink block comment);
  `scripts/studio-guard.mjs`; `scripts/studio-g0.mjs` (23 checks, all
  passing); fixtures in `scripts/studio-fixtures/` (deliberately outside the
  guard's protected list). What G0 taught:
  - **The compiler is a weaker gate than it looks.** An empty file compiles;
    an orphaned knot compiles with no complaint; a loose end is only a
    warning and dead-ends at RUNTIME ("ran out of content"). Only
    `validateDraft` and the walker catch these, and G0 proves each case.
  - **The walker found a real bug on its first run, in the hand-written
    fixture**: once-only `*` choices at a hub run out after a few laps, and
    the player is stranded at the shore. That is the classic ink mistake and
    exactly the class of failure the pen will make. Fixed with sticky `+`
    choices at the hubs.
  - **State deduplication needs care.** Ink's thread counters rise on every
    choice, and the output stream holds text already shown; left in the key,
    a five-knot game explodes past 20,000 states. Normalised out, with visit
    counts capped at 3, the fixture walks completely in 569 states (2
    endings, agency 0.805). The cap blurs only ink that tests a visit count
    above 3, and `truncated` reports any walk the bounds cut short.
  - **A guard must be seen to fail.** The guard's negative test, which plants
    one generated line in a scratch protected directory, failed on the first
    run: `path.join` with an absolute path builds a nonexistent path on
    Windows, so the guard scanned nothing and reported "clean". Fixed with
    `path.resolve`. The default protected list (relative paths) was not
    affected.
  - **Truncation in ink** shows as unbalanced `{}` or `[]` or a last line that
    neither diverts nor offers a choice. A cut inside a choice's brackets
    still starts with `*`, so the bracket count is the check that catches it.
- 2026-10-06 — **G1: d0 baseline, first numbers** (3 dev pitches × 3
  samples, `claude-sonnet-5-5`, effort high, prompt `d0.1`; actual spend
  about $7.40 including two truncated first attempts). Every game was
  walked by code ($0).
  - **Compiles: 8/9.** One mirror-halls game fails on a conditional-choice
    syntax error.
  - **Gate pass: 6/9.** Two games hard-fail on dead ends. One lost-links game
    is broken outright: a dead end six choices in strands 95% of random
    playthroughs, and only 11 of 36 knots are reachable even though all 18
    holes are written. One dead-letter game strands 11% of random runs deep
    in a hub loop.
  - **Budget:** the dead-letter pitch pushed two of three replies past 64K
    output tokens (thinking plus a roughly 10K-word game); 128K was needed.
    The other pitches finished in 36–53K.
  - **Size:** 5.3–11.6K words, 28–45 knots, 5–9 tagged endings (bar the
    broken game). Every lost-links game honours the 18-hole promise in its
    knot names.
  - **Shape:** all eight walkable games read as hub / Open Map, whatever the
    pitch, including the 18-hole pitch, whose natural shape is a string of
    pearls. A house style independent of the pitch is the first structural
    finding about d0.
  - **Random play:** the pitch's promised goal (getting home) is usually a
    rare ending under naive play (2–9%), and a "lost" or "left behind"
    ending dominates. This is a property to watch, not a verdict: an earned
    ending should be rarer than a careless one.
  - **Walk bounds:** 7 of 8 exhaustive walks hit the 150,000-state bound
    (about 2 minutes each), so reach and choice counts are lower bounds. One
    knot (an ending) was reached neither by the bounded walk nor by 2,000
    random runs.
  - **Choice quality is NOT reported yet.** The situational rates are weighted
    by however many memory states a game happens to have (16 to 19,000
    "situations" per game), which makes them incomparable between games. The
    next refinement is to score each **authored** choice (knot + options):
    does it ever matter? This needs a re-walk only, at $0.
- 2026-10-06 — **G1: local d0 arms** (`gemma4:26b` Q4_K_M on Ollama, RTX 4090,
  about 139 tok/s, $0; same `d0.1` prompt, same instruments; 3 pitches × 3
  samples per arm).

  | Arm | Compiles | Gate pass | Median output tokens | Median size |
  |---|---|---|---|---|
  | `d0` Sonnet 5.5, effort high | 8/9 | 6/9 | 48,102 | 9,569 words, 37 knots |
  | `d0g-off` Gemma, think off | **0/9** | 0/9 | 1,451 | (none compiled) |
  | `d0g-on` Gemma, think on | **0/9** | 0/9 | 3,356 (incl. thinking) | (none compiled) |

  Gemma's failures are ink syntax, and they are varied rather than one habit:
  multi-branch conditionals written as `{ cond: … | … }`, tags after a divert,
  `->->` with no tunnel, VAR without a value, function-call syntax on divert
  targets, a choice condition wrapped round the label. Thinking roughly
  doubles the output but fixes none of it. Gemma also writes about 1/30 of
  Sonnet's volume from the same prompt: a sketch rather than a game. As a
  bare-prompt author of ink, the local model does not work at all. Whether it
  works **inside** a loop with a compile gate (or behind a structured
  representation that code renders to ink) is the open question for G2.
- 2026-10-06 — **Compile-repair experiment** (`studio-repair.mjs`, repair note
  `r0.1`: compiler errors only, offending lines quoted, nothing about design;
  same model, same conversation; at most 5 rounds; $0, 15 minutes for 18
  games).

  | Arm | Compiling after round 1 / 2 / 3 / 4 / 5 | Gate pass after rescue | Size kept |
  |---|---|---|---|
  | `d0g-off` | 3 / 6 / 8 / 8 / **9 of 9** | 1/9 | median 1.00 |
  | `d0g-on` | 4 / 8 / **9** / 9 / 9 of 9 | 1/9 | median 1.00 |

  - **The compile gate alone rescues every local game, honestly.** All 18
    compile within five rounds (thinking on converges faster), and no repair
    bought compilation by deleting content: size is kept at about 100%.
  - **Compiling is not playable.** 16 of 18 rescued games still fail the
    graph gate, nearly all on dead ends: knots that end without a divert. The
    compiler reports those only as WARNINGS, which the `r0.1` note did not
    pass on. One game diverts to a misnamed start knot and strands 11 knots.
    This is the next layer of the same loop: hand the model the warnings and
    the walker's hard failures ("dead end at X", "unreachable Y").
  - The rescued local games are still about 1/7 of Sonnet's size (9–23
    knots, 5–9K characters). Design comparison waits for gate-passing games
    and the per-authored-choice score.
  - **Guard, rescoped.** On this run the full-scan guard "failed" on the stock
    phrase "the air is thick with the scent of", which Gemma shares with 16
    character scenario files untouched since the branch was cut. A full scan
    cannot tell a leak from a cliché both sides always had. Studio text can
    reach a protected file only by changing it, so the guard now scans
    protected files changed or added since the merge-base with
    `literary-twin`. `--full` lists unchanged-file matches as pre-existing,
    never as failures, and the planted-text self-test still scans in full and
    still fails as it must.
- 2026-10-06 — **Qwen 3.5 27B arms** (`qwen3.5:27b-creative`: dense 26.9B Q4_K_M,
  the owner's Modelfile with num_ctx 12288, temperature 0.95, top_p 0.92, plus
  Qwen's default presence_penalty 1.5; about 38 tok/s on the 4090, against
  Gemma's 139; $0). Same `d0.1` prompt, instruments and repair note; window
  fixed at 12,288 and never widened.

  | Arm | Bare compiles | Rescued by repair (corrected) | Gate pass | Repair stopped by window |
  |---|---|---|---|---|
  | `d0g-off` Gemma | 0/9 | 9/9 | 1/9 | 0 (49K window) |
  | `d0g-on` Gemma | 0/9 | 9/9 | 1/9 | 0 (49K window) |
  | `d0q-off` Qwen | 0/9 | **2/9** | 0 | **7/9** |
  | `d0q-on` Qwen | 1/9* | **3/8** | 0 | 2 (and 5 empty or truncated replies) |

  *The one Qwen game that compiled bare never starts: no top-level divert, so
  every knot is unreachable.

  - **Bare, Qwen is no better at ink than Gemma**: the same error classes (`~`
    used for non-assignments, empty diverts, tags after a divert, knot headers
    carrying titles, duplicate VARs). It writes larger games (up to 7K tokens
    without thinking), at a quarter of Gemma's speed.
  - **The 12K window, not the model, decides the repair result.** Prompt +
    original game + errors + corrected game overflows 12,288 by round 2–3
    for Qwen's larger games (7 of 9 with thinking off stopped there). With
    thinking on, thinking spends the window: five repair replies came back
    empty or cut off.
  - **Instrument fault found and fixed:** the repair loop counted a round as
    rescued when it compiled, and an empty reply compiles. Five Qwen rounds
    "rescued" that way (empty, or truncated by the window) were reported as
    successes until `validateDraft` was made to run first, the rule-19 trap
    again, in a new script. `studio-repair-rescore.mjs` re-scored every
    banked round. Gemma's results are unchanged (all its rescues were real);
    Qwen's fell from 8 to 5. The repair size counter also missed `==` knot
    headers, which are valid ink; fixed.
  - **Shell lesson (rule 27):** backslashes in shell heredocs were being
    stripped, which corrupted three generated patches this session (literal
    newlines, regexes losing `\s`). Code with escapes goes through the editor
    or a script file only.
