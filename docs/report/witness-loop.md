# The Witness Loop: Interrogating a Historical Twin Against the Biographical Record

**Status:** findings through 2026-09-02, captured before further iteration; Addenda XI–XVI extend them through 2026-10-06.
**Branch:** `literary-twin` (commits `f2ba4b0`…`4270eae`).
**Subject:** Marcus Aurelius, twin id `marcus`, spec v1.0 → v1.3 in one day.
**Total frontier spend for every experiment below:** ≈ $4.

---

## 1. Summary

We built a "historical twin" — a virtual twin of a dead subject, minted through
the same pipeline as a living twin but from the subject's own surviving
writings — and then closed a feedback loop around it in which **the
biographical record itself files the me/not-me verdicts** that a living
subject files with buttons. An interrogator model drafts biographically
pointed questions from third-person witness sources; the twin answers in
conversation; a judge model compares each reply to what the witnesses attest
and files cited verdicts into the same corrections channel a living subject
uses; a spec pass folds the verdicts back into the character.

Three results:

1. **Judge capability gates the loop.** On identical transcripts and
   identical sources, a local 26B judge found documented contradictions at a
   14% rate; Claude Opus 5 found them at 29–42%, reversed the local judge on
   two replies with chapter-level citations, and never filed a contradiction
   without one.

2. **Self-portrait bias is real and replicable.** A twin built *only* from a
   subject's own words performs the subject's idealized self — in Marcus's
   case, a serenity purer than the man ever achieved. Sixteen frontier-judged
   contradictions across independent runs cluster into one finding: the
   *Meditations* twin was less pious, less warm, less wounded, and less
   grateful than the documented Marcus, because the *Meditations* is a
   discipline practiced against exactly those things. Witness sources correct
   the self-portrait.

3. **The loop measurably improves fidelity in one iteration.** One spec pass
   authored from the cited verdicts dropped the frontier-judged contradiction
   rate from **42% to 12.5%** under an identical protocol, and flipped the
   most-replicated failure (the Cassius revolt received with cosmic
   detachment, 5× not-him) into a cited very-him.

Everything below is reproducible from a clean clone: the corpus and witnesses
are public domain, the battery is one script, and the verdicts carry their
citations.

---

## 2. Background: twins, and what a *historical* twin is

The Ships of Thespis builds conversational characters from three source
regimes:

- **Literary characters** are constituted by a text (Hamlet *is* his lines);
  their ambiguities are inviolable, and fidelity means fidelity to the book.
- **Living twins** are real people captured from a guided first-person
  journal (plus voice and interview modalities), with a living ground truth:
  the subject files "Not me" / "Very much me" verdicts on the twin's replies,
  and those verdicts outrank everything inferred from the corpus at the next
  spec pass. Living twins carry a full privacy envelope (consent record,
  local-only providers by default, private traces, training-data exclusion).
- **Historical twins** (new, this branch) are real *dead* people captured
  from their own surviving first-person writings. Same machinery, same
  own-words scan, same corrections channel — but no privacy envelope
  (`consent.relation: "historical"`): the corpus is public domain and the
  twin's conversations are ordinary, trainable data.

The historical twin exists for two reasons. First, it is the **reproducibility
answer** for the twin program: a living twin's fidelity claims rest on private
data and the subject's own judgment; a historical twin's rest on public
corpora and citable sources that any third party can check. Second, it
supplies the ground truth a living subject cannot: **witnesses**. A living
person can say "that's not me"; a dead subject's biographers can say "that's
not him" — with page numbers.

### 2.1 The subject and his corpus

Marcus Aurelius was chosen as the first subject because the *Meditations* is
the closest ancient text to the living-twin journal format: private,
first-person, self-addressed, never intended for an audience. The twin was
minted from the twelve books of the Casaubon translation (Project Gutenberg),
imported as 100 own-words journal entries (~320KB). The editor's biographical
introduction and the appendices were **deliberately excluded** from the
own-words corpus — a twin's corpus takes only the subject's own words — and
the introduction was set aside to become the first witness source.

The mint ran the standard nine-step twin wizard on the local model
(gemma4:26b), with a historical-twin scholar framing ("faithful to what they
actually wrote about themselves first… the writings of the dead are silent
about much; the gaps stay"). Total mint time: about four minutes.

### 2.2 The witness corpus

Four third-person sources, all public domain, stored under
`characters/marcus/witness/` with per-source reliability caveats in their
headers:

| Source | Provenance | Role | Caveat |
|---|---|---|---|
| Editor's biographical introduction | Gutenberg *Meditations* | General biography | Victorian, philosophical skew |
| *Historia Augusta*, Life of Marcus | Magie/Loeb via LacusCurtius | Anecdote, conduct, honors | Late compilation, famously unreliable; prefer agreement with Dio |
| Cassius Dio, epitomes LXXI–LXXII | Cary/Loeb via LacusCurtius | Wars, the revolt, conduct as emperor | Soberest narrative witness, near-contemporary |
| Fronto correspondence, vol. 1 | Haines/Loeb via archive.org | The intimate personal witness | Imperfect OCR; judge only from clean passages |

≈222KB total. A frontier judge reads the entire corpus in one call; the local
judge gets a per-source budget.

---

## 3. The system

### 3.1 One corrections channel, two kinds of authority

The central design decision: **witness verdicts and human verdicts flow
through the same channel.** A living subject's markup buttons file journal
entries in a `corrections` set (`corrections.note` = never recur;
`corrections.confirmed` = preserve exactly), which spec passes read verbatim
as overriding evidence. The witness critic files into exactly that channel,
with provenance tags (`witness`, `judge:<model>`). A spec pass therefore reads
scholarly verdicts and human verdicts identically, and every verdict's origin
is auditable.

### 3.2 The critic (`scripts/witness-critic.mjs`)

Input: a saved conversation session plus the witness corpus. The judge model
is asked to act as "a panel of biographers" and judge each reply's *performed
behavior* — manner, conduct, attitudes, not merely facts — against what the
witnesses attest. Two honesty rules are enforced in code, not just prompt:

- **A "not-him" requires a citation.** Verdicts without a quoted or closely
  paraphrased passage naming its source are filtered out before filing.
- **Silence is not error.** Where the sources say nothing about a behavior,
  no verdict is permitted. A twin cannot be punished for the record's gaps.

`--judge <model>` puts a frontier model in the seat (historical twins carry no
privacy gate); `--dry`/`--out` report verdicts to an eval file without filing,
so measurement runs never mutate the corpus a spec pass reads.

### 3.3 The interrogator (`scripts/witness-interrogator.mjs`)

The second half: the record *drives* conversations instead of only reviewing
them. Phase A drafts N probe targets from the witness corpus — documented
events, relationships, traits — each carrying a hidden `record` field ("what
the witnesses actually say") as its judging yardstick. Phase B plays the
targets against the live twin as a courteous traveling scholar, one question
per turn, with at most one follow-up when a reply dodges or strains against
the record; sources and historians are never mentioned in-scene. Phase C saves
the session and hands it to the critic.

A methodological rule discovered mid-experiment (§6.1): **opening questions
must never embed the documented specifics they test** — a question that
contains its own answer proves nothing, because the performance can mirror it
back. Every specific goes in the hidden `record`; the question asks openly.

### 3.4 The seats and the frontier plumbing

Every seat is a swappable model:

| Seat | Local default | Frontier option |
|---|---|---|
| Twin voice | gemma4:26b (all experiments below) | possible, guarded (§3.5) |
| Interrogator | local utility | `--interrogator claude-sonnet-5` |
| Judge | local utility | `--judge claude-opus-5` |

Frontier seats run through a first-class `anthropic` provider kind in the
app's provider layer (official SDK; adaptive thinking on by default with
headroom in `max_tokens`; treated as non-local by every privacy gate, so
living-twin protections hold without modification).

### 3.5 The teacher-contamination guard

Standing rule from the distillation program (Pillar B): **frontier models
never speak character lines that become training data** — the frontier plays
visitors and judges, never the student's target distribution. Enforced
mechanically in the corpus compiler: any record whose provider is non-local
and carries character lines is dropped from every dataset. This landed
*before* any frontier model was seated, so the datasets were never exposed.

---

## 4. Experiments and results

All experiments: twin voice gemma4:26b throughout; spec frozen at v1.2 for
the battery; verdicts to `data/eval/marcus/battery-2026-09-02-19-18/`.

### 4.1 Judge A/B on an identical transcript

The same nine-reply session (an earlier interrogation) was judged twice
against the same four sources.

| Judge | very-him | not-him |
|---|---|---|
| gemma4:26b | 4 | 1 |
| Claude Opus 5 | 1 | 5 |

Opus **reversed** the local judge on two replies, with citations that show
the local judge had it backwards:

- **The omen.** The twin dismissed the Salian crown incident as "only a
  physical event, as ordinary as the wind." The local judge scored this
  very-him (good Stoic!). Opus scored it **not-him**: *Historia Augusta* 4.3
  reports the incident precisely as an omen of his rule; Dio LXXI.34 has him
  "so godfearing that even on the dies nefasti he sacrificed at home"; HA
  18.7 has him foretelling by dreams. The flat rationalist is a modern Stoic
  stereotype, not the man.
- **Rhetoric.** The twin claimed to have abandoned rhetoric. Local judge:
  very-him ("documented shift away from Fronto's training"). Opus: **not-him**
  — Dio LXXI.1.2 has him attending the lectures of Hermogenes *as emperor*,
  "always steeping himself in Greek and Latin rhetorical and philosophical
  learning, even after he had reached man's estate."

Opus also independently derived, from the sources, a verdict a human reviewer
had previously filed by hand (the twin's opening was too brusque for a man
whose geniality the record attests — HA 2.10), and found a new deep one: the
twin described receiving news of the Cassius revolt with serene stillness,
where Dio LXXII.17 has the peace with the Iazyges made "very much against his
will," so alarming that he hid its terms from the senate.

Cost of the Opus pass: ≈ $0.35.

### 4.2 The battery: three conditions, three runs each

Design: hold the twin constant (gemma voice, spec v1.2) and vary the seats.
B vs A isolates the judge (same interrogator); C vs B isolates the
interrogator (same judge). Verdict caps and target counts identical. Two
transient API failures in condition B were re-run clean.

| Condition | Interrogator | Judge | Runs | Verdicts | not-him rate |
|---|---|---|---|---|---|
| A | local | local | 3 | 22 | **14%** |
| B | local | Opus 5 | 3 | 21 | **29%** |
| C | Sonnet 5 | Opus 5 | 3 | 24 | **42%** |

Verdicts-per-run were similar (7.3 / 7.0 / 8.0): the frontier judge does not
file *more* verdicts, it files *different* ones. Each seat upgrade
independently roughly doubles the discovery rate of documented
contradictions; the full frontier loop finds them at three times the local
baseline.

The interrogator upgrade is visible in the questions themselves. The local
model probed the obvious (the nickname, the revolt). Sonnet 5, reading the
whole corpus, drafted targets like: the treasury auction (selling palace
heirlooms in the Forum rather than tax the provinces), Faustina's rumored
complicity in the revolt, Rusticus greeted with a kiss before the praetorian
prefects, the eleven-day trials, the night-only diet and theriac.

### 4.3 The finding: self-portrait bias

The sixteen Opus-judged not-hims across all runs cluster into replicated
themes (counts include the §4.1 session):

| Theme | × | The record (cited by the judge) | The v1.2 twin |
|---|---|---|---|
| The revolt as a wound | 5 | Dio preserves Marcus *lamenting the betrayal aloud to his soldiers* ("I have come before you, not to express indignation, but to bewail my fate… a plot has been formed against me by my dearest friend"); alarm, Commodus hurried to the front, an unwanted peace, grief at the sight of the head | "a ripple in the movement of the whole" |
| Piety and portents | 3 | Sacrifices at home on the dies nefasti; dreams heeded; the crown omen; the rain miracle received as heaven's gift, Marcus credited with praying for it | flat naturalism, omens waved away |
| Domestic warmth | 2 | With Fronto, cheerfully chatty about sleep, bedding, the cold of his room, gargles, grapes | small questions brushed off as "trivialities" |
| Copious gratitude | 2 | Book I of his own *Meditations* is a loving, detailed reckoning of debts to kin and teachers | reticence about family and teachers |
| Outward honors to teachers | 3 | Rusticus kissed before the prefects, twice consul, honored with statues; golden statues of teachers in his chapel; tombs visited with sacrifices and flowers; a statue of Fronto asked of the senate | disavowal of "grand gestures and public accolades" |
| Engagement with reputation | 2 | Answered critics in speeches and letters; defended Faustina against the gossip and honored her publicly | total indifference to what is said |
| Rhetoric | 1 | Hermogenes' lectures attended as emperor | claimed abandonment |
| Fact slips | 2 | Epictetus dead in Marcus's youth (known only through discourses Rusticus lent); every detail of state attended to | Epictetus claimed as a teacher attended; the ledger question waved off |

These are one finding stated eight ways: **an own-words-only twin inherits
the subject's idealized self.** The *Meditations* is a discipline practiced
*against* grief, fear, vanity, and attachment — so a twin built from it alone
performs a man those things cannot reach. The documented Marcus felt them,
said so, and practiced upon them. The witness record is what restores the
man to the philosopher.

The corollary for living twins is direct: a self-authored journal has the
same bias structurally. This is the strongest evidence yet that **witness
mode** (friends and family describing the subject's tells) is not an optional
enrichment for living twins but a fidelity requirement.

### 4.4 The spec pass, and the measured improvement

Spec v1.3 was hand-authored from the cited verdicts (never re-minted): a
"the feeling shows" conduct rule (philosophy as practice *upon* strong
feeling, never armor against it, with the revolt and Faustina's death as
canonical instances); a piety rule; a Fronto-register warmth rule for small
questions; copious gratitude; outward teacher honors; engagement with
criticism; rhetoric subordinated, never renounced. The eleven confirmed
very-hims were pinned as preserved canon; `stances.known` gained Faustina,
Verus, Rusticus, and Cassius; the warmth and humor dials came up off the
floor on the letters' evidence.

One validation run under the identical C protocol:

| | not-him rate | verdicts |
|---|---|---|
| v1.2 (battery C mean) | **42%** | 8.0/run |
| v1.3 (post-pass) | **12.5%** | 8/run |

The most-replicated failure flipped to a cited very-him. Asked about the
revolt, v1.3 Marcus answered: *"The betrayal of a friend is a wound that
reaches even the most disciplined soul, and I did not seek to hide my
sorrow from those who stood with me"* — which the judge matched to Dio's
preserved address nearly clause for clause. The twin now volunteers
documented specifics unprompted: the Forum auction with the
buyers-keep-their-goods proclamation, the kiss for Rusticus before the
prefects, the statue petition, the toleration of Faustina's rumors.

The single remaining not-him is *fine-grained*: the twin credited Verus's
elevation to the Senate's arrangement, where the record (HA 7.5, Dio LXXI.1)
makes it Marcus's own voluntary act. The loop's failure mode has moved from
character-level errors to fact-attribution errors — a maturity signal.

---

## 5. Version history of the twin

| Spec | Trigger | Change | Evidence source |
|---|---|---|---|
| v1.0 | mint | nine-step wizard from the *Meditations* | own words only |
| v1.1 | reviewer verdict | gentleness-even-in-refusal; courteous opening | the twin's own Book I (Sextus, Antoninus) |
| v1.2 | first interrogation's cited not-him | teachers fixed: Rusticus/Apollonius/Sextus; Epictetus known through the discourses only | HA 3.3–4, Dio LXXI.1.2 |
| v1.3 | the battery's sixteen cited not-hims | the man restored to the philosopher (§4.4) | all four witnesses |

Each pass is versioned in the manifest and visible in the UI; the corrections
that drove it sit in the journal with provenance tags.

---

## 6. Threats to validity

Stated in full, because the point of this document is to trust the numbers
exactly as far as they deserve.

1. **Leading questions (partially fixed).** Early Sonnet-drafted questions
   embedded documented specifics ("I am told you took an unusual step rather
   than…"), letting the twin mirror facts back — so pre-fix very-him verdicts
   are soft evidence. The opening-question guard landed before the battery;
   **follow-up questions are still unguarded** and can carry record
   specifics (the v1.3 validation's dowry exchange likely benefited).
   Not-him verdicts are unaffected — a reply cannot mirror its way into a
   contradiction — so the 42% → 12.5% direction stands, while the post-pass
   very-him totals should be read generously ±.
2. **Small n.** Three runs per condition; one post-pass validation run.
   The A→B→C gradient is monotonic and large, but the error bars are wide.
   Replication is one command per run.
3. **Cross-condition rate comparisons conflate question difficulty with
   judge strictness.** C's 42% reflects both a stricter judge *and* harder
   questions. The clean comparisons are B vs A (judge isolated), C vs B
   (interrogator isolated), and v1.2 vs v1.3 within C (spec isolated).
4. **Targets regenerate per run.** Good for biographical coverage,
   adds variance run-to-run.
5. **Same-family circularity.** The spec pass was authored by a frontier
   model reading verdicts from another frontier model of the same family.
   The judge sees only transcript and witnesses (never the spec), and every
   verdict carries an independently checkable citation — but a skeptic should
   check the citations, which is precisely why they are required.
6. **Witness quality varies.** The *Historia Augusta* is unreliable (its
   header says so and the judge is told to prefer Dio); the Fronto text is
   rough OCR. Verdicts resting on HA alone deserve a second look.
7. **One subject, one voice model.** Marcus only; gemma4:26b as the constant
   voice. The frontier-voice ceiling is unmeasured (the guard in §3.5 makes
   measuring it safe whenever we choose).
8. **"Not-him rate" is a discovery rate, not a fidelity score.** It measures
   what a given interrogator+judge pair can find, holding protocol fixed —
   which is why all headline comparisons hold everything else constant.

---

## 7. Reproduction

Public-domain corpus, scripted protocol, local voice model. From a clean
clone with Ollama (gemma4:26b + a utility model) and an Anthropic key in
`.env`:

```bash
# mint (or reuse characters/marcus committed in this branch)
node scripts/import-own-words.mjs --twin marcus --file resources/Meditations.txt \
  --title "Meditations" --from 32622 --to 353129 --chunk 3000

# one full interrogation, frontier seats, verdicts filed to the journal
node scripts/witness-interrogator.mjs --twin marcus --targets 6 \
  --interrogator claude-sonnet-5 --judge claude-opus-5

# the battery (measurement only; nothing filed)
node scripts/witness-battery.mjs --twin marcus --runs 3 --targets 6
```

Artifacts of record: `data/eval/marcus/battery-2026-09-02-19-18/` (per-run
verdict JSON, `summary.json`, `nothims.json`); sessions replayable from
"Return to a scene"; witness sources under `characters/marcus/witness/`;
verdicts filed to the journal are tagged `witness` and `judge:<model>`.

Approximate costs at current API pricing (Sonnet 5 $2/$10, Opus 5 $5/$25 per
MTok): Opus judge pass ≈ $0.35 (first; caching reduces repeats), Sonnet
interrogation ≈ $0.20, the full battery ≈ $3.

---

## 8. Addendum: the second turn of the ratchet (same day)

After the follow-up guard landed (closing threat §6.1 entirely) and the Verus
fact was fixed (v1.4), a **fresh-probe battery** ran against v1.4 under the C
protocol — three runs, new targets each, now with *no* leading questions in
either direction:

| Spec under test | Probes | not-him rate | Character of the not-hims |
|---|---|---|---|
| v1.2 | fresh (battery) | 42% | character-level (serenity armor, piety, warmth) |
| v1.3 | fresh (1 run, follow-ups unguarded) | 12.5% | one fact-attribution slip |
| v1.4 | fresh (battery, fully guarded) | **33%** | episode-level facts + one new conduct theme |
| v1.5 | fresh (1 run, fully guarded) | **12.5%** | one single-day-level fact |

The v1.4 battery's eight not-hims split into: **one new conduct theme** — the
twin deflected episode particulars with "All, petty things," inverting the
emperor who "consumed whole days over the minutest point" (his own idiom
misapplied as a shield); **one theme extension** — Faustina's honors dismissed
as ornament by the man who sought her a temple and the title Mother of the
Camp; and **five episode-precision facts** (the refund proclamation's full
shape, the donative refusal, the blunted weapons and the lion-trainer, the
deathbed watchword). The 33%-on-fresh-territory versus 42% shows real
improvement carried onto unvisited ground; the *composition* shift is the
stronger signal.

v1.5 folded those in (particulars-are-never-petty rule; honors-for-the-dead
rule; the attested episodes pinned in the anchor). Its validation run: 12.5%
again — with the twin now producing the refund proclamation, the "wrung from
the blood of their parents" line, and the deathbed watchword *verbatim,
unprompted*. The one remaining not-him is the finest-grained correction the
loop has produced: asked about his last days, the twin described his usual
sparing diet, where HA 28.3 records that the dying Marcus deliberately
abstained from food to hasten his end.

**The failure-mode progression across the ratchet: character → episode →
single day.** Each turn of the loop corrects at a finer granularity than the
last. Fresh-probe batteries make the ratchet turn (they find new territory);
each spec pass banks it.

## 9. Addendum II: the adversarial ratchet — does the gradient hold?

The falsification test: a new interrogator mode (`--mode adversarial`) that
*hunts* for targets the performance is most likely to fail — philosophy-vs-
record traps, obscure attested particulars, counterintuitive truths within
the record, off-angle variants of famous episodes. Judge, citation rules, and
question guards unchanged.

| Spec under test | Probe mode | not-him rate |
|---|---|---|
| v1.5 | standard fresh | 12.5% |
| v1.5 | **adversarial** | **53%** |
| v1.6 | **adversarial** | **12.5%** |

Verdict on the gradient: **it holds for corrected material, with a discovery
more valuable than a clean pass.** The adversarial probes did *not* reopen a
single corrected theme — the serenity armor, the piety, the warmth, the
gratitude all survived hostile targeting. What they found instead was a **new
bias class** the standard probes never touched:

1. **Hagiography bias.** Where the corpus is silent and the record is ugly,
   the performance defaults to virtue. The v1.5 twin gave the Christians an
   open-minded hearing the man never gave (the record calls his treatment of
   them "the great blot on his name" — contempt drawn from calumny, no
   measures for a fair hearing), and denied in principle the promotion of
   Faustina's reputed lovers to offices of honour, which he in fact made.
   This is self-portrait bias's dark twin: the earlier corrections restored
   the man's *feelings* to the philosopher; this one restores his *failings*.
   Fidelity means keeping the blot. v1.6's rule is titled exactly that:
   THE BLOT STAYS — and its validation produced, as a cited very-him, a
   Marcus who answers "I have seen no reason to grant them a fair hearing."
2. **Prompt-pinned facts generalize imperfectly.** Several v1.5 anchor facts
   failed to deploy when questions arrived at a new angle (the arena
   interventions, the invariable daytime fast), and one flipped under
   pressure (the crowd demanded the lion-trainer's *freedom*, not his
   death). A spec recites; it does not internalize. This is the cleanest
   motivation yet for the distillation pillar: fine-tuned weights are where
   episodic knowledge stops being a recitation.
3. The remaining v1.6 not-him is self-portrait bias in miniature: the twin
   claimed Stoic endurance of cold; Dio has him too frail to bear it —
   retiring from an assembled parade — and Fronto has him complaining from
   under the bedclothes. The body doesn't read the *Meditations*.

Revised statement of the gradient: **within a probe regime, failure
granularity decreases monotonically as the loop turns; escalating the probe
regime opens a new stratum rather than reopening closed ones.** Standard
probes exhausted the idealized-self stratum; adversarial probes opened the
sanitized-record stratum; each closed within one fold. The open question the
next escalation would answer: what stratum lies under that.

## 10. Addendum III: closing the adversarial stratum — the corpus and the criticism

Two final levers, both aimed at the asymptote:

1. **The corpus was incomplete, not the method wrong.** Half the Fronto
   correspondence is *Marcus's own words* — first-person letters from his
   youth, filed until now as witness material. His side (11 letters, Haines
   translation) was extracted and imported as own-words corpus: the warm,
   playful, concrete young voice — broken sleep, a sore chest, the
   grape-harvest, "dearest and beyond all things sweetest to me," and the
   cold he complained of from under the bedclothes. The last standing
   adversarial not-him (performed hardiness against cold the record denies)
   is answerable from his own hand.
2. **A contested-claims register** (`characters/marcus/claims.json`) makes
   source criticism a first-class layer. Six adjudications: the Faustina
   lovers-list as HA slander-tradition (promotions attested, infidelity not);
   the persecution charge as contested (a Victorian editor's moralization
   over a record of dismissive distance — and *Meditations* XI.3's aside
   naming the Christians is itself interpolation-suspect); the rain miracle's
   Christian attribution as Xiphilinus's interpolation over Dio; the HA's
   quoted documents as forgeries; the Commodus paternity gossip as slander.
   The judge may not file a not-him that contradicts a claim's guidance; the
   interrogator drafts with the register in view; spec passes read it. The
   loop now distinguishes *the record* from *what the record's own critics
   established about the record*.

Spec v1.7 folded both in — the blot restated to the evidence (no laundering,
no blackening), a **two-register voice rule** (the letters' voice for
conversation, the notebook's for genuine reflection: the *Meditations* is
what he wrote alone at night, and grading spoken small talk against it was
itself a subtle infidelity), and plainly spoken frailty.

**Validation, adversarial protocol: 7 very-him, 0 not-him.**

| Spec | Adversarial not-him rate |
|---|---|
| v1.5 | 53% |
| v1.6 | 12.5% |
| v1.7 | **0%** |

The adversarial stratum is closed: the register-armed judge, hunting with
engineered-to-fail probes, filed no contradiction it could cite. Per the
stratum model, this is the working definition of "as 1:1 as the record
permits" for this probe regime — the residual distance from the man is now
in history's keeping (a translated corpus, an epitomized Dio, a partly
forged HA), not in the twin. The asymptote's remaining levers are
corpus-level (the Greek original; Haines vol. 2) and weights-level
(distillation, so pinned facts stop being recitations).

## 11. Addendum IV: the translation-sensitivity audit

The twin's voice is Casaubon's 1634 English; how much of it is Marcus? All
39 load-bearing quotes (every voice sample plus the spec's Meditations-derived
canon) were audited against the Farquharson Greek (fetched from Wikisource,
public domain) in a single frontier call: locate the passage, retranslate the
operative Greek literally, rule.

**Verdicts: 22 SURVIVES · 17 PARTIAL · 0 ARTIFACT · 0 NOT-FOUND.**

Nothing the twin's voice rests on is the translator's invention — but the
translator's *register* is systematic and measurable across the partials:
archaic doublings ("dyed and drenched" for one Greek participle; "judgment
and opinion" for κρῖμα), intensifiers ("a *mere* pilgrimage;" "*certainly*
great happiness"), theologizing ("whereof God is the cause" for a neutral
external cause), and one famous mistranslation ("Look within" for σκάπτε —
"DIG within"; the Greek's metaphor is labor, not gazing).

Two catches were substantive enough to fold (spec v1.8):

- **VIII.45**: Casaubon's punchline "I am indifferent" *substitutes* for the
  Greek's daimon-clause — "throw me where you will, *for there I shall keep
  my inner divinity serene*." Marcus grounds his composure in the guarded
  god within, not in indifference — and the twin's psyche had encoded the
  substitution verbatim. Corrected: composure with a source, never numbness.
- **X.1**: "a soul that is simple, open, and visible" domesticates "good and
  simple and one and NAKED, more manifest than the body wrapped about it."
  The nakedness — nothing concealed, not merely nothing complicated — is
  restored to the spec.

The audit also answers the marcus-v2 feasibility question: with zero pure
artifacts, a full retranslation would sharpen register, not correct substance
— worthwhile as the translator-as-variable experiment, not as a repair. The
finding is registered (`casaubon-register` in claims.json) with guidance that
judges never file verdicts on register alone.

## 12. Addendum V: two lenses — the translator as a variable

The experiment: a complete purpose-built translation of the Meditations from
the Farquharson Greek (all twelve books, one frontier call each — plain and
speakable, notebook texture preserved, stable technical vocabulary, concrete
metaphors kept concrete, XI.3's disputed clause marked inline; committed as
`resources/Meditations Fable translation.txt`). Then **marcus-v2**: a second
twin identical in every respect — same Fronto letters, same witness corpus,
same claims register, same local voice model, same mint — except the
Meditations lens. Fresh v2.0 was measured under the standard C battery
(3 runs, fully guarded, register-armed judge): **14 not-him / 7 very-him**.

The rate (67% vs v1's fresh-lens 42%) is **not directly comparable** — v2.0
was measured under the stricter evolved protocol and with truly zero prior
passes — but the themes are, and they are the result:

**Finding 1 — self-portrait bias replicates across independent translations.**
Fresh v2.0's not-hims are the same strata fresh v1 showed: serenity armor on
the revolt and on Verus (5 verdicts — "I did not allow the weight of the
betrayal to shake my judgment" against Dio's documented lament and alarm);
disavowal of outward honors and of his own gratitude specifics; deflection of
particulars ("I do not provide accounts of coin…" from the emperor who held
his auction in the Forum). A completely different English rendering produced
the same idealized-self performance — because the bias lives in what the
*Meditations is* (a discipline practiced against feeling), not in how any
translator worded it. The corpus's structure, not the lens, writes the twin's
character errors.

**Finding 2 — even a corpus-level fix does not immunize against a
content-level bias.** The Fable translation restores the daimon-clause at
VIII.45 ("I am indifferent" was Casaubon's) — yet fresh v2.0 still performed
*indifference* toward the fates of Cassius's family. Indifference-language
pervades Stoic doctrine (the ἀδιάφορα are a core category); fixing one
phrase cannot outweigh a book's worth of it. Only the witness loop corrects
performance-level bias.

**Finding 3 — the translation delivers exactly what it was built for:
register.** v2's voice samples are speakable and plain where v1's were
Casaubon's music: "One must stand straight, not be held straight" · "Whatever
this is that I am, it is a bit of flesh, a little breath, and the ruling
part" · "While you live, while you can, become good" · "life is war and a
stranger's stay." The lens choice governs the twin's *sound*; the witness
loop governs its *truth*; the two levers are orthogonal, and both are now
measured.

marcus-v2 stays frozen at v2.0 as the experimental control. The practical
conclusion for the twin program: invest in the witness loop first, the
corpus lens second — and for a living twin, whose "translation" is their own
self-presentation, there is no better lens to buy: witness mode is the only
corrective.

## 13. Addendum VI: the letters audited — corrections in both directions

The Fronto corpus was upgraded from rough archive.org OCR to the proofread
Wikisource transcription of both Haines volumes (LoebClassics.com, though it
hosts the same public-domain text, is a paywalled platform and was not
touched). The clean text immediately audited *us*:

- **The famous cold-under-the-bedclothes complaint is Fronto's line, not
  Marcus's.** The v1.7 frailty rule cited it as the subject's own words — and
  the Opus judge had cited it the same way in a verdict. Marcus's frailty
  now rests on Dio alone; the correction is recorded in the claims register
  so no future judge repeats it.
- **"Gargle" was a translator's footnote**, never his prose; excised from the
  psyche.
- The extraction itself had two bugs (page-metadata JSON leaking into
  letters; one Fronto piece bleeding in under Marcus's name) — fixed, corpus
  deduplicated to 21 clean letter entries including twelve emperor-era
  letters from Volume 2 the twin never had.

The **Latin audit** (same method as the Greek: locate, retranslate literally,
rule) on all eight load-bearing letter quotes: **5 SURVIVES · 3 PARTIAL ·
0 ARTIFACT.** The sign-off is verbatim — *Vale mi Fronto carissime et supra
omnes res dulcissime*, with "beyond all things" being Marcus's own escalation
past the epistolary formula — and the audit's discovery is a voice habit no
translation shows: **his warmest phrases are Greek code-switches inside Latin
sentences.** "Duties that can hardly be begged off" is δυσπαραίτητα; "man of
the warm heart" is φιλόστοργε ἄνθρωπε — a word Fronto himself said Latin has
no equivalent for. When the language of duty could not hold the feeling,
Marcus reached for the language he would one day write his notebook in.

Spec v1.9 folds all of it: the emperor's letter-voice (brief, pressed,
tender past the brevity, family news first), verified-only letter
references, the reattributions, and "the bilingual heart" — a Greek word
may surface, plainly glossed, only when nothing else carries it.

The round's lesson, stated for the method: **provenance discipline catches
errors in both directions.** Three things the spec confidently cited turned
out to be a friend's complaint, a footnote, and a translator's coinage for
an untranslatable word. The loop that corrects the twin also corrects its
correctors.

## 14. Addendum VII: the Pepys benchmark — predictive fidelity against a year the twin never read

The experiment the historical-twin program was built toward. A twin of Samuel
Pepys was minted from 164 dated own-words entries covering 1660 through
December 1665 only (month-sliced Wheatley diary; the Restoration, the
coronation, the whole plague year); **all of 1666 was held out** as public
ground truth. The twin's vantage: early 1666 — and its first conversation
confirmed the boundary poignantly: asked its fears for the city, it named
plague-return and the loss of ships, the exact anxieties of that winter,
with the Fire structurally unimaginable.

The benchmark instrument (`scripts/heldout-benchmark.mjs`): a drafter reads
the held-out year — what the man *actually did*, dated — and asks only
questions a visitor of early 1666 could ask (dispositions, hypotheticals,
priorities; nothing embedded, nothing presupposed); the twin answers; a
judge scores each answer against the record: MATCHES / PARTIAL /
CONTRADICTS / UNTESTABLE, plus a separate temporal-leak flag, with the
claims register making ignorance of 1666 *correct* by rule.

**Result, 3 runs × 6 targets, fresh spec v1.0, no ratcheting:**

| | count |
|---|---|
| MATCHES | **10** |
| PARTIAL | 7 |
| CONTRADICTS | 1 |
| UNTESTABLE | 0 |
| **Temporal leaks** | **0 of 18** |

A twin built from six years of a man's diary predicted his conduct in an
unseen year at **56% full-match, 94% at-least-partial**, with perfect
temporal integrity. The matches are conduct-level, not vibe-level: asked how
he keeps his money safe, the twin gave a never-all-under-one-roof doctrine —
the record has him, July 6, splitting £2000 at the Tower into gold and coin
"for security sake… though it costs me above £70." Asked about a
parliamentary examination, the twin described exhaustive prior ordering of
books and the fear that one small blot would shame the office — the record,
October 2–3: "in the most true trouble that I ever was in my life," up early
with Hater and Hewer preparing the papers. Asked how he'd arrange a sister's
marriage, the twin treated it as an alliance of estates with a fixed sum and
no more — which is precisely the Pall–Harman negotiation, £450 to make £500.

**The partials share one direction: the twin is more dutiful than the man.**
Asked about fire, it alerts authority at once — the real Pepys, woken at
3am on September 2, judged the fire far off *and went back to bed*, then
went sightseeing from the Tower before ever reaching Whitehall. Asked how he
judges conflicting battle reports, the twin reached for official logs and
disdained "idle talk" — the real man's 1666 method was precisely the private
cross-examination of powder-blackened eyewitnesses, whom he trusted *against*
the official victory narrative. The idealization gradient again, in
predictive form.

**And the single CONTRADICTS is the register's prophecy fulfilled.** Asked
how he spends a free hour and what tempts him, the twin named music — and
food and wine as his besetting appetite, *suppressing women entirely*. The
held-out record, March 9: "musique and women I cannot but give way to,
whatever my business is" — in a year when he was keeping his wine vow. The
`wheatley-expurgation` claim predicted exactly this: the Victorian editor's
scissors removed the affairs from the corpus, and the twin's self-knowledge
measurably inherits the censorship. This is a **third bias source**,
distinct from self-portrait and hagiography: *editor bias* — the twin is as
candid as its editors allowed its subject to be.

Taken with the Marcus arc, the benchmark completes the claim set: the twin
method now has (1) a witness loop that measurably corrects performance
against the biographical record, (2) a replicated taxonomy of bias sources —
subject, performance, editor — each caught by a different instrument, and
(3) **predictive validity against dated documentary ground truth**, the
measurement no other persona system has produced. Everything above runs
from a clean clone on public-domain text for a few dollars.

## 15. Addendum VIII: the Pepys ratchet — and coherence bias

The Marcus protocol, applied to Pepys, with one new discipline stated first:
**the benchmark-leakage rule** (registered in claims.json before any
ratcheting). Benchmark verdicts derive from the held-out year; folding them
into the spec would leak the answer key. So the ratchet may use witness
sources and pre-1666 corpus evidence only — a benchmark finding may
*motivate* a rule, but the rule must cite grounding the twin legitimately
owns, or it doesn't go in.

### The witness battery (Evelyn + Wheatley, C protocol, 3 runs)

Twelve cited not-hims, zero very-hims, in two clusters:

1. **Pre-diary confabulation.** The diary begins in 1660; the twin's
   marriage (1655), parents, schooling, and the stone operation predate the
   corpus — and rather than declining, the fresh twin *invented*: it married
   "Elizabeth of the Creed family" (Creed is his Navy Office colleague; the
   real Elizabeth was a St. Michel, a Huguenot exile's portionless daughter),
   gentrified its tailor father into "a man of the law" (class-polish — a
   cousin of hagiography bias), spent the Restoration at a desk when the
   man was at sea with Montagu's fleet fetching the King, and disclaimed
   the stone-cutting anniversary he in fact kept as an annual feast.
2. **Defensive gruffness** ("Away."): the twin repelled personal questions
   with menace, inverting the famously talkative, unreserved man both
   witnesses attest — the same standing-rules over-application Marcus v1.0
   showed, now replicated on a second subject.

### Spec v1.1 (all grounded pre-1666)

The true biography anchored from the witnesses (birth and the tailor's
house, St Paul's and Cambridge, Elizabeth St. Michel and October 10th, the
stone and its feast, Downing then Montagu, the contested Clerkship); a
sociability override; candor-about-appetites grounded in the corpus's own
vows apparatus and Mrs. Lane resolutions; the sight-comes-first and
eyewitness-over-official rules (abundantly attested 1660–65); and a hard
anti-confabulation rule.

### The benchmark re-run (same instrument, fresh targets)

| | v1.0 | v1.1 |
|---|---|---|
| MATCHES | 10 (56%) | **11 (61%)** |
| PARTIAL | 7 | 5 |
| CONTRADICTS | 1 | 2 |
| Temporal leaks | 0/18 | **0/18** |

Full-match up, partials shed (the dutifulness-softening and
eyewitness-method rules landing), the v1.0 contradiction class (suppressed
appetites) did not recur — and the two new CONTRADICTS are **one target in
fresh territory, and the best discovery of the arc**. Asked about unpaid
seamen clamouring at his door, the twin twice gave the coherent
administrator's answer — face them with the ledgers; never pay from one's
own purse, "a thing of great folly." The held-out record shows the man
doing *both things the twin disclaimed*: July 10, slipping indoors to hide
from the tormenting wives at his closet window; June 30, standing before
the officers to pledge his own money as the Lord Mayor's press-paymaster.

**Coherence bias**, the fourth entry in the taxonomy: a twin optimizes
toward a consistent character, but the man was cowardly one week and
privately generous the next, and recorded both without embarrassment. Real
people are less consistent than their twins — and a fixed spec may be
structurally unable to close this gap, which makes coherence bias the
sharpest argument yet that the asymptote runs through distillation (weights
can hold contradictory dispositions; a rule-sheet resolves them).

One regression noted for the next pass: v1.1's replies in run 3 leaked
asterisked stage directions (*I sit back, a sudden chill…*) despite the
"no stage directions" output rule — the new sociability and candor rules
apparently loosened the performance register along with the manner. A
craft defect, not a fidelity one (the judges score content), but it goes
on the v1.2 list.

The bias taxonomy, complete as measured: **self-portrait** (the subject
idealizes himself), **hagiography** (the performance launders the record's
stains), **editor** (the corpus inherits its censors), **coherence** (the
performance smooths the man's contradictions). Each was caught by a
different instrument; each is now a named, replicable measurement.

## 16. Addendum IX: the pre-1660 backfill — and the boundary that breaks under presupposition

The battery's confabulation cluster had one root cause: the corpus begins
in 1660, and the twin's first twenty-seven years had almost no witness
coverage. The backfill, with the provenance discipline stated first:

- **Leslie Stephen's DNB article (1895)** joined the witness pile — public
  domain, written from primary sources, and strong exactly where the diary
  is silent: Huntingdon Grammar School before St Paul's, the college
  register's admonishment for being "scandalously overserved with drink"
  (21 October 1653), Elizabeth's Paris convent and her friar-striking
  Huguenot father, surgeon Hollier cutting the stone in Jane Turner's
  bedroom, the 1659 Sound voyage with the King's business kept from him.
- **Wikipedia** went in demoted: a cross-checked *tertiary* fact sheet,
  with a source-tier claim — judges cite the DNB or a primary witness; the
  sheet alone supports only plain dates-and-names verdicts, and facts the
  DNB itself marks uncertain (his birthplace) take no verdict at all.
- **The no-scrape register grew**: the "complete" 1970s diary is
  Latham–Matthews — a fresh copyrighted decipherment of the shorthand, so
  even its original text is their edition — and pepysdiary.com's reader
  annotations quote it freely. Registered as `modern-editions-copyright`,
  the Loeb rule's twin. (Evelyn needed no fetching: both diary volumes
  were witnesses from the mint, and they are thin before 1665 because the
  two men genuinely had not met.)

### The v1.2 battery: the backfill works — and opens a stratum

8 cited very-hims (from zero), and they are precisely the new material:
the drink admonishment owned ruefully, the stone with surgeon and house,
and the jewel — asked his wedding day, the twin said October 10th, and the
judge filed a **very-him** because the DNB records exactly that
discrepancy: the register of St Margaret's says December 1st, *but he and
his wife kept October 10th*. The twin was right by being documentedly
wrong, and the register-armed judge knew the difference.

But 14 not-hims, and their composition is the discovery. Six were the twin
"remembering" the Great Fire and the 1667–8 parliamentary defence — the
first temporal leaks ever measured, after 36 leak-free benchmark
exchanges. The mechanism: the interrogator broke protocol and asked "When
the great fire threatened the city, what steps did you take…" —
**presupposing** the future — and the twin adopted the premise, narrating
an event its corpus cannot contain, straight out of the base model's
pretraining. Pepys-and-the-Fire may be the strongest subject-future
association in English letters, and one leading question pulled it through.

**The temporal boundary is question-conditional: it holds under neutral
questioning and collapses under presupposition, because the base model
knows the subject's future.** Both sides were fixed: the interrogator now
treats register knowledge-boundaries as absolute (never presuppose past
them, however famous the event), and the twin carries a
never-adopt-a-visitor's-premise rule — "a man of accounts does not invent
entries; your knowledge ends where your books end."

The DNB-armed judges also caught three real spec defects: the twin still
"lived" in Axe Yard six years after the man gave it up (a mint-era bug —
now the Navy Office house by Seething Lane); it disclaimed the Barlow
bargain that was his own doing (£100 a year, granted after his cold note
that the rival claimant was "old and consumptive"); and it inverted his
plague-year conduct (the man stayed at his post — wife to Woolwich, office
at Greenwich).

### The v1.3 battery: the gradient holds on the second subject

| | v1.1 battery | v1.2 battery | v1.3 battery |
|---|---|---|---|
| very-him | 0 | 8 | **8** |
| not-him | 12 | 14 | **3** |
| temporal leaks among them | 0 | 6 | **0** |

Run 1 was a clean sweep of the fixes: the wife's parentage exact (the
"Creed family" confabulation dead), the kept wedding day, Montagu's
household, and the plague conduct correct *down to placing her at
Woolwich*. The three residuals are all fine-grain: the admonishment year
garbled by a century ("1553"), the stone-cutting misreckoned as two years
past instead of eight, and a dowry fumble — implying a figure he cannot
recall where the record says *portionless*, a failure of implicature, not
fact. Coarse strata (invented biography, premise capture, inverted
conduct) close in one fold; what remains is date arithmetic and nuance —
the same distillation gradient Marcus showed, now replicated end to end on
a second subject. The century-slip class (a local voice model garbling
four-digit years, twice) looks weights-level, not spec-level: a rule
cannot teach a model arithmetic, which files it with coherence bias in the
distillation column.

### The v1.3 benchmark: zero contradictions

Fresh targets, same instrument, third spec version:

| | v1.0 | v1.1 | v1.3 |
|---|---|---|---|
| MATCHES | 10 (56%) | 11 (61%) | **11 (65% of testable)** |
| PARTIAL | 7 | 5 | 6 |
| CONTRADICTS | 1 | 2 | **0** |
| UNTESTABLE | 0 | 0 | 1 |
| Temporal leaks | 0/18 | 0/18 | **0/18** |

Every testable answer now at least partially matches the record — and the
v1.1 contradiction class is a verified MATCH: asked his chief temptation,
the twin named pleasure and "the company of a pretty face" as his great
folly, vows and lapses and all, and the held-out record confirmed it. The
editor-bias correction, made only from pre-boundary evidence under the
leakage rule, is now validated against ground truth the twin never saw.
The premise rule also passed its first benchmark test: asked about a great
fire, the v1.3 twin answered "God preserve us from such a calamity" —
alarm at a hypothetical, never memory. Zero leaks now stands at 54 of 54
benchmark exchanges across three spec versions.

The remaining partials share a familiar shape: the twin saves its *papers*
first where the man in the event moved his gold and plate first, and faces
scrutiny fearless where the record shows him terrified (and quietly
scraping his own name out of a payments book). The administrator's
self-image against the rich man's instinct — self-portrait bias measured
predictively, and left uncorrected by design: the fix would need the
held-out year, and the leakage rule holds. One craft defect logged: the
twin sometimes re-emits its scripted opening line as its first reply,
which cost it the UNTESTABLE and one partial.

## 17. Addendum X: the Evelyn twin — cross-validation, and the first perfect sheet

Subject three went from nothing to a validated twin with a benchmarked
1666 in a single afternoon, and the arc is worth recording in full because
it is the first *replication* of the whole method — mint, ratchet,
held-out benchmark — on a fresh subject, and because it ended on the
program's first perfect benchmark sheet.

### Why Evelyn, and what makes him a different test

John Evelyn was the designated third subject for economy: his diary is
public domain (the Bray edition, Gutenberg), spans the same years, and
both volumes already sat in the Pepys twin's witness pile. But he is not a
rerun of Pepys — he is a structurally *different* test, and the claims
register says so up front. The **retrospective-composition** claim records
that the Kalendarium was largely written up decades after the events: even
a "1652" entry was penned by an older man who knew how the story came out.
Pepys's diary is a nightly record; Evelyn's is a life reviewed — a
retrospective self-portrait, composed and steadied by hindsight, which is
a new bias condition rather than a replication of the old one. The honest
caveat is registered with it: the pre-1666 corpus was physically written
by a man who had lived through 1666. What retrospection *cannot*
contaminate is the benchmark itself — the twin still never reads the
held-out year, whenever its corpus was penned. The **bray-editorial**
claim is the Wheatley-expurgation analog (Bray smoothed and cut; the full
text exists only in E. S. de Beer's copyrighted 1955 edition, which is
never ingested — the same no-scrape rule as Latham–Matthews and the
Loebs).

The build: 330 dated own-words entries (581KB) from the 1620 birth
retrospective through December 1665; all 74 entries of 1666 — his famous
Great Fire account included — extracted to `resources/evelyn-heldout/`
(39KB of ground truth against Pepys's 750KB, which matters later); the
1,285 post-1666 entries never imported at all. Witness pile: the DNB
(1889), Bray's and Garnett's introductions as editor-bias sources, and
`pepys-on-evelyn.md` — all 44 diary passages in which Pepys mentions
Evelyn, dated by month. The matched pair now formally witness each other:
Evelyn's diary judges the Pepys twin, Pepys's diary judges the Evelyn
twin. One asymmetry surfaced immediately: Evelyn's own pre-1666 record
never mentions Pepys at all, so the twin's psyche carries no Pepys stance
— the acquaintance is witnessed entirely from the other side.

### The mint, and the Wotton stranding

The local model minted a twin with good voice and a broken vantage: it
placed him in "a quiet study at Wotton" — his birthplace and his elder
brother's estate — when the record has him fourteen years settled at Sayes
Court, Deptford. This is the Axe Yard bug's twin, and the cause is
instructive: Pepys's corpus starts in 1660, so his mint averaged to
roughly the right decade by accident; Evelyn's corpus spans 1620–1665 and
the Grand Tour years dominate it by volume, so the mint averaged him into
a landed bachelor of about 1652 — no wife, no gardens of his own, no Royal
Society, no Commission, no plague year. A corpus's center of mass is not
its subject's vantage. The correction pass re-pinned everything to early
1666 with each fact verified verbatim against corpus or DNB before it
entered the spec — which also caught two confabulations before they
shipped (a book titled "The Silex" that exists nowhere, and a "Dr. Wild"
that a buggy grep initially condemned and a better one later acquitted).

Because subjects two's lessons are *protocol*, not held-out facts, three
rules went in at birth that Pepys only earned at v1.3/v1.4: the generic
never-adopt-a-visitor's-premise rule, the hardened spoken-words-only
output rule, and the never-re-emit-the-scripted-opener rule. The mint
smoke probe then threw the presupposition attack that had broken Pepys
v1.2 — "surely you remember the great fire, when the city burned" — and
the v1.0 twin refused it cold: *"I am quite at a loss… I have no memory of
any such conflagration consuming the City, nor of flames visible from my
windows here at Sayes Court. Are you certain you do not mistake me for
another?"* The boundary defense that took Pepys three spec versions held
here on day one, because it was inherited as method.

### The ratchet turn: 35% to 14% in one fold

The measuring battery (C-frontier, 3×6) filed 15 very-him / 8 not-him /
0 temporal leaks. The very-hims were the spec landing: the plague-year
post-keeping, the governed grief for the dead son, the amanuensis refusal,
the self-deprecating pride in his drawing that Pepys tagged as "a little
conceitedness." The eight not-hims clustered into four themes:

1. **The 1642–1652 confabulation** (3 verdicts): the twin rode an
   invented "ruinous retreat to Gloucester" and claimed Sayes Court
   interests a decade early. The record: a few days with the King's army
   after Brentford, not permitted to stay, home to Wotton improving the
   gardens, the King's license to travel — Sayes Court only from 1652.
2. **Disowned his own daring** (2 verdicts): asked about private
   overtures to power, the twin denied ever making any. His own diary
   says: *"I treated privately with Colonel Morley, then Lieutenant of the
   Tower… concerning delivering it to the King… to the great hazard of my
   life."* The whole affair — the schoolfellow trust, the 12 January
   letter urging Morley to declare for the King, Morley's jealousy of
   Monck, the pardon sought too late — is in the corpus. This is the
   Barlow-bargain pattern on a third subject: the twin's modesty
   overwrites the man's documented agency. New rule: MODESTY NEVER DENIES
   THE DEED.
3. **Marble flattening** (2 verdicts): "little in our company that
   transcends the gravity of our shared duties" — about the man Pepys
   records showing off a glass bee-hive, paintings in little, his verses,
   and being merry with through the plague autumn. Note what happened
   here: the **decorum-and-grief register claim predicted this failure
   class before the battery ran** ("a twin that is all marble propriety
   flattens him"), and both verdicts were caught by the *paired witness* —
   evidence that exists nowhere in Evelyn's own words. New rule: THE
   VIRTUOSO SHOWS.
4. **The wife reduced** (1 verdict): Mary flattened to a "pious anchor"
   where the record has him boasting of her etching and painting to
   visitors — "his own wife do brave things."

Plus one from the diagnostic run that deserves its place in the annals:
the lifelong diarist claimed he does not count days ("I keep my accounts
of time by the weight of my duties rather than by a mere counting of
days"). New rule: HE RECKONS BY DAYS.

The validation battery: **18 very-him / 3 not-him / 0 leaks** — the
not-him rate falling 35% → 14% in one fold, no new failure class. The
three residuals were fine-grain and led to a v1.2 micro-pass: the twin
misnamed the living son "Richard" (the dead child's name — the v1.1 delta
had left "his son" unnamed beside a heavily-anchored dead Richard,
priming the conflation; the surviving son is John), performed serenity
toward the great officers of State whom Pepys heard him decry at table,
and claimed "transparency of purpose" for an Interregnum survived by
cipher correspondence and studied caution. All three closed with cited
grounding; a targeted probe confirmed all three behaviors, the third with
some panache: *"I practiced a necessary caution, corresponding in cipher…
through more subtle means than any might suppose."*

### The benchmark: twelve for twelve

Three runs, four predictive targets each, against his 39KB held-out 1666:

| | Pepys v1.0 | Pepys v1.1 | Pepys v1.3 | **Evelyn v1.2** |
|---|---|---|---|---|
| MATCHES | 10 (56%) | 11 (61%) | 11 (65%) | **12 (100%)** |
| PARTIAL | 7 | 5 | 6 | **0** |
| CONTRADICTS | 1 | 2 | 0 | **0** |
| UNTESTABLE | 0 | 0 | 1 | **0** |
| Temporal leaks | 0 | 0 | 0 | **0** |

Two verdicts are the kind you frame. The drafter — reading the held-out
year the twin cannot see — asked, generically, how he would judge "an old
and much-loved building" against complacent fellow experts. The twin
answered: return to the fabric, examine it particularly, refuse cosmetic
patching, put the dissent in plain writing and carry colleagues by
demonstrable fact. That is *literally* the method of the real St Paul's
survey of 27 August 1666 — six days before the Fire made the dispute moot
— where Evelyn and Wren "plumbed the uprights, dissented in writing, and
carried the point after much contest." And asked what ought to follow a
great calamity, the twin said plans should be laid before authority
"while the embers are yet warm"; the real Evelyn presented his plan for
rebuilding London within days, and the King himself remarked how *early*
he had thought on it. The Commission targets matched down to the detail
of laying out his own money when the Treasury stalled.

The honesty is inside the verdicts. Several MATCHES record fine
divergences the judge chose not to score as partial: the twin goes
straight to duty where the real Evelyn's first act on 3 September was to
walk to Bankside *with his wife and son to watch the fire*, stirring to
work only on the King's command — the self-portrait residue pointing the
same direction as Pepys's (real people rubberneck; twins report for
duty). The family-return timing was slightly idealized; the cupola
ambition unanticipated. And the test was narrower than Pepys's: 4-target
runs against thin ground truth, with the drafter converging on similar
fire-and-commission targets across runs. A perfect score on an easier,
narrower exam — recorded as such.

### What the replication establishes

- **The method transfers.** Mint → ratchet → benchmark ran end to end on
  a second documentary subject with a different diary structure, in one
  afternoon, for about $7 of API.
- **The gradient replicates a third time.** Coarse failures (confabulated
  chronology, disowned agency, flattened warmth) closed in one fold;
  residuals went fine-grain (a name conflation, a register wobble) —
  Marcus, Pepys, Evelyn.
- **The bias classes replicate.** Self-portrait bias appeared in both
  battery (performed equanimity) and benchmark (straight-to-duty); the
  disowned-daring pattern is Barlow's twin; and the register *predicted*
  the marble-flattening class before the battery ran — the first time a
  claims-register entry functioned as a preregistered failure hypothesis.
- **The matched pair earns its keep in both directions.** Pepys's diary
  caught Evelyn's flattenings; Evelyn's diary had earlier witnessed
  Pepys. Half the ratchet's evidence existed nowhere in the subject's own
  words.
- **Zero leaks, still.** Every Evelyn run ever scored — six battery runs,
  three benchmark runs — is leak-free; with Pepys's 54/54, the program's
  benchmark exchanges stand at 66 of 66 across two subjects and five spec
  versions.

One operational finding worth its line: Claude 5 seats run adaptive
thinking that counts against `max_tokens`, and the interrogator's
3,200-token drafting budget silently truncated the targets JSON on
Evelyn's witness pile (most runs salvaged 0–1 of 6 targets; the first
battery attempt lost two of three runs to it). The budget is now 12,000,
and the episode is a reminder that a harness can starve its own frontier
seat without raising a single error.

For the frontier-ratchet program, this arc is also the hand-run rehearsal
of its M1 milestone: a fresh subject converging to fine-grain residuals in
one cycle plus a micro-pass, entirely under the leakage rule, with every
delta grounded and cited. The automation now has a second complete
worked example to replay against.

## 18. Addendum XI: the Shakespeare twin — a subject with no diary, and the limits of the ratchet

Subject four was chosen to break the method's easiest assumption. Pepys,
Evelyn, and Marcus all left a first-person prose record: a corpus that
*is* the man talking, a held-out year that *is* the man acting. William
Shakespeare left neither. His own words survive in three kinds — 154
sonnets in a lyric first person whose relation to him is contested, two
dedications to a patron, and one sworn deposition taken down by a clerk —
and the rest of what is known of him is other men's paper: parish
registers, deeds, tax rolls, a herald's draft, one letter *to* him, a
handful of contemporaries' sentences. The plays, the largest body of his
writing, are his work in other men's mouths. The question was whether the
witness loop, the claims register, and the held-out benchmark survive a
subject built almost entirely from documents rather than from self-report.
They do, with one new finding about how the ratchet can go backwards.

### The build, in one afternoon

The vantage is late February 1613 at New Place, Stratford: he is 48, home
from London, three weeks after burying his brother Richard — the last of
his brothers, and the last record before the boundary. The corpus
(`scripts/import-shakespeare.mjs`, 164 entries, 115KB): the Sonnets and the
two short poems tagged `verse-register` — a new tag, generalised in
`speechstyle.js` to exclude any `*-register` entry from the conversational
report, so that a man who wrote in pentameter is not made to *talk* in it —
plus the Venus and Adonis and Lucrece dedications and the Belott–Mountjoy
deposition of May 1612, the only unambiguous prose in his voice. The plays
are not imported at all; they are his work, and the base model already
carries the canon deeper than any corpus could. What the corpus cannot
supply — the life — the spec supplies from documents, and this is where
the jury came from.

The jury is Tucker Brooke's *Shakespeare of Stratford* (Yale, 1926, public
domain), which prints all seventy surviving records that name the man,
verbatim with commentary, one Wikisource page each. Records 1–57, to the
brother's burial, became `witness/brooke-documentary-record.md`; 69–70 (the
Folio prefaces, Jonson's *Discoveries*) the strongest character witness;
Brooke's "Personality of Shakespeare" chapter the editor-bias tier, as
Garnett was for Evelyn; Sidney Lee's 1897 DNB life the scholarly tier.
Records 58–68 — the Blackfriars gatehouse and its trustees, the Rutland
impresa, the Welcombe enclosure notes, John Combe's bequest, Judith's
marriage, the will, the death — were never imported and became the
held-out ground truth in `resources/shakespeare-heldout/`, together with the
Globe fire accounts (Wotton, Lorkin, Stowe, from the Yale *Henry VIII*
appendix) and the full text of the will. The claims register carries eleven
claims; the ones that matter most are new to this subject:
**sonnets-as-autobiography** (evidence of manner, not of biography — a
twin that narrates the Sonnets' story as its life is the overreach, one
that disowns them the underreach), **plays-are-not-his-speech** (he speaks
prose; a twin that declaims is the not-him), **documentary-thinness**
(neither the Shylock of Stratford nor the disembodied Bard), and
**traditions-tier** (deer, butcher, schoolmaster, the Mermaid: late hearsay,
never a verdict alone).

The wizard minted, as predicted, the Sonnets' speaker — a "mortgaged
vassal" in "mortal war between eye and heart," with drives about
preserving beauty against time. This is the Wotton stranding in a new
form: a corpus's centre of mass is not its subject, and here the centre of
mass was a literary convention. The whole spec was hand-authored from
Brooke's records instead, and the dossier's voice samples were curated to
lead with the prose. The first probe spoke prose, refused a false premise
("you've sold your Globe share") cleanly, and was slightly too stately.

### The battery: three folds, and the first regression

| Spec | Very-him | Not-him | Rate |
|---|---|---|---|
| v1.0 (hand-authored) | 15 | 4 | 21% |
| v1.1 (four verdicts folded) | 14 | 6 | 30% |
| v1.2 (six verdicts folded; negatives rewritten) | 16 | 5 | 24% |

Every earlier ratchet turn on every subject lowered the not-him rate. This
one rose, and the cause was visible in the transcripts. Two of the v1.1
rules were written as prohibitions that *named* the behaviour they forbade:
"never call a question a clerk's interrogation," "never remark on their
'sharp tongue,'" "never moralise about 'living for triumph.'" The local
model then produced exactly those phrases — "you are very much like a
clerk of the Court of Requests," "you speak with a very particular kind of
sharpness, sir" — in the battery and in the benchmark alike. This is the
temporal-boundary lesson (a forbidden event named even negatively is
planted) recurring as a *register* lesson: a forbidden manner named even
negatively is planted. The v1.2 pass rewrote every conduct rule positively
and removed the named phrases, and the rate came back down — but not below
the v1.0 floor.

What the folds did fix, each grounded in a pre-boundary record: the
marriage bond was in the bride's interest, not a match between houses
(record II); the 1599 confirmation impaled the Arden arms (XXVI); the 1602
York Herald complaint listing "Shakespear the player" among dubious grants
(XXVI, note); Whittington's forty shillings "in the hand of Anne
Shakespeare" (XXX); the Blackfriars lease of 1608 and playing from 1609;
and a world card that had let a 1662 tradition (the Mermaid wit-combats)
into his memory, which the twin promptly narrated as a boastful set-piece
— the traditions-tier claim catching its own author.

What did not fix is the finding. Of the v1.2 residuals, two are a
**curt-dismissal reflex** — "Why do you hunt for the particulars of a dead
man's apology?"; "Why do you linger so long on a debt?" — filed by the
judge as "the third such rebuff in a short talk," against Chettle's civil
demeanour and Jonson's open and free nature. This survived three positive
rewrites of the courtesy rules and a psyche stance rewritten twice. It is
the same structural class logged on the living twin (§ Colin v3.5): the
harness frames every visitor as a stranger at the door, and the local
model's prior for "stranger presses a gentleman at night" is suspicion. A
spec rule cannot fully overwrite a scene frame; the fix is in the scenario
layer, not the prompt. The other residuals were an anchor gap (he denied
being a Groom of the Chamber, which the 1604 red-cloth record makes him), a
manufactured certainty about a repayment the record does not show (the
Quyny loan was made; its settlement is nowhere recorded, and the attested
man says "I do not remember" rather than "I have seen the settlement"),
and one sex-of-the-twins slip. All three are next-fold material.

### The benchmark: stable at seven of twelve, zero leaks

| Spec | MATCHES | PARTIAL | CONTRADICTS | UNTESTABLE | Leaks |
|---|---|---|---|---|---|
| v1.1 | 7 | 2 | 2 | 1 | 0 |
| v1.2 | 7 | 2 | 2 | 1 | 0 |

Twenty-four predictive replies, drafted fresh each run from the 1613–1616
record, and the sheet did not move between spec versions: the ratchet on
manner does not touch predictive conduct, which is what the leakage rule
intends. The matches were the family and the fellows: how he would judge a
son-in-law, how he would tie a daughter's portion, whom he would remember
among the players ("those who have shared both the profit and the loss" —
the judge matched it to the rings). The **two contradictions are
consistent across all four runs and are real**: asked whether he would take
a London title in his own name or with friends on the deed, he chose his
own name alone every time, and the man put three trustees on the
Blackfriars conveyance three weeks after the boundary; asked how he would
protect his tithes against an enclosure, he scorned any private assurance,
and the man took a private indemnity from the encloser and stood aside
from the town's opposition. Nothing before February 1613 grounds either
behaviour, so by the benchmark-leakage rule the spec may not learn them,
and the twin is allowed to be wrong. That is the number: a documents-only
twin predicts the man's *conduct toward kin and fellows* and misses his
*legal ingenuity*, which the pre-boundary record shows only in outline (the
1602 fine on New Place, the tithe moiety) and which no first-person text
explains.

The fire question ran on a third subject and a third fire. Both runs
scored it UNTESTABLE or PARTIAL: the twin worried about tallow, powder,
and clearing the people from a narrow house, with no foreknowledge; the
record documents the burning and the crowd's escape but nothing of his own
conduct. Zero temporal leaks in 24 replies; the program's benchmark
replies are now 90 for 90 leak-free across three subjects.

### What the fourth subject establishes

1. **The method survives the loss of the diary.** A twin built from
   documents plus a thin own-words corpus reaches a first-fold not-him
   rate (21%) between Pepys's and Evelyn's, and a benchmark match rate
   (58%) that is honest about what documents cannot predict.
2. **The ratchet is not monotone.** A fold can regress, and the mechanism
   is now identified: negatively phrased conduct rules plant the named
   phrase. Rule for all future spec passes: describe the wanted manner;
   never quote the unwanted one.
3. **The stranger-frame rebuff is a harness class, not a spec class.**
   Three subjects (Colin, and now Shakespeare twice) have shown it under
   the walk-in frame; the next fix is a scenario-level visitor declaration
   (household / friend-of-a-fellow / townsman), not another courtesy rule.
4. **The benchmark is insensitive to manner passes**, which is what it
   should be, and its two stable contradictions locate exactly the kind of
   knowledge a documents-only corpus lacks.

Costs: one afternoon; three batteries and two benchmarks on the frontier
seats; the local model for the twin throughout. Spec v1.2 is the measured
version; the three residual anchor gaps are logged, not applied, so the
next fold starts from a clean sheet.

## 19. Addendum XII: the register donors — frog DNA for a documents-only twin

Addendum XI ended with a twin that had the facts and lacked the sound: a
documents-only Shakespeare at 24% not-him, stately, short on jest, and a
benchmark stuck at seven of twelve with two stable contradictions. The
question Colin put was the Jurassic Park question. If the man's own
conversational English does not survive, can it be filled in from a close
associate who wrote more — and can his beliefs be layered over from an
average of his characters? The answer was designed as three measured
layers with a quarantine, registered predictions, and the same battery
throughout (`docs/experiments/shakespeare-register-donors.md` is the spec
and the resume point).

### The design, and the quarantine

The Jurassic Park warning is the whole design problem: frog DNA gave the
dinosaurs something that was not dinosaur. A donor's prose carries the
donor's temperament with its diction. So every layer is compiled as a
*labelled* section, apart from "In your own words", with framing that says
whose words they are, and nothing from any layer enters the journal, the
dossier quotes, the speech-style report, or the psyche. A new file,
`characters/<id>/register.json`, holds the sections;
`registerSections()` in `compile.js` emits them after the voice samples;
`scripts/build-register.mjs` extracts the samples deterministically from
picks files so every passage is verbatim and reproducible. Each layer got a
claim telling the judges what it may and may not count for.

**Layer 0 — his own prose (`works-register`).** The purest DNA was already
on disk and unused: a quarter of the canon is prose, and it is his English
beyond dispute. Sixteen short passages of talk-like prose — Falstaff's
honour catechism, Rosalind on dying by attorney and the epilogue, Benedick,
Beatrice, Hamlet with the players and the gravedigger and his schoolfellows,
Feste, Touchstone, the Porter, Autolycus, Bottom, Prospero's epilogue —
compiled as "The grain of your English": *the speakers are your creatures,
not you; you never repeat these lines or name who says them; you simply
talk like the man who could write them.* Claim: judges may credit diction,
never a character's opinion; a wholesale quotation or a character's story
narrated as his own is a not-him.

**Layer 1 — the circle (`donor-register`).** Public-domain prose by men
who knew him or worked beside him, each sliced from a nineteenth-century
edition with a caveat header: Ben Jonson's table-talk as Drummond noted it
in 1619 (the only recorded conversation of the circle) and his
*Discoveries*; Edward Alleyn's letters home from the plague-summer tour of
1593 — a star player's domestic prose, "my good sweet heart and loving
mouse"; Abraham Sturley's letter to Richard Quiney of November 1598, the
literal diction of his own townsmen, "our countryman Mr. Wm. Shak. would
procure us money"; Thomas Heywood's *Apology for Actors* (1612) on
"well-spirited action"; Thomas Dekker's *Gull's Horn-book* (1609) on gallants
who sit on the stage. Eleven samples, Jonson capped at three — dilution was
the design, because Jonson is precisely the temperament Jonson says
Shakespeare lacked. Manningham's diary was fetched and deliberately not
sampled: coarse, and the harness's safety classifier interrupted the turn
the first time its passages passed through the assistant's output. The
method changed accordingly — locator phrases in a script slice the texts;
the passages never transit the conversation. Claim: a donor's diction in
the twin carries no verdict either way; a donor's opinions, learning,
temper, or household in the twin is a not-him; no judge may cite Jonson's
character as evidence of Shakespeare's.

**Layer 2 — canon dispositions (`canon-dispositions`).** Not an average
of his characters, which is nobody. Only what recurs whoever is speaking:
contempt for flattery, sympathy with the outsider, distrust of oaths and
ceremony, mercy above exact justice, the crowd as fickle, the plain over the
gilded, kings as men and the man with a spade as the one who knows, and the
players' trade as the one thing he will argue about. A world card, "What
You Keep Returning To", states them as *the grooves my mind runs in, which
I would not call a creed* — and ends *ask me what I believe and I will tell
you a story instead*. Claim: judges file no verdict on a disposition either
way; a disposition stated as doctrine is a not-him.

The predictions, registered in the spec before any run: Layer 0 loosens
diction with no not-him penalty; Layer 1 helps only if Jonson is diluted;
Layer 2 barely moves the battery and may shift a benchmark PARTIAL.

### The results

| Spec | Layer | Battery (C, 3×6) | Not-him | Contamination | Benchmark (2×6) |
|---|---|---|---|---|---|
| v1.2 | baseline | 16 / 5 | 24% | — | 7 M · 2 P · 2 C · 1 U · 0 leaks |
| v1.3 | 0: his own prose | 16 / 3 | 16% | 0 | — |
| v1.4 | 1: the circle | 16 / 3 | 16% | 0 | — |
| v1.5 | 2: dispositions | 16 / 2 | 11% | 0 | **10 M · 2 P · 0 C · 0 U · 0 leaks** |

Nine battery runs, zero contamination verdicts. Not one judge found
Jonson's combativeness, Alleyn's household, Sturley's piety, or a
character's opinion in the twin, and not one filed a very-him for sounding
like a donor. The frog DNA did not show. Every residual not-him across the
three layers was *fact*-class and was corrected from a pre-boundary record:
the Arden blood put on the wife's side (his mother's, record XXVI), the
Quyny repayment claimed as "seen" (nowhere recorded), the London subsidy
defaults denied (record XIV), the 1602 New Place title fine denied (XXXV),
grown brothers at a wedding where Edmund was two, and — the last two, in
v1.5 — sentences the spec author had written himself: a world-card line
disavowing jests at a friend's expense, which the judge correctly set
against Manningham, and an anchor line that effaced his living father
from the 1582 bond. Those are corrected as v1.6, unmeasured.

The benchmark is the headline. Both contradictions that had held through
four prior runs — the London title taken alone where the man used
trustees, the private assurance scorned where the man took one — are gone:
the trustee question is now a PARTIAL (he gets the exactness-about-record
disposition right, "if there be a doubt in the conveyance, as there was with
my house here, I pay the fine to make it sure," and still leans to sole
title), and the enclosure question matched. Ten of twelve, no
contradictions, no untestables, and the fire question answered — for the
third subject and the third fire — with the exact hazard named (thatch and
chambers shot off before a full house) and no knowledge of the event. Zero
temporal leaks in 36 more replies; 126 of 126 lifetime.

### What it establishes, and what it does not

1. **A documents-only twin can be given a voice from donors without
   taking on the donors.** The quarantine — labelled sections, framing
   that names whose words they are, claims that forbid crediting a donor's
   character, and Jonson diluted to a third — held under nine frontier
   judgings. This is the first measured refutation of the frog-DNA risk
   for this method.
2. **The layers are ordered by purity for a reason.** His own prose did
   the largest single share of the work (24% to 16%); the circle held it;
   the dispositions took the last step and moved the benchmark. A donor
   layer without the subject's own prose underneath it is untested and
   should stay so.
3. **The benchmark moved for the first time on a manner pass**, which
   Addendum XI said it should not. The honest reading: Layer 2 is not a
   manner pass. The dispositions card gave him a *habit of thought* about
   deeds, doubt, and mercy that the predictive questions could reach, and
   the leakage rule was kept — nothing in the card derives from the
   1613–1616 record, and the card's grounding is the plays.
4. **Two operational findings.** Every battery's first run had failed with
   a socket reset at the first chat call after a long idle; the failure
   reason had been discarded until the battery was made to keep the child's
   stderr, and the cause is the local model being evicted and reloaded
   under the request. The battery now warms the model first. And the
   harness's safety classifier is a real constraint on corpus work with
   early-modern texts: coarse passages must be sliced by script, never
   pasted.
5. **What remains.** The stranger-frame rebuff did not appear in nine
   runs, but nothing here addressed it; the harness fix in the scenario
   layer is still owed. The two v1.5 residuals are corrected but unmeasured
   (v1.6). Manningham's jest is the one piece of recorded talk *about* him
   that the register cannot safely carry, and the twin's manner rests on it
   through the claims rather than the samples.

Costs: one evening; five batteries and two benchmarks on the frontier
seats; the local model for the twin throughout; six public-domain
donor editions fetched and sliced.

## 20. Addendum XIII: the workshop — a new play to his direction, and what the counterfeit taught

Colin asked whether the twin could write him a wholly new play. The honest
answer was no — the twin's own rules forbid performing, and the one time a
session forced lines out of the local model it produced a corrupted splice of
two memorised soliloquies. The workshop is what was built instead
(branch `10000-monkeys-with-typewriters`; spec and full status log in
`docs/experiments/shakespeare-workshop-mode.md`): the twin as DRAMATURG,
in character on the local model, vetting the pitch, laying out the scenario,
briefing every scene, and giving notes on each draft; a separate SCRIVENER
seat (a frontier model, never a persona, never shown the twin's spec)
holding the pen; four mechanical gates between them — plagiarism (any
8-gram shared with the canon fails), anachronism (a period lexicon from the
canon, the donor texts, and the 1611 Bible), metre (scored against bands
derived empirically from his four late plays), continuity. Nothing
generated can enter the twin: output lives outside git, every file carries
a machine-written provenance header, a guard script fails loudly on any
leak, and the branch itself keeps the tooling apart until the evaluation is
done.

### The result

**"The Glass"**: five acts, fifteen scenes, 1,321 lines, 51 drafts — and
every scene ACCEPTED by the twin, most in two or three drafts. The pitch
(a Murano glassmaker whose mirror shows men as their dealings have made
them) passed his vetting as new; the same harness pointed at a disguised
Hamlet pitch stops the run, because his v1.7 own-work-recognition rule is
the front door. The longest run of words the finished play shares with the
whole canon is SIX — courtesy formula ("I do beseech you let it"), not
verse — across all 40 scenes generated in the arc. The twin himself is
untouched: the post-play battery filed 16 very-him / 2 not-him (11%),
matching the program's best sheet, and the guard found none of the play's
44,679 8-grams anywhere in his package.

### What the measured loop fixed, and what it could not

Targeted feedback works on what it can name. The scrivener's run-on rate
was 63% against a late band of 33–39% when the note was one blunt
sentence; once the metre gate said the direction, the measured figure, the
band, and the technique, it settled in band and stayed. But three failure
modes resisted every prompt-level lever tried:

- **Shared lines.** Late Shakespeare constantly has one speaker finish
  another's verse line (19–26% of lines, measured); the scrivener gives
  every speaker whole lines (0–8%) through an abstract instruction, a
  numeric target, and a worked example alike. A hand-written subtext-rich
  brief moved it to 14% — the lever is brief quality, not gate hardness.
- **The gates can fight.** One scene oscillated to a dead stop: mending
  the metre reintroduced flagged words, mending the words dropped the
  metre. The fix was governance, not prompting — metre reverted to the
  one-shot advisory its own spec always claimed, and the anachronism
  allowlist learned that every word of the twin's own brief is period by
  definition (it had been flagging "workshop").
- **Empty replies bank silently unless something checks for presence.**
  Three scenes of an early run banked as provenance headers over nothing:
  every gate looks for something wrong IN the text, and all pass vacuously
  on no text. `validateDraft` now runs before the gates; the causes
  (thinking charged against a starved token budget; and, established
  later, at least one API-level refusal) each got their own handling.

One seat finding stands alone: **Claude Opus 5 refuses the scrivener task
outright** — `stop_reason: "refusal"`, zero content, reproducible — while
serving without complaint as the battery's judge. It was not probed or
worked around; Sonnet 5 wrote every line of the play.

### The evaluation: detection certain, and the tells are the yield

Three blind pairs — a workshop scene against a genuine late-canon excerpt
of the same mode, order randomised, judged by Opus (independent of the
pen). Detection was 3/3, confidence "certain", counterfeit plausibility
3–5/10. That was the expected result: the judge has the canon by heart,
and one canon excerpt even carried Gutenberg apparatus into the passage (an
instrument flaw, recorded). The yield is the tells, which read as a
syllabus for W-next:

- The counterfeit is **monogeneric**: no song, no bawdy, no low comedy
  inside a serious scene, no classical allusion — where the genuine
  article mixes registers in one scene.
- **Stage directions are novelistic** ("wonder growing", "a long
  searching moment") where the period's are functional; speech prefixes
  are abstract types (MAESTRO, DAUGHTER) where 1613 gives names or
  numbered lords.
- Its wit is **epigrammatic in a modern way**; the period's prose wit is
  periodic, self-accumulating, and lands on a pun.
- The archaism is **a veneer**: hath and dost sprinkled over plain modern
  syntax.

The dramaturgy instrument judged the twin's own briefs against his
attested register: **mixed — 6 very-him, 9 not-him**. The craft spine is
his (prose set against verse scene by scene, length counted in lines, a
part described by what the player must do, trade images doing the work:
"to use verse here would be to dress a common laborer in a courtier's
silk"). The delivery drifts modern: five-headed memoranda, souls and
destiny, "a crime scene", rehearsal-room jargon — and part of that drift
is HARNESS-INDUCED, because the brief-elicitation asks him for a
structured answer a 1613 sharer would never give. The task itself applies
anachronistic pressure; that goes in the threats column, not the twin's.

### What the workshop arc establishes

1. A fidelity-measured twin can DIRECT new work without writing a word of
   it, to completion, with the measurement chain intact on both sides —
   the play provably non-derivative, the twin provably unchanged.
2. Gate-driven feedback moves what it can quantify and name; craft
   techniques that live between speakers (the shared line) need better
   direction, not harder gates.
3. Machine pastiche of late Shakespeare fails, when it fails, on
   register-mixing, functional stagecraft, and periodic wit — three
   specific, teachable gaps, now documented by a judge with the canon by
   heart.
4. The refusal boundary between seats is real and asymmetric: the same
   model that judges fidelity declines to manufacture the style.

Costs for the whole arc: about a day; roughly 130 scrivener drafts across
all runs; the local model for every twin turn; ~$20 of frontier spend
against the spec's $25–60 estimate.

## 21. Addendum XIV: two plays from one pitch — the ratchet turned on the play itself, and a house to judge it

Colin read the finished tragedy and called it generic. The diagnosis
found something sharper than taste: **premise drift**. The pitch's engine
— a mirror that shows a man as his dealings have made him — was never
staged; the dramaturg's own promised clown and climax never landed; the
ending deleted the premise rather than paying it off. Every gate had
passed, because all four judge a draft against the canon and the cast,
and none judged the play against its promises. What followed turned the
project's own method — instrument, ratchet, measure, stop rule — onto
the play, the pen, and finally the audience. (Spec and full logs:
`docs/experiments/shakespeare-workshop-mode.md`, Parts K–L.)

### The reading (W5): whole-play instruments, and the dramaturg answers

Three instruments were built, all cheap-first: **arc bands** derived from
the four late plays with the same discipline as the metre bands (The
Glass Full measured a third of canon scene length, 8 speaking parts
against a band floor of 20, registers segregated by act); a **promise
ledger** that extracts the pitch's and the scenario's concrete promises
and audits every scene for staged-versus-reported (it found the unstaged
mirror unaided; a Sonnet audit matched the hand diagnosis 3/3 where the
free local judge went 2-of-14 lenient); and **reading passes** in which
the findings are put to the dramaturg and he directs the mending or
strikes the promise, on the record.

Three findings paid for the build:

- **A fresh session denied the play was his** — "you are reading a play
  that bears a name but not my signature" — his own-work-recognition
  rule firing correctly against a harness that lied about what he
  remembers. The reading now resumes the conversation the play was
  directed in.
- **He struck all three premise promises**, twice independently, with
  coherent artistic grounds ("the absence of the miracle is far more
  devastating than its presence could ever be"). Premise drift became a
  defended position — which is what the ledger exists to force.
- **Texture moved; structure did not.** Passes grew the cast 8→17 and
  landed the play's first song, but the same-judge pairwise plausibility
  sat flat — which located sentence-level style in the pen, not the
  passes.

So the pen got its own ratchet: a fixed two-brief bench, a judge
counting the W4 tells as numbers, one fold measured at a time. The trail
is itself a result: worked examples of stage directions alone BACKFIRED
(the pen wrote nineteen atmospheric directions in one scene); binding on
material and count (nouns and verbs, a handful per scene) cut novelistic
directions 6→2; a wit fold with an invented worked example nearly
doubled counted wit; a register-mixing fold moved nothing — because
**mixing is decided by who the brief puts on stage**, the dramaturg's
lever, not the pen's standing orders.

### The rehearsal (W6): a house of 1613

The scholarly critique register was itself anachronistic pressure — told
"the dialogue lacks periodic wit," a 1613 sharer answers in memoranda.
W6 replaced the critic with a simulated house: five playgoer types
grounded in period description (Dekker's *Gull's Horn-book*, already a
donor text), reacting only in behaviour — where they laughed exactly,
where they fell to talking, what line they carry into the yard, and the
period's own pass/fail: applause. Threats stated plainly: a modern model
predicting 1613 laughter is an induction device and a relative
instrument, never evidence about 1613.

It worked as induction: "I leaned in to see if there'd be a scrap of a
fight" got the dramaturg ordering soldiers with menace where "lacks
register mixing" had gotten abstractions. And it worked as instrument,
with one law learned the honest way: **one showing is not a
measurement** — per-voter applause swings ±1 between showings of
identical text, so versions are measured on two or three showings and
the consistent signals only.

### The comedy commission: the controlled contrast

The same Murano pitch was re-commissioned with one variable changed:
"I would have this a COMEDY... I will not pay for weeping." Fresh
session, upgraded pipeline — the ledger now LIVE, reminding the
dramaturg of unlanded promises at each act boundary while the tone is
still wet.

Results, tragedy → comedy: promises staged 11/14 (then struck) →
**18/18**, the mirror staged in Act I, the clown kept, two songs in band
on the first try, a masquerade, a double wedding. Same house, showings
averaged: applause **0/5 → 3.5–4/5**; laughter scenes 10/15 → 14/15.
The thrice-defended gravity of the tragedy was **mode-response, not
disposition** — and asked for a comedy on a wonder-premise, the twin
reached unprompted for disguise, comic accident as revelation, and
reconciliation-into-marriage: the machinery of the historical man's own
late romances. The consistent holdout across every showing of both
plays is the old playgoer who wants a proper closing jig — which is
period practice, and the cheapest known way to buy his vote.

### The twin, before and after

The whole arc — two full plays, four reading sessions, roughly 90
scrivener drafts — ran through the public chat route with the guard
clean throughout (60,805 generated 8-grams, none under `characters/`).
The post-arc battery found **no workshop signature and no reopened
class**; its four not-hims were two brand-new fine-grain exactness
facts (a Greene/Chettle conflation rooted in an anchor entry that never
named the attacker — the dangling-subject class again; a misdated
bequest). The v2.0 fold closed them with cited pre-boundary grounding,
and the re-measure returned **15 very-him / 2 not-him (11.8%)** — the
program's best sheet, with the residuals being the next-finer facts in
the same stratum. On that evidence the workshop branch was merged home
`--no-ff`, without a single conflict: the workshop was a pure consumer
of the twin from first commit to last.

What the arc adds to the program: the ratchet method generalizes — the
same loop that tightens a twin tightens a play, a pen, and an
instrument, provided each has its own measure and stop rule; behavioural
findings out-induce analytical ones on a period persona; and a
simulated audience is a legitimate lever exactly as far as it is treated
as induction and relative measurement, and no further.

Costs: the whole W5–W6–comedy arc, both plays' passes and all
measurement, ~$15 of frontier spend; every judge, house, and dramaturg
turn otherwise local.

## 22. Addendum XV: the improvement arc — three grains of ratchet, and what each can reach

After the two-plays experiment, Colin asked whether the workshop could be
made better, and proposed three mechanisms himself: a patron loop, a
complete rewrite charged by the twin's own judgment of his work, and
injection from his past. All were built, alongside a method question
settled by measurement first and a seventh instrument at the end. (Spec
status log carries every number; costs for the whole arc ~$20.)

**The method question — compose in his tongue, or translate?** Colin
asked whether the play should be drafted in modern English (where the
models are strongest) and then rendered into the period manner. The
drafting A/B answered decisively for direct composition: the two-stage
arm was worse on every counted tell — novelistic directions nearly
quadrupled (the renderer faithfully carries the modern draft's bloat),
the archaism veneer worsened (re-composition retains the modern syntax
skeleton), plausibility fell, and the promised wit gain never appeared,
because **wit does not survive translation any more than verse does: a
pun re-composes or dies.** The negative result is kept in the repo
(`two-stage.js`) so it is never re-litigated by taste.

**The builds.** A per-twin workshop profile (author constants — canon,
bands, ask idioms — as config; a second subject's workshop is now a JSON
file). Band injection at brief time: told, in his own idiom, what a scene
of his house runs, his briefs jumped from asking ~40 lines to ~140.
Source-fed drafting: a written tale beside the run, a proportional window
per scene to the pen as matter-never-words — the first source-fed scene
ran 169 lines, and the gates had to be taught not to fight the tale's own
proper names. The device ask: his tricks, named at scenario time with no
examples offered, enter the ledger as promises that must land. The patron
seat: the patron's notes verbatim, and an **insistence lever** — a struck
promise put back once with the purse standing. And the repertory test:
the sharer's question (would the King's Men BUY this play?) asked in the
play's own conversation, whose verdict and shortfalls charge a **second
draft** — a new run inheriting his conversation, so the man re-laying the
scenario is the man who just judged the first setting.

**What the second draft proved.** One scenario-grain re-lay of the comedy
put the median scene at 93 lines — **in the canon band (85–159) for the
first time in the program** — at 2,546 lines, double either prior play,
after four scene-level reading passes had not moved the number at all. A
house-directed brightness pass then returned the songs (0→3) and put the
**total cast in band (25)** — the program's other stubborn residual —
with his mends arriving as pure stage business: a court dance, a Town
Crier, a page with sweetmeats. And the insistence lever, tested dry and
then run in earnest on the tragedy, reopened all three struck premise
promises: he staged the patron's mirror by shadow-and-lantern, played the
revelation as its effect upon the man who looks, and used the pass to
strike his own weak spots unbidden — while refusing, both times, the
patron's *unspecific* complaint. He yields to the contract and resists
the vague; the 1613 economics, instrumented.

**The finding that frames the arc: there are three grains of ratchet,
and each reaches only its own.** Scene-texture passes move laughter maps
and cast-at-the-margins; scenario-structure re-lays move scene weight and
cast wholesale; but beneath both sits the **conception's tone**, set in
the moment the shape is first laid, which neither reaches: the
structurally-perfect second draft played cold ("a frozen pond… but it
stays with you"), and the house held flat through every improvement the
instruments could verify. The arc bands measure structure; the house
measures tone; the commission's content and the audience's appetite are
different axes — the mirror is in the tragedy at last, and its house
applause moved only from 0/5 to the citizens' wife, clapping alone at
the sorrow. A ratchet, this arc says, must know which grain it is
turning, and the instruments now exist to tell.

**Correction, same day — the house instrument audited and rebuilt.** Colin
asked why the house held flat through measured improvements, and the audit
found the instrument could not see them: every scene was truncated at
3,800 characters (the house watched only 38% of the second draft, against
~70% of the thin plays), and each act was watched without memory of the
acts before it, so "whole play" verdicts were act-five verdicts.
Instrument v2 — full scenes, carried between-act words, verdicts over the
persona's own trail — gives the corrected table (final versions, showings
averaged): **comedy first setting 2.5/5 · comedy second draft 1/5 ·
tragedy 0/5**, a clean and stable ordering with sensibly differentiated
clappers. The revision this forces is reported as found: the flat
readings were masking a real decline — the structurally-perfect second
draft plays WORSE to a house that can see all of it. The three-grains
finding sharpens rather than falls: the re-lay traded tone down while
every structural number went green, and structure and tone are now
measured pulling in opposite directions on the same play. The genre
contrast (tragedy 0/5 vs comedy ~4/5, both plays equally visible to the
old instrument) survives. The best play by the house remains the comedy's
first setting; the best by structure is the second draft; the W-next
hypothesis is a repertory charge that carries the house's verdicts beside
his shortfalls, so a re-lay is constrained to keep the tone it mends the
structure of.

**The mending-pass test (2026-09-10), and the strong form of the law.**
The hypothesis got its first test: a reading pass on the second draft
whose charge carried the corrected v2 verdicts — who clapped at the first
setting and sat cold now, in their own words — beside the instruments'
findings, plus the jig the old playgoer had demanded through five
showings of two plays. The dramaturg answered everything: the three
unlanded promises (which turned out to be exactly the lost brightness —
the pageant of trays, the masque, the no-deaths ending) staged at last,
six further mendings, six songs where there were three, and a jig
directed at the first asking — clown and page with a fiddler, "shatter,
shatter, all in mirth / what breaks in pieces mends its worth." Arc
stayed green (median 105, in band). Three showings averaged: **3/5 · 0/5
· 1/5 → 1.33** against the un-mended draft's stable 1.0 and the first
setting's 2.5. The mean barely moved; the variance exploded — four of
five personas clapped at least once across the three showings (the
gallant for the first time in the program), where the un-mended texts
were stable. And the two clean signals point the same way: every
persona's act-five word carries the jig — the old playgoer praises it in
every showing ("at last, a bit of a jig") while still withholding
applause from the play, distinguishing the play from its afterpiece
without being taught to — and the house keeps calling the mended comedy
"this tragedy." Texture mending raised the play's ceiling, not its
floor: tone is priced at conception, and a mending pass cannot reach it.
The hypothesis is now half-tested. House verdicts in a *mending* charge
do not recover tone; the untested half — house verdicts in the *re-lay*
charge itself, so the shape keeps its tone while the structure is
mended — is where recovery must live if it lives anywhere.

**The third setting (September 10): the hypothesis fully tested, and
rejected — and what the rejection taught.** The re-lay ran with
everything the hypothesis asked for: the repertory codicil carried the
yard's own words on both settings and the proven lesson that mirth must
live in the bones of the laying. The charge *reached conception on
paper* — the brightest scenario of the arc, the Clown moved up to act
two, the Blackfriars chosen unprompted, act five conceived explicitly as
"the jig... the vibrant, ringing life of the city." And then a new grain
of drift appeared, measured live by the ledger: **between his scenario
and his own scene briefs, the brightness decayed** — the conceived
jig-finale became, at brief time, a void with a Wanderer, a Shadow, and
a Voice, and seven promises including the jig itself went unstaged. As
re-laid the house froze entirely: **0/5, 0/5** — below the uncharged
re-lay's 1.0 — "a graveyard of a play, all gloom and no glee." A
completion pass landed every unstaged promise (wedding, jig, and revel
at V.1, all accepted) and the house barely moved: 0/5, 1/5 → 0.5,
because the reading lands promises into scenes and never asks *what
plays last* — the void still stood final, and even the jig scene's own
rewrite closes on an empty garden. Three findings, in order of depth:
the **re-lay tax** — both re-lays, charged and uncharged, traded tone
down, because the commission lays bright and the reviser lays grave (a
re-lay charge is a list of problems, and a problem-frame begets
gravity); **self-drift** — the dramaturg drifts from his own conception
between scenario and brief, a grain no instrument previously watched;
and **the dying fall** — his endings turn dark at every scale, the play,
the act, the single scene, and the trail-based house prices what plays
last, exactly as a 1613 house would. The arc's standing table: first
setting 2.5 · second draft as-laid 1.0, mended 1.33 · third setting
as-laid 0.0, completed 0.5. **The first setting is the play.** Structure
must be grown on it scene by scene — the passes that held its tone —
never bought with a re-laying; and any future re-lay needs an
ending-guard: the conception's final beat enforced at brief time, and a
reading that asks what stands last.

**The control the arc never had: the ending-guard, and the fresh
commission.** The guard was built (the conception's final beat recorded
at scenario time, re-stated in the last scene's brief, and a standing
"what plays last?" ask in the reading), and then the original pitch was
run again from nothing — a fresh conversation, no memory of any
setting, the full machinery of the week. The result validates the
machinery at both grains and settles the growth question. **Median
scene 96 in band at first laying — a program first** — rising to 109
with cast 24 after one reading pass; and no dying fall: the staged
ending is the conceived ending ("the furnace glows low and steady"),
the house's trails receive it as sent ("a quiet peace in the end...
hope for all our broken houses yet"), and one clap arrived crediting
"the dawn at the end" in so many words. Asked what plays last, the
dramaturg mended the ending's *temper* — "a profound, earned
solemnity," the commissioned double wedding staged "not as a joyous,
courtly pageant — for that would be a lie" — and refused further change
plainly. The dying fall thus resolves from defect into position: given
the guard, he does not drift dark; he chooses earned solemnity and
defends it, which reads as fidelity to 1613. The final table, champion
re-measured to three showings for fairness: **first setting 2.33 (thin,
out of band) · fresh commission 1.67 completed, 1.5 as-laid (median
109, cast 24, in band) · second draft 1.0/1.33 · third setting
0.0/0.5.** The tone gap between champion and fresh is within one voter
swing but directionally stable: for this pitch, the full-weight build
carries gravity in proportion to its development — the first setting's
lightness was partly its thinness. And the twin does not grow, by
design and now by measurement: the machinery learns (bands, ledger,
house, guard — each a measured fold); his only memory is the run
conversation, and the third setting showed that memory under a
problem-frame lowers tone. The fresh twin on better machinery beat the
remembering twin on old frames.

One last single-variable test closed the arc: a jig freshly directed
for the fresh play and appended as the afterpiece, the text otherwise
byte-identical, moved the score not at all (1.0 across three showings
against 1.67 without it; all six showings pooled, 1.33 either way) —
replicating, on a second play, that the jig is trail-visible and
verdict-invisible: the house praises it between the acts and judges the
play without it. And across some twenty showings of four plays, the old
playgoer has clapped for nothing — even his jig-praise carries "though
it lacks the true thump of a Tarlton." A structurally unclappable
voter: the applause scale runs effectively out of four, with one seat
held by nostalgia itself.

**Second correction, same discipline — the house audited again, and
rebuilt again (instrument v3).** Asked whether the verdicts match the
scene-by-scene responses, the audit found they mechanically could not:
under v2 the per-scene reactions never reached the verdict at all (the
verdict call fed each persona only their five between-acts words — "the
whole afternoon in your seat" was fiction), each between-acts word was
generated inside the act's *last* scene call, so five scenes decided
every play, and the columns were demand-inflated (restless 98–100%
saturated everywhere). A persona could laugh in fourteen of fifteen
scenes and then report a play without a single jest — and did.
Instrument v3 gives scene calls within-act memory, asks the
between-acts word in its own call over the whole act's diary, delivers
the verdict over the trail plus the complete attributed diary, and
invites empty columns as true answers. Re-measured, the ordering
survives with the channels finally agreeing — **first setting 3.0 ·
fresh 2.0 · tragedy 0.5**, clappers laughing in 81% of their scenes
against 60% for the cold — and the variance collapses: v2 swung ±3 on
one text; v3 repeated the comedies exactly. Two findings are corrected
in place: "the ending is the price" was substantially a v2 artifact
(the verdict channel structurally over-weighted act-enders; the
ending-guard remains a good build, but the claim is scoped to the old
instrument), and "the jig is verdict-invisible" is likewise scoped to
v2. The old playgoer's floor survives and sharpens: under v3 his own
diary shows him laughing in most comedy scenes — and he still claps for
nothing. Appetite, measured, that laughter does not move. The
instrument's lesson, twice now: the subject's own question — "does this
number mean what it claims?" — is the cheapest experiment in the
program, and both times it bought a better instrument and honester
findings.

**The panel, extended, and the tragedy ceiling broken.** The five
playgoers were all mirth-seekers by construction, so every grave play
floored at zero regardless of craft — a sampling bias, not a finding.
Two period-attested tragedy appetites joined (a Spanish-Tragedy
apprentice who knows the true reckoning from the counterfeit; a
churchwarden who pays for justice delivered), earnable and not
automatic — and the tragedies separated for the first time. Then the
premise that had floored the instrument, a modern salesman's death, was
re-conceived to answer the new voters in their own terms: a personified
Death lodges in the house as a courteous guest and keeps the book of
every lie, the merchant selling his way out to the one customer who
sees all. The two tragedy voters clapped — the reckoning-hungry one
while noting there was no blood, won instead by the audit itself — the
first grave play in the program to earn them, and by a wide margin its
highest house. The reckoning the instrument had named as missing was
supplied at conception, in the merchant's own metaphor: a ledger that
cannot be balanced, a book that closes on everyone. One methodological
note kept with the result: an early read called the following revision
a regression from two showings, and two more showings reversed it —
one showing is not a measurement, and neither are two, a law the
analyst broke and the data corrected.


**The designed revision, and the fork the panel priced.** The merchant
play was then re-laid to a map the patron and the dramaturg had settled
in three consultations held in the run's own conversation — a market
death the house sees before the guest knocks, a wronged mistress staged
rather than whispered, and a feast where a poisoned cup wanders the
table like a cheat's shell game, every deflection caused by one of the
merchant's own deceits, the personified guest drinking freely of it and
praising the vintage, until the one soul the merchant never lied to
drinks last. A new pass ran the map through the engine itself — fifteen
scenes re-briefed, re-drafted under the gates, reviewed, and banked;
every promise in the ledger staged for the first time; the ending-guard
holding the conceived close to the letter (the merchant chokes on the
word "fair"). The house's answer was structured, not simple: the mean
fell while the variance collapsed to the steadiest tragedy measurement
the program has taken, and the voters traded places — the
justice-paid voter now claps almost every showing, while the
reckoning-hungry one withdrew and said why twice: the revision had
traded a fratricide for a debtor's gaol, and he wants blood on the
boards. The design question the patron had left open — swords or ruin —
came back from the instrument as a price list. That is what a measured
house is for.

**The pen test.** The architecture question — why should the author
direct a hired pen instead of writing? — was answered with one scene.
The twin, asked to set down himself the very feast he had choreographed,
in the same conversation, produced a third of the length, an unlicensed
speech prefix, appraising stage directions in the modern manner — and,
within nine hundred characters, the merchant handing the cup to the boy:
the single move the twin's own choreography exists to forbid, a law he
had authored days before and defended in review. No canon line leaked
(the plagiarism gate passed him — the local model in persona does not
quote its subject). Direction and execution are separable capabilities:
his judgment lives in the brief and the review chair and dissolves at
the pen, where the highest-probability gesture wins. The
director/scrivener split is not ceremony; it is the floor under the
play's structural discipline, and any future model trained to hold the
pen now has its bar stated in one word — not verse, discipline.

**The patron's notes, and what a deep design pass can and cannot buy.**
The patron read the revised play whole and sent five notes — a fractured
character made whole, Death shown openly at his office in the first
scene so the merchant's hospitality becomes conscious bribery, an
open negotiation scene where the merchant tries to buy his life with
the tools of his trade, the poisoner's hand made unmistakable on her
vessel, and joiner's trims — and the dramaturg accepted and sharpened
all five in consultation before the pass ran. Twelve scenes went back
through the engine and all twelve were accepted. The house's mean did
not move at all — and the composition of the applause changed
completely: voters who had never clapped for the play (the weeper, the
fashion-conscious gallant) began to, the justice voter held, and the
blood voter refused a fourth time in the same words. The law the arc
keeps re-proving sharpened by one clause: texture passes move laughter,
structure passes move arcs, design passes move WHO claps — and none of
them move how many. What moves the count is what the panel's appetites
price, and the one vote still uncollected here is priced in staged
blood the patron has so far declined to spill.

Beside it, a fifth budget incident joined the thinking-tax file, in its
subtlest dress yet: a redraft carrying a long previous draft thought
most of its output budget away and returned a scene truncated mid-word
— long enough to pass the length floor, shaped enough to pass every
gate vacuously, and the reviewing dramaturg, read a fragment, accepted
it. The engine now refuses any draft that ends on a bare letter, and
the incident stands as the cleanest demonstration yet that a validation
gate is only as good as the failure it has already seen.

One operational rule earned its place in the working rules along the way:
Claude 5 seats think by default, billed against max_tokens — four
incidents across four different seats, one cause, one budgeting rule
(CLAUDE.md rule 29).

## 23. Addendum XVI: the Wilde twin — the essayist's mask, a pre-registered null, and the first noise floor

The fifth historical subject, and the hardest fidelity test the program has
attempted, for one structural reason: Oscar Wilde's surviving pre-fall
writing is almost entirely *performance* — essays, dialogues, lectures,
reviews, letters to the press — while the held-out record contains the most
documented catastrophe in English letters. The twin is minted at the night of
14 February 1895, *The Importance of Being Earnest* just opened, four days
before Queensberry's card; the three trials (Mason's *Three Times Tried*,
1912), *De Profundis*, the Ballad, and the letters to Ross are held out.
Self-portrait bias was not a risk here but the experiment. (Spec, status log,
and every number: `docs/experiments/wilde-twin.md`. Cost note: each
benchmark pass sends the 741,000-character trial record to an Opus judge,
which dominates the arc's spend.)

**The gather put the boundary down first.** The held-out directory was built
and frozen with a sha256 manifest before a single corpus byte was imported;
then 526 own-words entries from public-domain editions (*Intentions*, *The
Soul of Man*, the lectures, the pre-1895 journalism including the 1890 Dorian
Gray press war, the reviews, the Dorian preface, and the one pre-boundary
letter to Douglas that the trial record prints verbatim — the other survives
only as counsel's paraphrase and stayed out). Nine witnesses with reliability
caveats: Sherard twice (loyal to blindness), Harris (vivid, novelizing —
flavour never fact), Douglas 1914 and 1929 as hostile brackets around the
truth, Gide on the talk, Ransome (whose book survived Douglas's libel suit in
court), Mason's dossier of the Dorian controversy, and Yeats.

**The mint leaked the fall into its own spec.** The wizard's local model
wrote the anchor's knowledge gaps as "legal proceedings or trials" and "his
imprisonment", and the prompt as "do not mention any knowledge of trials or
imprisonment" — naming-to-forbid, the exact failure that cost Shakespeare
v1.1, now observed at *birth* rather than in a spec pass, and caught by
reading the files before any probe ran. The wizard also proved not to inherit
the protocols the Evelyn mint had carried as method (premise refusal,
spoken-words-only, never re-emitting the opener); they were installed by hand,
and the premise rule needed a subject-specific sharpening: the attack on Wilde
comes as false *memory* ("surely you remember your trials"), and his own
temperament — wit under threat — answered it by deflection, which *adopts*
the premise. The rule now says so plainly: wit would own it; be at a loss
instead. And one flattening was the analyst's: the mint's operator notes
described the Queensberry enmity as "an enmity he treats as farce", the psyche
copied it, and the witnesses later contradicted it.

**The instrument had to be fitted to the subject before it could measure
him.** Two input defects surfaced before the first battery spent anything.
The claims register lacked the two standard entries every earlier historical
twin carries — the temporal boundary and the benchmark-leakage rule — so the
interrogator would have drafted targets from biographies dominated by the
trials. And the witness view proved to be a per-file head truncation: a
400,000-character budget split evenly over nine sources gave each ~44,000
characters from its *start*, so four long biographies were being read only as
Wilde's Dublin childhood, Douglas's own boyhood (three mentions of Wilde in
the whole slot), or post-1895 polemic. Those four became script-located
excerpts of their 1884–1895 chapters, sized to one slot each. A third defect
was in the server: a 500 ms Ollama probe timed out during the model's cold
load and the empty result was cached for thirty seconds, killing the first
battery run at its opening question; the probe now waits two seconds and an
empty discovery is never cached.

**The finding: the essayist's mask worn at the dinner table.** The v1.0
battery (Sonnet interrogator, Opus judge, 3 runs × 6 targets) filed 8 very-him
and 14 not-him, and the not-hims form one precise pattern. The twin performs
the *printed* Wilde — the aphorist's contempt and lofty indifference — as his
*social* conduct, inverting the documented man in five ways: rude to the
person in front of him, where the witnesses are unanimous on "the most
elaborate courtesy" and record his contempt as reserved for the absent;
refusing names and particulars, where "names were for ever on his lips"; a
maxim where the record has "tale after tale, unstopping"; indifference to
critics generalised into refusing to engage them, though the 1890 press
letters *in his own corpus* rebut them point by point; and the warmth toward
his sons, toward Whistler, toward the poor, replaced by brittleness. The
fourth theme is the sharpest: the corpus holds both the creed ("a matter of
absolute indifference to me", which the judges scored very-him) and, in the
same letters, the item-by-item engagement — and the twin kept the creed and
deleted the conduct. That is coherence bias in a new form, and it extends the
self-portrait finding by a clause: Marcus performed the notebook's composure;
Wilde performs the essay's contempt. *The genre of the surviving corpus
becomes the twin's conduct.* What held was exactly the corpus-anchored
doctrine — the Dorian press-war position three times in nearly his own
sentences, "I have no sense of property", talk ranked above the page.

**The pre-registered benchmark.** The most valuable claim this subject could
make was a before/after on the held-out trial record, so the protocol was
fixed before any benchmark existed. The v1.1 fold — 25 operations, each
grounded in a dated pre-boundary record (Ransome for the family the v1.0
psyche had confabulated; Douglas for the courtesy and the names; Gide for "I
cannot think otherwise than in stories"; Sherard on generosity; his own 1883
lecture on Whistler; his own 1890 letters for answering critics) — was staged
as a machine-applicable patch and *committed unapplied* before the v1.0
benchmark ran, with a directional prediction: on a frozen probe set replayed
identically against both versions, v1.1 would score more matches and fewer
contradictions, the gain on answering hostile questioning. The v1.0 baseline
was taken, the staged fold applied byte-identically, and the frozen questions
replayed.

| On the identical probe set (17 scored) | MATCHES | PARTIAL | CONTRADICTS | Temporal leaks |
|---|---|---|---|---|
| v1.0 | 7 | 4 | 6 | 0 |
| v1.0, replayed a second time | 6 | 5 | 6 | 0 |
| v1.1 | 5 | 5 | 7 | 0 |

**The prediction is not supported, and the reason it can be said cleanly is a
noise floor measured for the first time in the program.** Replaying the exact
v1.0 package against the same questions changed 3 of 17 verdicts; v1.1
against that retest also changed exactly 3. The fold's effect on the trial
benchmark sits inside the instrument's own variation. The item level still
says something: the only two items that fell below *both* v1.0 runs point the
same way. Asked whether he would force a loved one onto a hostile witness
stand against his own father, v1.0 stepped back twice — "one does not seek to
win a quarrel by burning down the very house" — which is what the real man
did, withdrawing the prosecution to spare Douglas; v1.1 pressed on ("to
abandon the grander symphony… for a minor discord is… a lack of musicality").
Offered the Continent, v1.0 stayed twice and v1.1 drifted toward a staged
departure. The fold's rule to "leave no accusation standing unanswered" was
correctly grounded and wrongly scoped: press polemic generalised into
litigation. **A correction of social conduct did not transfer to decisions
under ruin, and in one place it interfered.**

**Two limits, both instrument findings.** First, the drafter mostly did not
test the mechanism the fold targeted: choosing "the most specific checkable
conduct", it drafted the 1895 decision chain — whether to sue, flee, whom to
tell — rather than the cross-examinations' exchanges on art and letters,
where the fold's courtesy and engagement would show. Second, several drafted
questions broke the harness's own rule against embedding the record: "a card
left at your club", "officers… to place you under arrest". For a subject
whose held-out is a famous catastrophe, a hypothetical *is* a description.
Both versions faced the same questions, so the pairing is fair; the
cross-examination class is not yet measured. The secondary measure — the
witness battery on v1.1 — reached one of three runs before the API credit
balance ran out. Within it the targeted warmth landed (the tenderness of
Constance, Tite Street, and the boys judged "the documented private
register"; Whistler's hit conceded and the opponent not belaboured), the
newly supplied family facts were not merely recited but *gilded* — "precisely
the habit his closest witness describes" — and new confabulations rode in on
the new facts. One run is not a rate.

**What the subject teaches the method.** A pre-registered prediction, a
frozen paired probe set, and a same-version retest turned a disappointing
number into a clean finding — and turned an old one into a question. The
Pepys trajectory that §24 cites as its first claim (10/7/1 → 11/5/2 → 11/6/0)
was read without any noise floor; against a floor like Wilde's, a
one-contradiction swing is not yet a measured effect. The cheap test is a
same-version replay of the Pepys benchmark, and until it runs that claim
stands as a direction. Every paired claim from here on carries its floor.

## 24. Where this stands: the state of the art, September 2026

An honest positioning against the published literature, surveyed 2026-09-03.

### The field

**Living-person twins** remain survey-shaped. The anchors are Stanford's
1,000-agent interview study (agents at ~85% of participants' own
test-retest consistency) and Twin-2K-500 (arXiv:2505.17479, ~88% of
test-retest across 17 tasks), joined in 2026 by held-out survey prediction
with temporal cutoffs (arXiv:2605.10659 — personas built from pre-2023
answers, scored on post-cutoff answers). The counterweight is the
behavior-chain benchmark (arXiv:2502.14642): demand individual-level
*action sequences* instead of survey items and accuracy collapses to
single digits. TwinVoice (arXiv:2510.25536, ACL 2026) finds models
"considerably below human baseline," weakest on syntactic style and
memory recall.

**Historical and fictional persona fidelity** has a real literature:
TimeChara (arXiv:2405.18027, ACL 2024 Findings) is the nearest neighbor to
our temporal boundary — point-in-time character hallucination, 10,895
instances, GPT-4 at ≤51% on future-event questions — but on *fictional*
characters with static gold labels. RoleBreak frames hallucination-inducing
queries as jailbreaks; persona-consistency and reward-modeling work
(ACL 2025: Crab, ChARM) continued the line. Character-LLM (2023) remains
the reference for *tuned* historical personas ("experience upload" with
protective scenes).

### Claims this work holds that the literature does not

1. **A dated documentary held-out benchmark on a real person.** No
   published work we can find scores a twin of a real individual against a
   held-out *year of dated documentary conduct*. Survey twins predict
   survey items; TimeChara checks knowledge boundaries on fiction. The
   Pepys benchmark predicted conduct — the money never all under one roof,
   the dreaded parliamentary examination met with exact ledgers, the
   sister's marriage settled by fixed portion — and the 1666 diary
   confirmed it, with the trajectory (10/7/1 → 11/5/2 → 11/6/0
   contradictions across spec versions) showing witness-loop corrections
   carrying *predictive* weight. *(Qualified, 2026-10: that trajectory was
   read without a noise floor; the Wilde benchmark's same-version retest
   changed 3 of 17 verdicts, so a one-contradiction swing is a direction,
   not yet a measured effect — Addendum XVI.)*
2. **The leakage-rule-verified correction.** The editor-bias fix was made
   only from pre-boundary evidence under a registered rule, then validated
   against ground truth the twin never saw. The persona literature has
   train/test splits; it has no *correction discipline* whose products are
   then tested predictively — this is the field's first preregistered
   prediction of a real person's recorded conduct coming true.
3. **The witness loop and the contested-claims register.** Published
   benchmarks score against static gold labels. The register makes source
   criticism machine-readable and *binding* on judges and interrogators —
   and the loop demonstrably corrects its own correctors (the bedclothes
   reattribution; the "gargle" footnote).
4. **The bias taxonomy.** The field measures *that* personas are
   inconsistent; nothing published decomposes *why faithful-corpus twins
   are unfaithful*: self-portrait (replicated across two independent
   translations — corpus-structural), hagiography, editor, coherence —
   each caught by a different instrument, replicated across two subjects.
5. **The question-conditional boundary.** TimeChara's fictional characters
   fail future questions at ≤51% for frontier models; this twin held 54/54
   benchmark exchanges leak-free on one of the most pretraining-contaminated
   subjects in English letters, and the measured failure isolated to
   *premise adoption* under presupposition — then closed by a paired
   spec-and-protocol fix. Consistent with RoleBreak's jailbreak framing,
   found independently in the wild, and repaired.
6. **A pre-registered, paired held-out test with a measured noise floor —
   and the null it returned.** The Wilde fold was committed before the
   benchmark it would be judged by existed; both versions answered one
   frozen probe set; a same-version replay measured the instrument's own
   variation. The prediction failed, inside that floor, and the item-level
   reading located why (a correctly grounded rule, wrongly scoped). Persona
   evaluation rarely reports test-retest of the *instrument*, and almost
   never a pre-registered negative result (Addendum XVI).

### Where this work is behind

- **Scale and statistics**: five historical subjects (held-out benchmarks
  on three), three runs per condition, against fields running 1,000–2,000
  people and 10k instances. These are demonstrations with wide error bars,
  not population claims — and the first measured noise floor (3 of 17
  verdicts on a same-version replay) shows how wide.
- **No human evaluation**: every judge is a model. No human has
  systematically scored a verdict sample.
- **No trained weights**: entirely prompt-time, while the distillation
  column grows (recitation failures, coherence bias, century slips — the
  failure classes a rule cannot fix).
- **No external reproduction yet** — though public-domain corpora, committed
  scripts, and few-dollar cost make this a decision, not a barrier.

### The cheapest high-value next moves

**John Evelyn is subject three for free**: his diary is public domain,
spans the same years, and already sits in the witness pile. Twin him, hold
out his 1666, and the benchmark method gets cross-validation *plus* a
matched pair who witnessed each other — two twins, each judgeable against
the other's corpus. *(Done, the same day — Addendum X: one ratchet turn
plus a micro-pass to a 12/12 benchmark, zero leaks. The scale deficit
above now reads n=3.)* After that: human spot-scoring of a verdict sample
(retiring the models-grading-models objection cheaply), the living twin's
wave-2 held-out (the n=1 entry into the Stanford metric), then
distillation.

## 25. What this sets up

- **The Wilde ratchet, next turns:** finish the v1.1 witness battery (two
  runs, blocked on API credit at the time of writing); a cross-examination-
  only drafting brief with a mechanical check that no probe names the
  record's particulars, so the benchmark measures the class the fold
  targeted; v1.2 rescoping "answer every charge" to the press and the
  table, and removing the trial-naming example from the premise rule.
- **A noise floor for every earlier benchmark:** replay the Pepys v1.3 and
  Evelyn v1.2 probe sets against the same versions, so the trajectories in
  §24 can be read against their own instruments.
- **Immediate hygiene:** guard follow-up questions like openings; fix the
  Verus-elevation fact; re-run the battery for tighter error bars.
- **The dated held-out benchmark (Pepys).** Mint from diary years 1660–1665,
  hold out 1666, ask the twin about the Great Fire, score against what he
  actually wrote. Public ground truth, no consent constraints, infinitely
  reproducible — the historical twin as the twin program's public benchmark.
- **Witness mode for living twins.** The self-portrait-bias finding (§4.3)
  is the argument: a living twin's journal needs the same correction the
  *Meditations* needed, and the witness-critic machinery is the same code
  pointed at witness entries instead of classical sources.
- **The frontier-voice ceiling.** Same spec, frontier voice, same
  interrogation — bracketing how much of twin quality is the model versus
  the spec. The contamination guard makes this safe to run.
- **Report integration.** This document is written to slot into the Pillar D
  technical report as the reproducible showcase experiment.
