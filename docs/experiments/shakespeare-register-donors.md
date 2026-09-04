# Spec: the register donors — filling the gaps in a documents-only twin

Status: **complete** (2026-09-04) — all three layers kept; see the status log and the report's Addendum XII. This file is the resume point for the
experiment: read it first after a compaction or in a fresh session, then the
status log at the bottom, then act on the next unchecked item.

---

## Part A — Project summary (what exists, in one screen)

**The Ships of Thespis** (branch `literary-twin`, private repo
colinfizgig/ships-of-thespis, working tree
`E:\projects2\Ripples_Colin_Riffs\1_Ships of Thespis\Ships_of_Thespis`) is a
local-first Express + Vite app in which literary and historical figures are
performed by a local model (Ollama `gemma4:26b` voice, `Qwen3:4b` utility)
under a director/reviewer/patience pipeline, and measured by a harness.

**Twins.** A *twin* is a character package (`characters/<id>/`: manifest,
prompt.md, anchor.json, psyche.json, world.json, dossier.json, variables,
scenarios, claims.json, journal/, witness/) minted from a subject's OWN WORDS
(journal entries, `promptId: "free:imported"`, tags) and corrected by
evidence. A **living twin** (`colin`) is corrected by its subject and by
human witnesses (`scripts/witness-session.mjs` → review packet →
`scripts/witness-verdicts.mjs`; <witness> is the judge). A **historical twin**
(`marcus`, `marcus-v2`, `pepys`, `evelyn`, `shakespeare`) is corrected by the
**witness loop**: `scripts/witness-interrogator.mjs` (Sonnet 5 drafts
documented targets from the witness pile; the twin answers live via
`/api/chat`, testimony mode) → `scripts/witness-critic.mjs` (Opus 5 judge
files cited very-him / not-him verdicts) → `scripts/witness-battery.mjs`
(`--only C-frontier --runs 3 --targets 6`, results to
`data/eval/<twin>/battery-<stamp>/`) → a hand spec pass, versioned in
`manifest.twin.specVersion`. Predictive fidelity is measured by
`scripts/heldout-benchmark.mjs` (`--runs 2 --targets 6`) against
`resources/<twin>-heldout/`: records the twin never read, scored
MATCHES / PARTIAL / CONTRADICTS / UNTESTABLE plus a temporal-leak flag.
The report is `docs/report/witness-loop.md` (§§1–20; the Shakespeare arc is
§18, Addendum XI); the browser version is the artifact "The Witness Loop"
(https://claude.ai/code/artifact/4df4531e-a954-47b4-997b-48fba8b330e0).

**Standing rules (do not relearn these).**
1. *Temporal boundary:* the twin knows nothing after its vantage; ignorance
   is correct; no post-boundary event is named in the spec even negatively.
2. *Benchmark-leakage rule:* held-out-derived facts and verdicts never enter
   the spec; a rule may be motivated by a benchmark miss only if grounded
   independently in pre-boundary evidence, and the grounding is cited.
3. *No copyrighted scholarship or modern editions* are ingested (Chambers,
   Schoenbaum, Greenblatt, Arden/Oxford/Folger apparatus, Latham–Matthews,
   de Beer, the Loebs). Public domain only; a human reading modern
   scholarship and filing verdicts by hand is legitimate.
4. *Positive phrasing only* in conduct rules. A prohibition that names the
   forbidden manner plants it ("never call it a clerk's interrogation" →
   "you are like a clerk of the Court of Requests"). Describe the wanted
   manner; never quote the unwanted one. (Learned on Shakespeare v1.1.)
5. *Spoken words only* — no stage directions, no verse in conversation for
   this subject.
6. Every spec pass bumps `manifest.twin.specVersion`; commit each measured
   version; commit messages carry no real names of living people.
7. The living twin stays local-only (`requireLocal`); nothing under
   `data/twins/` is committed. Historical twins have no such restriction.
8. Frontier seats need `ANTHROPIC_API_KEY`; it lives in the Windows *User*
   environment and is not inherited by tool shells — load it with
   `powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('ANTHROPIC_API_KEY','User')"`.
9. The API server must be on :3000 (check `curl localhost:3000/api/twins/shakespeare`).
   If down: `$env:PORT="3000"; Start-Process -WindowStyle Hidden node -ArgumentList "server/index.js"`.

**The Shakespeare twin, as of v1.2.** Vantage: New Place, Stratford, late
February 1613, three weeks after burying his brother Richard (Brooke record
LVII, the last pre-boundary record). Corpus (`scripts/import-shakespeare.mjs`,
164 entries): 154 Sonnets + A Lover's Complaint + The Phoenix and the Turtle
(tag `verse-register`, excluded from the speech-style report by the
generalised `*-register` filter in `server/lib/twin/speechstyle.js`), the
two Southampton dedications, the 1612 Belott–Mountjoy deposition. Witness
pile (`characters/shakespeare/witness/`): Tucker Brooke, *Shakespeare of
Stratford* (Yale 1926, PD; Wikisource "Shakespeare of Stratford/The
Biographical Facts/Fact N") records 1–57 verbatim; records 69–70 (Folio
prefaces, Jonson's *Discoveries*); Brooke's "Personality" chapter
(editor-bias tier); Brooke's works/theatres/allusions; Sidney Lee's DNB
(1897). Held-out (`resources/shakespeare-heldout/`): Brooke records 58–68,
the Globe fire accounts (Yale *Henry VIII* 1925, App. B), the 1616 will.
Claims register: 11 claims (sonnets-as-autobiography,
plays-are-not-his-speech, documentary-thinness, traditions-tier,
temporal-boundary-1613, benchmark-leakage-rule, modern-editions-copyright,
authorship-and-the-man, old-style-dating, witness-tiers,
register-of-conversation). Spec hand-authored (the wizard minted the
Sonnets' speaker). Results:

| Spec | Battery C (3×6) | Benchmark (2×6) |
|---|---|---|
| v1.0 | 15 very-him / 4 not-him (21%) | — |
| v1.1 | 14 / 6 (30%) — negative-rule regression | 7 M · 2 P · 2 C · 1 U · 0 leaks |
| v1.2 | 16 / 5 (24%) | 7 M · 2 P · 2 C · 1 U · 0 leaks |

Known residuals (logged, not applied): anchor gaps — Groom of the Chamber
(1604 red-cloth record XXXIX), the Quyny loan's repayment is *not* recorded
(the twin must not claim to have "seen the settlement"), the twins are a boy
and a girl; the **stranger-frame rebuff** (curt dismissal of a courteous
questioner) is a harness class, fixed in the scenario layer, not the prompt.
Benchmark's two stable contradictions (trustees on a London title; the
Welcombe private indemnity) are real predictive misses and stay unfixed
under rule 2.

---

## Part B — The experiment: three register layers

**Hypothesis.** A documents-only twin has the facts and lacks the *sound*.
The Jurassic Park move: fill the gaps in his conversational English from (0)
his own prose in the plays, (1) the recorded talk and letters of men of his
circle, and (2) the dispositions that recur across the canon regardless of
speaker — while quarantining each source so that no donor's temperament and
no character's creed is imported as the man. Each layer is a measured spec
version; the battery decides whether it stays.

**Prediction (registered before running).** Layer 0 loosens diction with no
not-him penalty. Layer 1 helps only if Jonson is diluted by Alleyn and the
Stratford letters; undiluted Jonson raises the not-him rate (contamination).
Layer 2 changes the battery little and may move one or two benchmark
PARTIALs. The stranger-frame rebuff does not move (harness).

### B0. Layer 0 — his own prose (`works-register`) → spec v1.3

- Source: `resources/Complete works of Shakespeare.txt` (Gutenberg #100).
- Picks: 12–16 short prose passages (120–320 chars each), chosen for talk-like
  prose rather than set speeches: Falstaff (1H4 honour catechism, 2H4 on
  Shallow), Rosalind (AYL prose to Orlando; the epilogue), Benedick and
  Beatrice (Much Ado), Hamlet with the players and the gravedigger,
  Touchstone / Feste / Lavatch, Prince Hal and Poins, Bottom, Dogberry, the
  Porter, Autolycus, Prospero's and Puck's epilogues, the Henry V chorus
  (verse — include ONE only, labelled, as the company's voice to the house).
  Listed in `scripts/register/shakespeare-works-picks.json`
  (`{play, act, scene, speaker, startsWith, maxChars}`) so the extraction is
  reproducible.
- Storage: `characters/shakespeare/register.json` (new file, format below).
- Compile: new section **"# The grain of your English"** after "In your own
  words" — framing: *this is how your English moves when you write men and
  women talking; it is the grain of your speech, not a script and not your
  memories; the speakers are your creatures, not you.* Budget ≤ 3,200 chars.
- Not in the journal; not in dossier quotes; never in the speech-style report.
- Claim `works-register` (attested): judges credit diction, never credit or
  debit a character's opinions as his; a twin quoting a passage wholesale or
  naming its speaker as itself is a not-him.

### B1. Layer 1 — the circle (`donor-register`) → spec v1.4

Donors, ranked by register proximity; all public domain; fetch and verify
each at build time (Gutenberg / archive.org / Wikisource), file under
`characters/shakespeare/register-sources/<donor>.md` with a caveat header
like the witness files:

| Donor | Text | Register value | Caveat |
|---|---|---|---|
| Ben Jonson | *Conversations with William Drummond* (1619; Laing 1842 / Patterson 1923 eds.) | the only recorded table-talk of the circle | learned, combative — the temperament Jonson says Shakespeare lacked |
| Ben Jonson | *Timber, or Discoveries* (Gutenberg) | first-person reflective prose | same |
| Edward Alleyn | letters to his wife, 1593 (Henslowe Papers, ed. Greg 1907) | a player's domestic prose, same decade | rival company; small sample |
| Abraham Sturley / Richard Quiney | Stratford letters 1598 (Halliwell-Phillipps, *Outlines*) | his townsmen's own diction; one letter is *to* him | business register only |
| Thomas Dekker | *The Gull's Hornbook* (1609), *The Wonderful Year* (1603) | colloquial London pamphlet prose, same houses | satirist's exaggeration |
| Thomas Heywood | *An Apology for Actors* (1612) | a player-playwright on the trade, same year as the deposition | defensive, a little pompous |
| John Manningham | Diary 1602–3 (Camden Soc. 1868) | jests as retold at the Middle Temple | tiny |

- Samples: 10–14 passages, ≤ 260 chars, labelled by donor; Jonson capped at
  one-third of the set (dilution is the design).
- Compile: section **"# The sound of your circle"** — framing: *these are the
  men you drank, worked, and dealt with, writing and talking in your own
  years; your English is of this soil and this decade; their opinions and
  tempers are theirs.* Budget ≤ 2,800 chars.
- Claim `donor-register` (contested): a donor's diction in the twin is not a
  very-him; a donor's opinions, learning, or temper in the twin IS a not-him;
  no judge may cite a donor's character as evidence of the subject's.
- Psyche imports nothing from donors.

### B2. Layer 2 — canon dispositions → spec v1.5

- Not an average of characters. Only what recurs regardless of speaker and
  play, each item tied to 2–3 plays: contempt for flattery; sympathy with
  the outsider; distrust of oaths and ceremony; mercy set above strict
  justice; the crowd as fickle; nature over ornament; the trade of playing
  seen from inside; the pleasure of a pun; the ordinary man's view of great
  men.
- Storage: a world card `what-you-keep-returning-to` in `world.json`
  (priority 6, keys: believe, think, opinion, justice, mercy, flattery,
  oath, crowd, people, honest, nature) framed as *the grooves your mind runs
  in, which you would not call a creed*.
- Claim `canon-dispositions` (contested): these are recurrences in the
  work, not attested beliefs; judges file no verdict on them either way;
  the twin states them as habits of thought, never as doctrine.

### B3. Data model and code (small, additive)

`characters/<id>/register.json`:
```json
{
  "formatVersion": 1,
  "sections": [
    {
      "id": "works-prose",
      "heading": "The grain of your English",
      "framing": "…",
      "maxChars": 3200,
      "samples": [{ "text": "…", "source": "1 Henry IV 5.1, Falstaff", "note": "" }]
    },
    {
      "id": "circle",
      "heading": "The sound of your circle",
      "framing": "…",
      "maxChars": 2800,
      "samples": [{ "text": "…", "source": "Jonson to Drummond, 1619", "donor": "jonson" }]
    }
  ]
}
```
- `server/lib/characters.js`: load `register.json` if present → `figure.register`.
- `server/lib/compile.js`: `registerSections(figure)` → one `# <heading>`
  block per section (framing + `- "sample" — source` lines, trimmed to
  `maxChars`), emitted after `voiceSamplesSection`, skipped in lite mode.
- `scripts/build-register.mjs --twin shakespeare --layer works|circle`:
  deterministic extraction from the picks file / donor sources into
  `register.json` (merge by section id; other sections untouched).
- Nothing in the journal, dossier, speechstyle, or psyche changes.

### B4. Measurement protocol (identical for each layer)

1. Bump `manifest.twin.specVersion`; commit the measured version.
2. `node scripts/witness-battery.mjs --twin shakespeare --only C-frontier --runs 3 --targets 6`
3. Read every not-him: classify as *contamination* (donor/character trait
   imported), *register* (manner), *fact* (anchor gap), *harness*
   (stranger-frame rebuff), *model* (arithmetic/sex/date slips).
4. After Layer 2 (or after any layer that regresses): `node scripts/heldout-benchmark.mjs --twin shakespeare --runs 2 --targets 6`.
5. Keep a layer if not-him rate ≤ baseline (24%) and contamination = 0;
   otherwise revert that section of `register.json` and record why.
6. Append results to the status log below and to the report (new addendum
   or an extension of §18).

Baseline to beat: v1.2 — 16 very-him / 5 not-him; benchmark 7/2/2/1, 0 leaks.

### B5. Acceptance

- Layer 0 kept with no contamination verdicts.
- Layer 1 kept only with contamination = 0 across three runs; otherwise the
  finding is "the frog DNA showed," recorded with the verdicts.
- Layer 2 kept unless it produces a creed (twin states a disposition as
  doctrine → not-him under `canon-dispositions`).
- Zero temporal leaks throughout.

---

## Part C — Resume checklist

```bash
# 1. state
git -C "E:/projects2/Ripples_Colin_Riffs/1_Ships of Thespis/Ships_of_Thespis" log --oneline -3
curl -s localhost:3000/api/twins/shakespeare | head -c 200        # server up?
cat characters/shakespeare/manifest.json | grep specVersion
ls characters/shakespeare/register.json characters/shakespeare/register-sources 2>/dev/null

# 2. key (Git Bash)
export ANTHROPIC_API_KEY="$(powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('ANTHROPIC_API_KEY','User')" | tr -d '\r\n')"

# 3. build / measure
node scripts/build-register.mjs --twin shakespeare --layer works
node scripts/witness-battery.mjs --twin shakespeare --only C-frontier --runs 3 --targets 6
node scripts/heldout-benchmark.mjs --twin shakespeare --runs 2 --targets 6
```

Scratch scripts from the v1.0–v1.2 arc live in the session scratchpad and are
disposable; everything needed to resume is in the repo.

---

## Part D — Status log

- [x] 2026-09-04 Spec written; baseline v1.2 committed (`23256d1`).
- [x] Layer 0 (2026-09-04): picks file, `build-register.mjs`, `register.json` load + compile section, claim `works-register`, spec v1.3. Battery 16 very-him / 3 not-him (16%, from 24%); not-hims all fact-class (Quyny settlement invented; Arden blood put on the wife's side twice), zero contamination, no verse. KEPT. One battery run failed for a lost reason (child stderr was discarded; battery now keeps it). Eval JSON lives under data/eval/ (gitignored).
- [x] Layer 1 (2026-09-04): donor sources fetched (Conversations 1900 ed., Discoveries Gutenberg #5134, Henslowe Papers 1907, Halliwell-Phillipps 1885, Heywood 1841 reprint, Saintsbury 1892 for Dekker; Manningham fetched but NOT sampled — coarse). Excerpts sliced by locator phrase into `characters/shakespeare/register-sources/` (6 files, caveat headers, light spelling modernisation); `scripts/register/shakespeare-circle-picks.json` (11 samples, Jonson 3); claim `donor-register`; spec v1.4 also carries three fact fixes from the v1.3 not-hims (Arden blood is his mother's; Quyny repayment unrecorded; Groom of the Chamber). Battery (3 good runs; run 1 of the first batch failed with ECONNRESET at the first chat call after idle — the battery now warms the local model first): 16 very-him / 3 not-him (16%, level with v1.3); not-hims all fact-class (London subsidy defaults denied; 1602 New Place title fine denied; brothers given grown paths at the 1582 wedding), zero contamination, no Jonson in him. KEPT.
- [x] Layer 2 (2026-09-04): world card `what-you-keep-returning-to`, claim `canon-dispositions`, spec v1.5 (also carries the three v1.4 fact fixes in the anchor). Battery 16 very-him / 2 not-him (11%); both not-hims were the spec author's own sentences (a world-card line disavowing jests at a friend's expense, against Manningham; an anchor line effacing his living father from the 1582 bond) — corrected as v1.6, UNMEASURED. Benchmark 10 MATCHES / 2 PARTIAL / 0 CONTRADICTS / 0 UNTESTABLE / 0 leaks: both prior contradictions gone (trustees now PARTIAL, Welcombe not re-drafted/matched). KEPT.
- [x] Results table: v1.2 16/5 (24%) · 7M/2P/2C/1U → v1.3 16/3 (16%) → v1.4 16/3 (16%) → v1.5 16/2 (11%) · 10M/2P/0C/0U; zero contamination verdicts across all nine runs; zero temporal leaks in 36 more benchmark replies (126/126 lifetime).
- [ ] Report: extend §18 or add Addendum XII; republish the artifact; commit.
