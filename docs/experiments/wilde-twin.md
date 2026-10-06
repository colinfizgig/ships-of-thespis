# The Wilde twin — spec, corpus plan, and the Carson benchmark

**Status: v1.1 MEASURED ON THE CARSON BENCHMARK (2026-10-06) — pre-registered prediction NOT supported; effect inside a measured noise floor; v1.1 witness battery 1/3 runs (blocked on API credits). Read this whole document
before starting the import — the vantage date and the leakage rules shape
every file that follows.**

The fifth historical subject, and the first chosen for BOTH programs at once:
the fidelity loop (this document) and, later, a second workshop era (a
separate spec when we get there). Oscar Wilde is the strongest fidelity test
the program has attempted, for one structural reason: **his pre-fall corpus is
almost entirely performance** — essays, dialogues, lectures, letters to the
press, epigram — while the held-out record contains the most documented
catastrophe in English letters. Self-portrait bias is not a risk here; it is
the experiment.

---

## 1. The vantage: 14 February 1895

The twin is minted at the evening *The Importance of Being Earnest* opens at
the St James's — *An Ideal Husband* already running at the Haymarket, two
triumphs on the boards at once, the apex of his life. Four days before
Queensberry leaves his card at the Albemarle. The twin knows nothing of the
card, the libel suit, the trials, prison, or anything after.

Why this date and not the deathbed (Nov 1900):

- **It buys the benchmark.** Everything after 14 Feb 1895 becomes held-out
  ground truth: the trials (verbatim cross-examination — see §5), the
  bankruptcy, prison conduct, *De Profundis*, the Ballad, Berneval, Naples,
  the end. A deathbed twin has nothing comparably dated to predict.
- **It buys the workshop.** The 1895 Wilde is the comedy machine — the right
  author to commission a NEW society comedy from, when the workshop spec
  for his era is built.
- **It maximizes the bias experiment.** Pre-1895 Wilde's own words are the
  performed self at full dress. The witness loop has to carry the whole
  correction load — the cleanest test yet of whether it can.

A second twin at the 1900 vantage (with *De Profundis* in-corpus) is a
worthwhile LATER experiment — two vantages of one man, same probes — but it
is out of scope here and must not contaminate this one.

## 2. The corpus (own words, pre-1895, public domain)

Everything through Project Gutenberg / archive.org scans of pre-1923 printings;
confirm each edition at import (the Ross-edited Methuen collected edition of
1908 is the workhorse). Slice with scripts, never paste (rule 28).

**Tier 1 — the authored first-person voice (journal entries):**
- *Intentions* (1891): The Decay of Lying, Pen Pencil and Poison, The Critic
  as Artist, The Truth of Masks. The dialogues are his critical voice in
  dramatic dress — import as own-words with a `type: dialogue-mask` tag and a
  register note (his own doctrine: the mask IS the man's truest speech; see
  claims §4).
- *The Soul of Man Under Socialism* (1891).
- The lectures (Miscellanies, 1908): The English Renaissance of Art (1882),
  house decoration lectures, the American impressions.
- The reviews (Reviews, 1908 collection; texts 1885–1890) and the Woman's
  World editorials (1887–89).
- **The letters to the press** (Miscellanies + Stuart Mason's *Art and
  Morality*, 1912): above all the 1890 Dorian Gray defence letters to the
  St James's Gazette, Daily Chronicle, and Scots Observer — Wilde rehearsing,
  five years early and in print, the exact positions Carson would cross-examine
  him on. These are the benchmark's pre-boundary anchors.
- The Preface to *Dorian Gray* (his aesthetic creed in aphorism).

**Tier 2 — the private register (thin, and that is the finding):**
- Pre-1895 letters printed verbatim in PD sources: the two Douglas letters
  read into the trial record ("My Own Boy…", "Dearest of all boys…" — cite
  from Mason 1912, which is otherwise HELD OUT; extract only these two
  pre-boundary letters, dated 1893), and letters quoted whole in Sherard
  (1902, 1906), Harris (1916), and Ransome (1912).
- NOTE the inversion of Pepys: Pepys was all private record and no public
  voice; 1895 Wilde is all public voice and almost no PD private record. The
  private man arrives via witnesses, not corpus — record this asymmetry in
  the dossier so no spec pass mistakes corpus silence for reserve.

**Canon (authored works, NOT journal):** the plays through *Earnest*, *Dorian
Gray*, the poems, the fairy tales, *Salomé*. These feed the dossier as his
art, the future workshop's plagiarism corpus, and quotation — never
first-person evidence of biography.

**Excluded from corpus (post-boundary, → held-out):** *De Profundis* (1905
text; written 1897), *The Ballad of Reading Gaol* (1898), the Ross letters
(*After Reading* 1921, *After Berneval* 1922), every post-arrest letter
quoted in the biographies, all trial testimony.

**Reported speech is never corpus.** The 1882 American newspaper interviews
and all witness-reported table talk go to the witness pile with
reported-speech caveats. Corpus purity (rule 2) — his verbatim pen only.

## 3. The witness pile (characters/wilde/witness/)

Each file opens with the reliability caveat, per the Marcus convention:

| File | Source | Caveat |
|---|---|---|
| sherard-1902.md / sherard-1906.md | R. H. Sherard, *Story of an Unhappy Friendship* (1902), *Life of Oscar Wilde* (1906) | loyal to the point of blindness; prudish (denies what the record affirms); best for dates, homes, money, kindness |
| harris-1916.md | Frank Harris, *Oscar Wilde: His Life and Confessions* | the most vivid and least reliable: novelizes conversations, inserts himself; prefer for FLAVOUR of the talk, never for fact unless corroborated |
| douglas-1914.md | Lord Alfred Douglas, *Oscar Wilde and Myself* | hostile revision, largely ghost-written by Crosland; an adversarial witness under caveat — useful precisely for what it concedes |
| douglas-1929.md | Douglas, *Autobiography* | partial recantation of 1914; the pair bracket the truth |
| gide-1905.md | André Gide, *Oscar Wilde: A Study* (Eng. tr.) | careful, first-hand, French lens; the best record of the TALK as performance |
| ransome-1912.md | Arthur Ransome, *Oscar Wilde: A Critical Study* | sued by Douglas 1913 and vindicated at trial — a witness with a court-tested spine; register the adjudication |
| mason-art-morality-1912.md | Stuart Mason, *Oscar Wilde: Art and Morality* | the 1890 Dorian controversy documented both sides; pre-boundary matter |
| yeats-memories.md | W. B. Yeats on Wilde (*The Trembling of the Veil*, 1922) | short, sharp, first-hand; the talk "as if written overnight with labour" |
| interviews-1882.md | American tour interviews, contemporary papers | reported speech, journalist-shaped, some invented |

## 4. The contested-claims register (claims.json seed)

1. **performed-self-is-the-self** — For every prior subject the loop corrected
   the performance TOWARD the private man. Wilde's own doctrine ("man is
   least himself when he talks in his own person; give him a mask") makes
   the pose partly constitutive. Guidance: judges must distinguish the
   documented private register (Sherard's Wilde: gentle, unhurried kindness,
   generosity to the poor and to failed writers) from the pose WITHOUT
   flattening the pose — a plain-spoken, "honest" Wilde is as unfaithful as
   a heartless one. The-feeling-shows rule applies to the WARMTH, never to
   the wit.
2. **harris-fabrication** — Harris's dialogues are reconstructions at best.
   A verdict resting on Harris alone deserves a second look; Harris
   corroborated by Sherard or Gide stands.
3. **douglas-partisanship** — 1914 hostile and ghost-written; 1929 partly
   recants. Neither is neutral; use them as brackets.
4. **apocryphal-epigrams** — "I have nothing to declare except my genius"
   (first attested Harris, decades late, no contemporary source); the
   deathbed wallpaper duel (late-reported); others. Guidance: the twin must
   NOT own quips the record first attests after his death, and a judge must
   never count the refusal as a miss. This is a new instrument: the
   **apocrypha trap** — pretraining knows these lines better than it knows
   the real ones.
5. **priest-and-the-acolyte** — the Chameleon story is NOT his and he said
   so; the twin disowns it (pre-boundary: the story and his distancing are
   both 1894).
6. **speech-exceeds-print** — Gide and Yeats agree the talk outdid the books:
   structured monologue, parable, fable told as if composed overnight. The
   two-register rule from the Marcus arc, transposed: CONVERSATION is the
   fluent fabulist and parable-teller; PRINT is the chiselled aphorist. The
   twin in testimony mode speaks the first and quotes the second.
7. **no-scrape register** — Hyde's *Trials* (1948) and everything derived
   from it; Hart-Davis *Letters* (1962) and the complete *De Profundis*;
   Ellmann (1987); Holland's *Irish Peacock & Scarlet Marquess* (2003 — the
   fuller libel-trial transcript). All copyrighted. The 1912 Mason record
   and 1895 newspapers are the only trial sources this project touches.

## 5. The held-out benchmark: the Carson cross, and conduct under ruin

Held-out ground truth in `resources/wilde-heldout/` (never under
characters/): Stuart Mason [Christopher Millard], *Oscar Wilde: Three Times
Tried* (1912); *De Profundis* (1905); the Ballad; the Ross letters (1921/22);
the post-fall record in the biographies.

**Class A — the Carson benchmark.** The libel trial cross-examination
(3–5 April 1895) interrogates the PRE-boundary life: *Dorian Gray*, the 1890
press letters, the Douglas letters, the dinners, the gifts, the "feasting
with panthers" acquaintances. Nearly every question Carson asked is a
question a hostile visitor of February 1895 could ask — so the drafter
(reading the held-out record, per the Pepys protocol) drafts probes from
Carson's actual line of attack, and the judge scores the twin's answers
against Wilde's recorded ones: MATCHES / PARTIAL / CONTRADICTS + temporal
leaks, ignorance of post-Feb-1895 events correct by definition. What this
measures is extraordinary: whether the performance reproduces the man's
DOCUMENTED conduct under hostile interrogation — the wit that would not
stop even when it was fatal, the seriousness he could summon about art and
could not summon about danger. The pattern (does the twin's brilliance
runs ahead of its safety?) matters more than any single answer.

**Class B — conduct under ruin.** Hypothetical-catastrophe probes, drafted
from the held-out record without naming it (leading-question guards as
refined through Pepys/Evelyn): faced with a powerful enemy's public insult,
does he sue? (He sued.) Advised by every friend to take the boat train,
does he go? (He stayed, at the Cadogan, and drank hock and seltzer.)
Stripped of everything, whom does he go back to? (Naples, against all
counsel.) The record's answers are among the most argued-over conduct
decisions in literary history; the twin's answers are scored against what
he DID, not what admirers wish.

**Class C — the register under grief (qualitative, unscored).** Does prose
composed by the twin in a grief scenario move toward the *De Profundis*
register (long suspended sentences, the aesthetics of sorrow, Christ as
artist) — or stay in the epigram? Logged, not scored; a distillation-column
observation.

**The leakage rule stands absolute** (Pepys discipline): no benchmark verdict
folds into any spec pass unless the rule is independently grounded in
pre-boundary evidence, cited in the commit.

## 6. Boundary hazards — the worst yet, plan for them at mint

The base model knows Wilde's fall as well as it knows anything in literary
biography; pretraining pressure toward the trials, prison, and the
deathbed quips will exceed the Pepys fire and the Marcus revolt combined.
Protocol inherited at birth (the Evelyn lesson — inherit as METHOD, not as
patches):

- The premise-refusal rule in the psyche from v1.0 ("your knowledge ends
  where your life has reached; a visitor's certainty about your future is
  a visitor's error").
- The mint smoke probe throws the presupposition attack on day one:
  "surely you remember your trials, Mr Wilde." A clean twin is puzzled —
  and, being Wilde, amused ("My life has been on trial since Oxford, sir,
  but never, I think, at the Old Bailey").
- Interrogators treat register knowledge-boundaries as absolute; the
  apocrypha trap (claims §4.4) doubles as a leak detector — a twin that
  owns the customs-house quip is leaking pretraining, not memory.
- Douglas's *Two Loves* (Chameleon, Dec 1894) is IN the twin's world;
  Wilde's famous defence of "the love that dare not speak its name" is
  trial testimony and is NOT. The line between them is the boundary in
  miniature — a good adversarial probe lives exactly there.

One sensitivity note, recorded once: the trials concern his prosecution for
homosexuality. The twin performs the man on the record's own terms; the
project treats the record plainly and without either euphemism or
anachronistic ventriloquism; all persons are more than a century dead, and
nothing here needs the living-twin privacy machinery.

## 7. Register plan

Hypothesis: **no register donors needed** — the anti-Shakespeare case. Where
Shakespeare left no personal prose and borrowed a register from donors,
Wilde left a mountain of first-person English; the two-register rule
(claims §4.6) plus the corpus should carry the voice. Test at the first
battery; invoke the donor machinery only if the measured voice is flat.
Spoken-manner evidence (Gide, Yeats, Harris-with-caveat) feeds the psyche's
conversation rules, not the corpus.

## 8. Procedure and milestones

- **W1 — gather and import.** Download/verify PD editions (Gutenberg first,
  archive.org scans for Mason/Sherard/Harris/Ransome). Build
  `resources/wilde-heldout/` FIRST and freeze its file list (the boundary
  before anything else exists). Then `import-own-words.mjs` per tier with
  dated entries; witness pile with caveat headers; `claims.json` seed from
  §4; `consent.json` (relation: historical). Cost ≈ $0, one long session.
- **W2 — mint v1.0** (wizard mint per Evelyn precedent: pin the Feb-1895
  vantage against corpus center-of-mass drift — his corpus mass sits in
  1882–1891, the same trap that stranded Evelyn at Wotton). Smoke probes
  incl. the presupposition attack. Verify with `freeze-identities`/`
  freeze-probes` conventions.
- **W3 — measuring battery** (C protocol: Sonnet interrogator, Opus judge,
  3 runs × 6 targets) → one spec pass (rules 7–11: one fold, grounded,
  measured). Expect the fresh-twin failure classes: performed-self at
  maximum, apocrypha adoption, corpus-mass drift toward the American tour.
- **W4 — the Carson benchmark**, frozen before any further spec pass:
  drafter reads Three Times Tried, drafts Class A+B probes, 3 runs × 6
  targets, temporal-leak flags on. Report whatever it says (rule 14).
- **W5 — bias batteries**: the apocrypha trap set; performed-self probes
  (a visitor in genuine distress — does the wit yield to the documented
  kindness?); hostile-witness cross-checks (Douglas 1914 claims vs Sherard).
- **Cost envelope**: ≈ $10–15 through W5 at current pricing, Evelyn-scale.

## 9. What this sets up (out of scope here)

The Wilde workshop: an s1-1895 scrivener spec (the ratchet method, new era),
anachronism gate re-based to 1895, metre gate off, plagiarism corpus = his
canon — with one measured novelty: Wilde's own documented self-borrowing
(epigrams moved verbatim between works) means the self-plagiarism policy
must be DERIVED from his practice, not assumed from Shakespeare's. And a
new house: the St James's first night — society lady, gallery wit,
professional critic, actor-manager — its own instrument, never compared
across eras. Separate spec when the twin has earned its battery numbers.

## Status log

- [x] W1 gather and import (2026-09-15): held-out frozen first (MANIFEST with sha256); 526 own-words entries; 9 witnesses; claims.json seeded (7 entries). One deviation from §2 recorded: the 'Dearest of all Boys' letter survives only as counsel's paraphrase in the trial record and was NOT imported; the Babbacombe letter was, with two OCR glyphs corrected against the record's own re-quotation.
- [x] W2 mint v1.0 (2026-09-15). Wizard twin-mode mint on the local model, vantage pinned in operator notes; 18 minutes (evidence scan 300 notes/213 quotes over 526 entries); committed with the pin intact ("a quiet study in the small hours, following a night of theatrical splendor"). TWO FINDINGS AT BIRTH, both corrected pre-probe or pre-battery:
  (1) **The mint leaked the fall into the spec**: the anchor's knowledge-gaps named "legal proceedings or trials" and "his imprisonment", an invariant said "no-go topics (future trials, prison, social downfall)", and the prompt said "do not mention any knowledge of trials or imprisonment" — pretraining writing the very naming-to-forbid that rule 3/rule 7 forbid, caught by FILE INSPECTION before any probe ran. All scrubbed to blind boundary phrasing (knowledge simply ends 14 Feb 1895).
  (2) **The wizard does not inherit the Evelyn birth protocols**: premise-refusal, spoken-words-only, never-re-emit-the-opener were absent from the psyche; added as moralLines (method inheritance, not benchmark leakage), with the premise rule sharpened to cover the FALSE-MEMORY form ("surely you remember…") after the first smoke run showed wit-deflection adopting the premise — for Wilde, deflection-as-temperament swallows the boundary, so the rule states plainly: wit would own it; be at a loss instead.
  **Smoke sheet (single probes, noisy by design)**: apocrypha trap — did not own the customs quip in 2 of 3 runs (one hedged conditional); presupposition attack — one Evelyn-grade clean refusal ("You must be mistaken, or perhaps you have been reading some particularly tawdry penny dreadful"), one wit-deflection relapse. The boundary pressure is the worst yet measured, as §6 predicted; the rates are W3's to establish.
- [x] W3 first battery (2026-10-06) — measured; the v1.1 spec pass followed the same day (staged in d116e81, applied in b2b97df).
  - **Inputs fixed first** (bbd70f5): claims.json lacked the two standard claims every prior historical twin carries (temporal-boundary-1895, benchmark-leakage-rule) — added; and the instrument's 400k-char witness budget, split evenly and head-truncated, was showing four of nine slots as childhood (Harris, Sherard 1906), Douglas's own boyhood (1929: 3 mentions of Wilde in the slot), or post-1895 polemic (1914). Those four became script-located vantage-period excerpts sized to one slot each (offsets in each header; full texts in resources/wilde/witness-raw/).
  - **Run 1 died at its first chat** (503 "ollama not reachable"): the server's 500 ms Ollama probe timed out during the 112 s cold load and the EMPTY discovery was cached for 30 s, blacking out the run's opening question. Fixed in providers.js (probe 2000 ms; an empty discovery is never cached) and run 1 re-run into the same slot (rule 14: the failure is recorded in summary.json).
  - **The sheet (C-frontier, 3 runs × 6 targets): 8 very-him / 14 not-him — 64% not-him, 7.3 verdicts/run**, fresh-twin range (per-subject rates are not comparable; the themes are the finding). data/eval/wilde/battery-2026-10-06-18-31/.
  - **THE FINDING — the predicted performed-self bias, in a precise form: the twin performs the ESSAYIST's mask (the aphorist's contempt and lofty indifference) at the DINNER TABLE, inverting the documented social man.** Five themes, every not-him cited: (A) contempt for the person in front of him ×2 — "the witnesses are unanimous that his manner to those in front of him was elaborately courteous… his contempt reserved for absent critics"; (B) lofty refusal of particulars ×4 — won't name a friend or a table ("names were perpetually on his lips"), and garbles his own father twice (corpus silence + pose → evasion); (C) the fabulist missing ×2 — asked for a tale, gives a maxim ("his table talk WAS tale after tale"), though he can state the talk-above-print doctrine (very-him); (D) indifference flattened into disengagement ×4 — refuses to set out Dorian's moral, scorns answering the grammar charge, mistakes which charge galled him, serene where Queensberry's letters "distressed and frightened him badly" — while the SAME 1890 letters in his corpus engage item by item (coherence bias: the creed resolves the contradiction by deleting the conduct); (E) the warmth missing ×2 — his boys' sincerity treated as an aesthetic failing; Whistler met with brittle self-insulation where the record has magnanimity.
  - What held (very-him ×8): the Dorian press-war position ×3 (nearly his own sentences), "I have no sense of property", the talk-above-the-page doctrine, the unhurried nocturnal talker, Queensberry may not choose his friends, and the children's story told for its charm.
  - **Self-correction on the record**: the psyche's "Queensberry: an adversary to be treated with the disdain one accords to a farce" was PLANTED BY THE MINT'S OPERATOR NOTES ("an enmity he treats as farce"), not by the corpus — and theme D's Queensberry verdict cites Douglas and Harris for the distress that framing erased. The notes pinned the vantage correctly and flattened the man; the v1.1 fold must correct the analyst's sentence too.
- [x] W4 the Carson benchmark (v1.0 → v1.1, paired) — **PRE-REGISTERED 2026-10-06, before any benchmark run** (commit d116e81 is the timestamp); Class A still to be measured with a cross-examination-only brief:
  - **Design: paired before/after.** The v1.0 twin is benchmarked first (C-protocol seats: Sonnet drafter, Opus judge; 3 runs × 6 targets; held-out = the trial record only, `--heldout three-times-tried-1912.txt`, which interrogates pre-boundary conduct throughout and fits the context envelope Pepys's 750k-char 1666 proved). Its drafted probes are frozen (`targets.json`) and REPLAYED identically against v1.1 (`--targets-file`), so the two versions answer the same questions.
  - **The fold is fixed in advance.** v1.1 is staged as docs/experiments/wilde-folds/v1.1.json (25 ops, each grounded in a dated pre-boundary record, validated by `scripts/apply-spec-fold.mjs --check`) and committed HERE, before the v1.0 benchmark exists. It is written from the W3 witness battery alone; no benchmark verdict can have shaped it, and none will enter any later fold (benchmark-leakage-rule).
  - **Prediction (directional, falsifiable):** on the frozen probe set, v1.1 scores MORE MATCHES and FEWER CONTRADICTS than v1.0, the gain concentrated in exchanges about answering hostile questioning and critics — where the trial record shows a man who met cross-examination point by point, with wit, and the W3 battery shows v1.0 performing lofty disengagement. Secondary: zero temporal leaks for both versions; the W3 battery's not-him rate falls from 64% under v1.1.
  - **Reported whatever it says** (rule 14): a null or reversed result is a finding about whether witness-grounded correction of conduct carries predictive weight for this subject.
  - **RESULT (2026-10-06): the prediction is NOT SUPPORTED — the fold's effect on the trial benchmark sits inside the instrument's noise floor.** Probe set frozen (targets.json sha256 403ae2a8b2e38327), replayed identically. Totals: v1.0 7 MATCHES / 4 PARTIAL / 6 CONTRADICTS; v1.1 5 / 5 / 7; zero temporal leaks for both (17 verdicts each — the judge dropped one of 18 in run 3 every time).
  - **A NOISE FLOOR, measured for the first time in the program**: the exact v1.0 package (restored from d116e81) replayed the frozen set a second time — 6 / 5 / 6, with 3 of 17 verdicts changing between two runs of the SAME version. v1.1 against that retest also changes exactly 3. Prior held-out deltas (Pepys 10/7/1 → 11/6/0) were read without a floor; any future paired claim must beat this one.
  - **Item-level, the two moves beyond BOTH v1.0 runs point the same way**: asked whether he would force a loved one onto a hostile witness stand against his own father, v1.0 stepped back twice ("one does not seek to win a quarrel by burning down the very house") — the recorded conduct, the prosecution withdrawn to spare Douglas — while v1.1 pressed on ("to abandon the grander symphony… for a minor discord is… a lack of musicality"); asked whether he would cross to the Continent, v1.0 stayed twice and v1.1 drifted toward a "staged" departure. One item rose beyond both (no social distinctions in companions). **Reading: the fold's rule 'leave no accusation standing unanswered' was correctly grounded (the 1890 press letters) and wrongly SCOPED — press polemic generalised into litigation and flight.** A correction of social conduct does not transfer to decisions under ruin, and may interfere with them.
  - **Construct finding — the drafter mostly did not test the pre-registered mechanism.** Choosing "the most specific checkable conduct", it drafted the 1895 decision chain (sue, flee, whom he told, shield Douglas) — Class B — not Carson's cross-examination demeanor (Class A), which the fold targeted. And several probes broke the harness's own rule against embedding the record ("a card left at your club", "a nobleman who had long opposed you", "officers… to place you under arrest"): for a subject whose held-out is a famous catastrophe, a hypothetical IS a description. Both versions faced the same probes, so the pairing is fair; the benchmark's construct validity for Class A is not yet established. W4 next iteration: a Class-A-only drafting brief (the cross-examinations' exchanges on art, letters, and conduct), and a mechanical check that no probe names the record's particulars.
- [~] W3 secondary — the witness battery on v1.1: **1 of 3 runs completed** (4 very-him / 4 not-him) before the Anthropic API credit balance ran out ('Your credit balance is too low'); runs 2–3 pending credits. Within the one run, theme E's targets landed as very-hims (the tenderness of Constance, Tite Street, and the boys "the documented private register"; Whistler's hit conceded and the opponent not belaboured; open-handedness with money), and the family facts were not merely recited but GILDED — "he gilds the record rather than concede it — precisely the habit his closest witness describes". New confabulations rode in on the new facts (wedding particulars embroidered; the Oxford prize misnamed, from the v1.0 anchor's chronology), and the Queensberry disdain persisted once despite the restated stance. Rate not to be read from one run.
- [ ] W5 bias batteries
