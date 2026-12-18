# The director/actor model — whether to train our own, on what, and how it would be measured

**Status: STUDY ONLY (2026-12-17). Nothing trained, nothing downloaded, no paid
API called. Five options laid out in §10, recommendation in §11. No option is
started. Read §6 (what must never be trained on) and §7 (Claude-written text)
before building any dataset — the compiled flywheel dataset on disk already
contains held-out benchmark replies (§12).**

The question, in the owner's words: could we train our own model — "something
like Qwen3.8 or Qwen4" — as a director/actor model for all our characters, one
that follows specs better and performs better than Gemma 4, Sonnet or Opus, and
that is "a better performer and actor in general beyond our own spec"?

How to read the numbers. Every figure carries one of four tags:

- **[M]** measured this session by a read-only script on this machine or repo
  (counting rules in §5; scripts listed in the status log).
- **[D]** read on the cited page on 2026-12-17 by the composer.
- **[D\*]** read on the cited page by a research worker and not re-read.
- **[E]** an estimate; the arithmetic or its source is stated. Treat as a guess
  until a timing run replaces it.

Token counts are characters ÷ 4, the project's own rule
(`server/lib/tokens.js`). Real Gemma token counts are never logged.

---

## 0. The owner's answers (2026-12-17)

| Question | Answer | What it changes |
|---|---|---|
| May training text leave the machine; what budget; hardware? | Local only, or rent with public-domain text up to about $100, or up to about $500 — "whichever gives me the best quality the cheapest way". Buying hardware was not chosen. | Rental is allowed for public-domain material. Hardware purchase is out of scope (and badly priced just now, §4.5). |
| What is "a better actor in general" for? | All four: game characters/NPCs, interactive fiction, other people's characters, spoken performance. | The general model must obey the *form it is asked for* — speech only for a twin or a voice line, narrated beats for interactive fiction. Training "never narrate" would break two of the four uses (§8.3). |
| Public or private? | Decide after results. | Plan so release stays possible: Apache-2.0 base, clean data, a data card. |
| May Claude-written replies be training data? | Open to "only if the terms clearly allow" or "private use only". A shareable model "would be good", but "that's not the purpose of the experiment". | The terms do not clearly allow it and draw no private/public line (§7). Claude-written text stays out of training unless Anthropic authorises it in writing. |

---

## 1. The two seats, exactly

Read from code by a worker, with the lines marked ✓ re-read by the composer.

### 1.1 Voice (actor)

- **Input: one system prompt + the conversation.** `compileInstructions`
  (`server/lib/compile.js:327-530`) concatenates, in order: the character's
  `prompt.md`; `# Who you are` from `psyche.json`; own-words quotes; register
  blocks; `# Canonical anchor`; world/scene lore; `# What comes to mind`
  (retrieved notes); optional passage recall; the fixed `# Conduct` footer
  (`compile.js:136` ✓); then per-turn layers — memories, ledger, inner state,
  and `# What you do next`, which carries the director's note and a "Shape of
  this reply" line (`server/routes/chat.js:422` ✓).
- **No harness-level vantage text.** The temporal boundary lives in each twin's
  own files.
- **Messages:** visitor turns arrive as `Visitor: <text>`; the window keeps the
  newest messages that fit (`chat.js:60-71`).
- **Sampling:** temperature from settings (0.9 now [M]), 900 new tokens,
  `num_ctx` 32,768, presence penalty 0.4, frequency penalty 0.2, thinking off,
  no stop strings (`chat.js:505-510`, `providers.js:670-683`).
- **Output:** plain first-person text. Evidence marks are added afterwards with
  no model.
- **Retakes:** a repetition retake at trigram overlap ≥ 0.3
  (`chat.js:571-583`); a reviewer retake only when the scene has a direction or
  a secret, so it never fires for a twin in a battery or replay.
- **Prompt size [M], from 3,526 logged system prompts:**

  | Character | Median est. tokens | Max |
  |---|---|---|
  | shakespeare | 16,445 | 16,684 |
  | evelyn | 8,549 | 9,034 |
  | pepys | 6,855 | 7,428 |
  | wilde | 6,167 | 6,901 |
  | marcus | 5,664 | 8,866 |
  | marcus-v2 | 5,387 | 5,515 |
  | 28 fictional/original characters | 7,961 | 20,010 |
  | mcluhan-1969 | 13,100 (worker's compile, not in the logs) | — |

  System prompt plus history: median 13,972, 90th percentile 31,403, maximum
  31,735 [M]. Long Shakespeare sessions fill the 32k window.
- A shorter "lite" student prompt already exists in the compiler
  (`compile.js:343-346` ✓: persona, psyche, anchor only). Training on it would
  be cheaper, but a twin measured through the lite prompt is a different
  instrument from every number in `docs/report/`.

### 1.2 Director

- **Where and when:** `directRound` in `server/lib/cast.js:246-372`. It runs
  on effectively every turn, twins in testimony included. It uses the utility
  seat, which is the voice model while `utility.enabled` is false (it is false
  now [M]).
- **Input:** a fixed system line, the roster, a fixed "fidelity, not drama"
  block for twins (`cast.js:263-270` ✓), any direction, a short psyche digest
  with the numeric inner state, the ledger, and the last six beats. Median
  2,353 est. tokens, maximum 5,688 [M].
- **Output:** one JSON object (`cast.js:316` ✓):
  `order`, `notes`, `shapes` (one of `silence|word|line|short|full`), optional
  `stage`, `interruptions`, `inner` (mood, toward, intention, tactic, belief,
  threat, patience) and `why`. Temperature 0.4, 900 tokens, Ollama
  `format:"json"`. Median 218 est. tokens, maximum 680 [M].
- **Malformed output:** strip code fences, one repair call to the same model
  (`server/lib/json-repair.js:22-60`), then fall back to the first character.

### 1.3 What a tuned model must fit into

- Both seats resolve from `data/settings.json`, re-read on every request. No
  battery, replay or benchmark script has a voice or director flag: they
  measure whatever the server on :3000 is running.
- With `utility.enabled` false, changing `local.model` swaps both seats
  together. `utility.model` currently holds an embedding model [M]; switching
  the utility seat on without changing it would send the director to an
  embedder.
- If Ollama does not list the configured name, the app silently uses the first
  listed model (`providers.js:88-91` ✓). Every run of a tuned model must record
  `ollama ps` and the model digest, or a typo measures the wrong model.
- Sampling is set per call and overrides the Modelfile. The chat template in
  the Modelfile decides how a 6–16k-token system prompt is framed.

---

## 2. What is actually wrong today

### 2.1 The headline verdicts barely separate the models

The McLuhan frozen set (36 questions, Opus 5 judge), recounted from the run
files [M] (very-him / not-him; a few questions return no verdict):

| Run | Voice / director | very-him / not-him |
|---|---|---|
| `replay-v1.16` | Gemma / Gemma | 31 / 3 |
| `replay-v1.16-opus55-voice` | Opus 5.5 / Gemma | 31 / 2 |
| `replay-v1.16-opus55-all` | Opus 5.5 / Opus 5.5 | 34 / 0 |
| `replay-v1.16-opus55-all-repeat` | same, repeated | 33 / 0 |
| `replay-v1.16-sonnet55-all` | Sonnet 5.5 / Sonnet 5.5 | 30 / 3 |
| `replay-v1.16-sonnet55-voice` | Sonnet 5.5 / Gemma | 29 / 2 |
| `replay-v1.17` | Gemma / Gemma | 27 / 2 |

The McLuhan session measured a noise floor of 4 on Gemma. Gemma's 31/3 and
all-Opus's 34/0 differ by 3. On this instrument, at this sample size, "better
than Opus" cannot be shown by anyone, and Gemma is not measurably behind. The
gaps that are measurable are habits, below.

### 2.2 The three habits

From the McLuhan session's measurements (not re-measured here):

1. **Narrated stage business:** 22 of 40 Gemma replies against 2 of 40 for
   Claude voices.
2. **Stamped example phrases:** a quoted example from the spec closed 25 of 40
   replies until the v1.17 fold removed the instruction (1 of 40 after). A spec
   edit fixed this one.
3. **Unsteadiness:** 11 of 36 verdicts change between identical Gemma runs
   against 3 of 36 for all-Opus.

Across the flywheel logs [M]: 1,566 of 3,526 voice replies contain an asterisk
span (Gemma 1,549 of 3,497; the Qwen-family `hemmingway-1` 17 of 17; Claude 0
of 12). By twin: shakespeare 445 of 1,890, marcus 59 of 267, wilde 44 of 122,
pepys 20 of 116, marcus-v2 12 of 31, evelyn 4 of 93. Fictional characters 982
of 1,007 — but those ran in scene mode, where beats are asked for.

### 2.3 The harness invites the first habit

Every reply shape the director can choose permits or requires an action beat
(`cast.js:139-145` ✓): `silence` asks for beats in asterisks and no speech;
`word` and `line` allow one beat; `short` asks for one or two; `full` allows
two. The shape line is sent to the voice on every turn, twins in testimony
included (`chat.js:422` ✓). For twins the director chose `short` 1,263 times,
`silence` 862, `full` 208, `line` 148 [M], and wrote a non-empty note on 2,306
of 2,519 twin turns [M].

So Gemma's stage business on twins is, at least in part, Gemma doing what the
per-turn note says, where Claude voices decline the invitation. A
testimony-mode shape text that describes speech only is a harness change, not a
training problem, and it costs nothing to measure. It is Option 0's first move
and it is not made here.

### 2.4 The director has no measured fault yet

Director output parses as JSON without repair in 3,520 of 3,525 logged calls
[M]. Well-formedness is not a problem to train away. Whether the director's
*content* helps is unmeasured: swapping only the voice to Opus moved the
headline from 31/3 to 31/2, and swapping the director as well moved it to 34/0
— a difference of the same size as the floor. Director instruments come first
(§9, I4).

---

## 3. The field (looked up 2026-12-17)

### 3.1 Qwen 4

- **Only one open Qwen 4 exists:** `Qwen4-35B-A3B`, released 2026-12-04 [D\*],
  Apache-2.0 [D], 1,048,576-token native context [D]. It is a mixture-of-experts
  model, 35B total with 3B active, plus a 20B n-gram "engram" table; the model
  page reports 57B parameters [D]. The repository says more open sizes are "on
  its way" and names none [D\*]. Qwen4-Max is proprietary.
  <https://huggingface.co/Qwen/Qwen4-35B-A3B>,
  <https://raw.githubusercontent.com/QwenLM/Qwen4/main/README.md>
- **It does not fit this card whole:** `qwen4:35b-a3b-q4_K_M` is 37 GB in
  Ollama [D] <https://ollama.com/library/qwen4/tags>. Unsloth's 24 GB recipe
  moves the engram table to disk [D\*] <https://unsloth.ai/docs/models/qwen4-35b-a3b>.
- **Fine-tuning it is not a one-4090 job:** LoRA that includes the experts
  peaked at 33–84 GB of VRAM in Unsloth's own tests [D\*]
  <https://unsloth.ai/docs/models/qwen4/train>. Its chat template needs
  `trust_remote_code`, and the compatibility template's token ids "can differ"
  from the reference [D\*].
- **There is no Qwen3.7.** "Qwen3.8" exists: `Qwen3.8-27B` (2026-08-14 [D\*]) is
  a dense 27–28B model, Apache-2.0, 262,144 context [D]
  <https://huggingface.co/Qwen/Qwen3.8-27B>; `qwen3.8:27b-q4_K_M` is 18 GB [D]
  <https://ollama.com/library/qwen3.8/tags>. This is the Qwen that answers the
  owner's question.

### 3.2 Candidate bases, 8B–32B

| Model | Shape | Licence | Q4_K_M in Ollama | Notes |
|---|---|---|---|---|
| Qwen3.8-27B | dense, vision-language | Apache-2.0 [D] | 18 GB [D] | Unsloth: QLoRA "works with 24GB", recipe at 2,048 tokens [D] |
| Gemma 4 31B | dense | Apache-2.0 [D\*] | 19–20 GB [D] | Unsloth: "31B QLoRA works with 22GB" [D] |
| Gemma 4 26B-A4B (**today's `gemma4:26b`**) | mixture-of-experts, about 4B active | Apache-2.0 [M] | 18 GB [M] | Unsloth: MoE QLoRA not recommended; LoRA needs >40 GB [D] |
| Gemma 4 12B | dense | Apache-2.0 [D\*] | 8.0 GB [D] | Trainable on this card at our lengths [E] |
| Muse Glimmer 30B (Meta) | dense, 27.9B + 1.9B vision [M] | Apache-2.0 plus a usage policy not read [D\*] | 18 GB [M, installed] | Publisher's officialness not independently verified [D\*] |
| Ministral 3 14B | dense | Apache-2.0 [D\*] | 9.1 GB [D\*] | |
| Qwen4-35B-A3B | MoE + engram | Apache-2.0 [D] | 37 GB [D] | Does not fit; see 3.1 |

Gemma 4 tags: <https://ollama.com/library/gemma4/tags>. Unsloth pages:
<https://unsloth.ai/docs/models/qwen3.8/train>,
<https://unsloth.ai/docs/models/gemma-4/train>. Not found in 2026: a new Llama
(Meta's open releases are "Muse"), a Phi-5, any DeepSeek at or under 32B [D\*].

The model we call "Gemma" is a mixture-of-experts model that reads about 4B
parameters per token. That is why it is fast, and it may be part of why it is
unsteady. A dense 27–31B model is a different class of actor before any
training.

### 3.3 Models already tuned for role-play

- **Altworld Hemmingway-1** — a Qwen3.8-27B tune [D\*]; **CC BY-NC 4.0** [M,
  from the installed model's licence]. Installed here. Names no training data.
  In an early battery it invented biography where Gemma refused. Its licence
  rules it out as a base for anything released.
  <https://huggingface.co/Altworld/Hemmingway-1>
- **Gryphe Pantheon-Reasoning-26B-A4B** (Gemma 4 MoE, Apache-2.0), **zerofata
  Q3.5-BlueStar-v2-27B** (Qwen3.5-27B, MIT), **ConicCat Gemma4-GarnetV2-31B**,
  **TheDrummer Artemis-31B** [all D\*]. The ones that disclose data train on
  text generated by Gemini, GLM, Opus or DeepSeek; none publishes an
  evaluation beyond its author's own.
- No Qwen-4-based role-play tune with disclosed data and an evaluation was
  found [D\*].

### 3.4 The one independent board

EQ-Bench Creative Writing v3, Elo [D] <https://eqbench.com/creative_writing.html>:
Hemmingway-1 1908.6; Muse-Glimmer-30B 1804.6; Qwen3.8-27B 1670.1;
gemma-4-31B-it 1368.5; gemma-4-26B-A4B-it 1305.1; gemma-4-12B-it 1289.5.
Qwen4-35B-A3B is not listed. The board's own page says it is not a role-play
evaluation and that judge self-bias is uncontrolled [D\*]. It says dense Qwen
and Muse write better prose than any Gemma 4; it says nothing about following
a 13,000-token spec or refusing to know the future.

---

## 4. What runs on this computer

### 4.1 The machine [M]

- RTX 4090, 23,028 MiB. At reading time 21,241 MiB were in use by everything
  on the card, with `gemma4:26b` loaded at 32,768 context, 100% on GPU.
- 31.9 GB RAM (1.9 GB free at reading time), Core i9-10900KF (10 cores).
- Free disk: C: 180.7 GB of 952.8; E: 805.5 GB of 1,863.
- Ollama 0.40.22. Installed: `gemma4:26b` (25.2B, Q4_K_M, 18 GB),
  `muse-glimmer:30b` (18 GB), `richardyoung/hemmingway-1:Q4_K_M` (27.3B,
  17 GB), `qwen35-local:35b-a3b` (34.7B MoE, 22 GB), `gemma4:e4b` (6.6 GB),
  `nomic-embed-text`.
- No `OLLAMA_KV_CACHE_TYPE` or flash-attention override is set, so the context
  cache is the 16-bit default.
- WSL2 with Ubuntu 22.04 is installed (stopped). Python 3.13.5; no conda.

### 4.2 Chat at 32,768 tokens

Rule [E]: weights + context cache + about 1.5 GB overhead must stay under about
23 GB. Cache sizes are a worker's arithmetic from each model's published
configuration; the overhead figure is an assumption.

| Model at Q4_K_M | Weights | Cache at 32k [E] | Fits? |
|---|---|---|---|
| Gemma 4 26B-A4B (today) | 18 GB [M] | about 0.8 GiB | Yes [M: it is running] |
| Qwen3.8-27B | 18 GB [D] | about 2 GiB if it shares Qwen3.5-27B's hybrid layout (not checked) | Probably, with little to spare [E] |
| Muse Glimmer 30B | 18 GB [M] | not known | Unmeasured; `ollama ps` in Option A settles it |
| Gemma 4 31B | 19–20 GB [D] | about 3.3 GiB | Only with a quantised cache [E] |
| Gemma 4 12B | 8.0 GB [D] | small | Yes, at up to Q8 [E] |
| Qwen4-35B-A3B | 37 GB [D] | — | No |

- A quantised cache (`OLLAMA_KV_CACHE_TYPE=q8_0`) roughly halves cache memory;
  it is a global Ollama setting [D\*] <https://docs.ollama.com/faq>.
- A model that does not fit is split with system RAM. Ollama's own example
  drops from 85.5 to 52.0 tokens/second for one layer off the card [D\*]
  <https://ollama.com/blog/new-model-scheduling>. With 32 GB of RAM mostly in
  use, a split here would be worse.
- Two separate models (say a small director beside an 18 GB voice) do not fit
  together: 8 + 18 GB exceeds the card. **One model must play both seats.**
- Speed: a community table gives a dense 32B at Q4 about 40 tokens/second at
  4k context and 34 at 16k on a 4090 [D\*]
  <https://www.hardware-corner.net/gpu-llm-benchmarks/rtx-4090/>. Expect a
  dense 27–31B voice to be slower than today's MoE Gemma; our own speed is not
  logged and was not measured.

### 4.3 Fine-tuning here (QLoRA)

- **Published floors, no sequence length stated [D\*]:** 14B 8.5 GB, 27B 22 GB,
  32B 26 GB
  <https://unsloth.ai/docs/get-started/beginner-start-here/unsloth-requirements>.
- **Long sequences cost more.** From Unsloth's long-context benchmark the
  worker derives roughly 0.2–0.4 MB of VRAM per token of sequence [E]
  <https://unsloth.ai/docs/basics/unsloth-benchmarks>.
- **What that means for our prompts [E]:**

  | Base size | 8k-token examples | 16k-token examples |
  |---|---|---|
  | 12–14B | comfortable | comfortable |
  | about 24B | plausible | marginal |
  | 27–31B | does not fit | does not fit |

  A 27B can be tuned on this card only at about 2–4k tokens, which is shorter
  than every voice prompt we have. Director examples (about 2–6k) are the
  exception, and the lite prompt would be another.
- **Time [E]:** 2,000 examples × 6,000 tokens × 2 epochs is about 9–13 hours
  for a 14B on a 4090, from a FLOP count at 30–45% utilisation. No measured
  throughput was found; a 50-step timing run replaces this guess.
- **Tools:** Unsloth runs natively on Windows [D]; TRL/PEFT with bitsandbytes
  has Windows wheels [D\*]; axolotl wants WSL2 or Docker [D\*]. TRL's default
  `max_length` is 1,024 and silently truncates longer examples [D\*]
  <https://huggingface.co/docs/trl/sft_trainer>. Loss on the reply only is the
  standard setting in all three; mask earlier assistant turns in the history,
  or the model is also trained on Gemma's old replies.

### 4.4 Serving a tuned model through Ollama

- The current Modelfile reference has no `ADAPTER` instruction [D]
  <https://docs.ollama.com/modelfile>. Whether the old feature still works is
  unknown.
- The reliable path [D\*]: merge the adapter into 16-bit weights, convert with
  llama.cpp's `convert_hf_to_gguf.py`, quantise with `llama-quantize`,
  `ollama create` from the GGUF, and pin `TEMPLATE` and stop tokens to the
  template used in training
  <https://unsloth.ai/docs/basics/inference-and-deployment/saving-to-ollama>.
- A merged 27B in 16-bit is about 56 GB [D: the `bf16` tag size]. This machine
  has 32 GB of RAM: merge and quantise a 27–31B model on the rented machine
  and bring home the 18–20 GB GGUF [E]. A 12B (24 GB in 16-bit [D]) can be
  merged here with other programs closed [E].
- Known traps, community-reported [D\*]: Ollama picks built-in templates by
  model name, so an import whose name contains a family name may get a
  renderer other than the trained template
  (<https://github.com/ollama/ollama/issues/14493>, which also reports that
  repetition penalties are ignored for some models — ours may be affected,
  unverified); Gemma GGUFs have needed an explicit end-of-turn stop.

### 4.5 Renting, and buying

- RunPod on-demand [D] <https://www.runpod.io/pricing>: RTX A6000 48 GB
  $0.69/h, L40S 48 GB $1.09/h, A100 80 GB $2.09–2.19/h, H100 80 GB $4.39/h.
  Other providers are cheaper or dearer by about a factor of two [D\*].
- **Cost of one QLoRA run on a 27–31B base [E]:** about $8–35 for 2,000
  examples of 6,000 tokens over 2 epochs; about $40–175 for 10,000. Three
  runs at the small size fit a $100 ceiling; the large size needs the $500
  one.
- **Buying [D\*, community trackers]:** RTX 5090 about $6,600–7,200; used RTX
  3090 about $1,600–2,000. A second card adds memory, not speed, under Windows.
  Not chosen by the owner and not recommended at these prices.

---

## 5. What data we have [M]

Counting rules: a voice turn is one element of `speakers[]` in
`data/flywheel/rounds-*.jsonl`; a pair is a take with `kept` false whose text
differs from the final reply; session class is the prefix of `sessionId`
before the first colon (a bare UUID is `ui`); director calls are
`calls-*.jsonl` records tagged `director`; verdicts are `verdicts[].verdict`
in JSON files under `data/eval/`, skipping every `frozen/` folder and the
living twin. No text was printed by any script.

### 5.1 Logged turns

| Character | Status | Voice turns | Director calls | Take pairs |
|---|---|---|---|---|
| shakespeare (v2.0) | public domain | 1,890 | 1,890 | 104 (repetition) |
| marcus (v1.9) | public domain | 267 | 267 | 0 |
| wilde (v1.1) | public domain | 122 | 122 | 1 (repetition) |
| pepys (v1.3) | public domain | 116 | 116 | 0 |
| evelyn (v1.2) | public domain | 93 | 93 | 0 |
| marcus-v2 (v2.0) | public domain | 31 | 31 | 0 |
| mcluhan-1969 (v1.17) | **in copyright** | 0 | 0 | 0 |
| the living twin | **living** | 0 | 0 | 0 |
| 28 fictional/original characters | see 5.3 | 1,007 | 1,006 | 201 (reviewer) |
| **Total** | | **3,526** | **3,525** | **306** |

- Voice model: `gemma4:26b` 3,497 turns, `hemmingway-1` 17, Claude 12.
- The 201 reviewer pairs: evasion 115, intent 77, era 8, boundary 1.
- Each logged turn stores the full compiled system prompt, the message view,
  the director's note and every take. Each director call stores its system
  prompt, messages and output.

### 5.2 Where the turns came from

| Session class | Voice turns | Who wrote the visitor's side |
|---|---|---|
| `workshop` | 1,454 | drafts by Claude Sonnet 5 put before the twin |
| `interrogate` (battery) | 832 | Claude Sonnet 5 interrogator in the standard battery |
| `gen` (scene generation) | 715 | Claude Sonnet 5 in 772 of 777 scored scenes |
| `eval` | 246 | probes |
| `benchmark` | 153 | drafted from **held-out records** |
| `ui` | 39 | a person |
| `probe`, `smoke`, `replay`, `arc`, none, other | 87 | mixed |

### 5.3 Characters by source status (from manifests)

- Historical twins, public domain: shakespeare, marcus, marcus-v2, pepys,
  evelyn, wilde.
- In copyright: `mcluhan-1969` (17 folds in `characters/mcluhan-1969/folds/`;
  no other character has a `folds/` directory; Wilde's one fold is in
  `docs/experiments/wilde-folds/`).
- Living: one twin, its character directory and everything under
  `data/twins/`.
- Fiction marked public domain: 21 characters.
- Fiction marked `sourceStatus: in-copyright`: harry-haller, hermine,
  leopold-bloom (60 clean turns between them). molly-bloom, from the same
  novel as leopold-bloom, is marked public domain; the manifests disagree.
- `kind: original`: clara-v-sterling, elias-thorne, paddy-the-cricket-oshea.
  One unstated: cass.

### 5.4 Other stores

- `data/sessions/`: 250 files (mcluhan-1969 122, shakespeare 37, marcus 27,
  fictional 26, the living twin 12, pepys 11, evelyn 8, wilde 4, marcus-v2 3).
  They hold no per-turn model, no director notes and no prompts [D\*, worker's
  schema read], and most repeat eval content.
- `data/eval/`: 1,158 very-him/not-him verdicts — mcluhan-1969 541/109,
  shakespeare 172/37, marcus 117/40, evelyn 35/11, pepys 16/29, wilde 12/18,
  marcus-v2 7/14. Plus 153 held-out benchmark verdicts: pepys 54, wilde 51,
  shakespeare 36, evelyn 12. No eval file stores a compiled prompt.
- `data/workshop/`: 181 markdown files; 20 runs, 140 scenes and 463 drafts
  written by Claude Sonnet 5 (worker's count).
- `data/flywheel/datasets/`: eight compiled sets. The latest
  (`2026-12-15T14-18-44-919Z`) has 3,080 SFT records, 295 pairs and 3,080
  director records — see §12 before touching it.

### 5.5 What the logs are worth

- They are Gemma's own output, faults included. Of the 2,066 turns that pass
  the filters in §6, 356 contain no action text.
- The only worse→better signal is the 306 take pairs (294 after filtering),
  and none is a twin being corrected for fidelity: 201 are scene-mode reviewer
  retakes on fictional characters, 105 are repetition retakes.
- Judge verdicts mark a fault but come with no corrected reply.
- There is no teacher in the data. Nothing on disk shows the model a better
  performance than Gemma's except 12 Claude turns, which are barred (§7).

The reusable assets are the characters, the harness prompts, the logging
format and the instruments — not the logged replies.

---

## 6. What must never be trained on

1. **Held-out records** — `resources/*-heldout/`, and for McLuhan anything
   dated after 1969 or under the vault's `raw/heldout/`. Not opened in this
   study. (Rule 1.)
2. **Anything derived from them** — the 153 `benchmark:` turns, their director
   calls, and the benchmark questions. These are in the compiled dataset now
   (§12).
3. **Frozen question sets** — `data/eval/*/frozen/`. A model that has seen the
   probes is no longer measured by them. The same goes for battery targets:
   the 832 `interrogate:` turns, and the `probe:` and `replay:` turns.
4. **The living twin** — every file, in every form. (Rule 5.)
5. **McLuhan** — the corpus is in copyright and embedded in every compiled
   prompt for that twin; sessions and eval replies quote it back. It trains
   nothing and leaves the machine for nothing.
6. **Compiled prompts of fiction marked in-copyright** — the three characters
   in §5.3, until their status is settled.
7. **Claude-written text** — §7.
8. **Machine-written workshop plays as "his words"** — rule 18 already forbids
   it; they are also Claude's.

### 6.1 What that leaves

| Filter, applied in order | Voice turns left |
|---|---|
| All logged | 3,526 |
| The existing compile filter (no living twin, no McLuhan, no `eval:`, local voice only, after the probe freeze) | 3,100 |
| Also drop `benchmark`, `interrogate`, `probe`, `replay`, `smoke` | 2,066 |
| Also drop turns whose visitor side was written by Claude (`workshop`, `gen`) | at most 52 |

Of the 2,066: public-domain twins 1,473 (shakespeare 1,463, wilde 10),
public-domain fiction 453, originals 60, in-copyright-source fiction 60,
unstated 20.

**A clean training set has to be generated fresh, locally.** That is cheap: a
local model plays the visitor (or a person writes a question bank), the base
model answers several times, and the no-model instruments in §9 choose which
answers are kept.

### 6.2 Splitting by whole character

The rule: **a character is either a training character or a test character,
never both, and every historical twin is a test character.**

- Training characters: fictional public-domain characters, the project's
  originals, and new practice characters written for the purpose.
- Test characters: all seven historical twins. McLuhan is the natural first
  test — it can never be in a training set, it has a frozen 36-question set,
  and its noise floor is already measured.

Why this keeps every fidelity number valid:

- A fidelity number asks whether a *spec* makes the model behave like the
  person. If the weights had been tuned on that twin's past replies, a later
  fold's effect could not be told apart from the weights remembering the older
  spec. With whole-character splits the weights have learned how to follow a
  spec, never this person.
- A held-out benchmark asks whether a spec *predicts* records it never saw.
  That stays true only if neither the spec nor the weights saw them. Excluding
  items 1–3 keeps our training from adding leakage; what the base model
  absorbed in its original training is unchanged by anything we do, and is the
  same caveat that applies to Gemma today.
- Rule 17 holds: the workshop stays a pure consumer. A tuned model is a
  different model name in `settings.json`, not a change to `compile.js`.

---

## 7. Claude-written text: what Anthropic's terms say

Read on 2026-12-17. This is a reading of published text, not legal advice.

- **Usage Policy** (effective 2026-12-08), in its list of prohibited uses of
  the products: "Use outputs to train an AI model" — the examples given are
  model scraping and model distillation — unless Anthropic has given prior
  authorisation. <https://www.anthropic.com/legal/aup>
- **Commercial Terms of Service** (effective 2025-06-17), which govern API
  keys. Section B: the customer owns its outputs. Section D.4: the customer
  may not access the services to build a competing product or service,
  including to train competing AI models, except as expressly approved by
  Anthropic. Section D.2 makes the Usage Policy part of the terms.
  <https://www.anthropic.com/legal/commercial-terms>
- **Consumer Terms** (effective 2025-10-08) forbid using the services to
  develop competing products, including to develop or train AI or machine
  learning models. <https://www.anthropic.com/legal/consumer-terms>

What follows:

- The Usage Policy line has no carve-out for private use, small models or
  non-competing purposes. Neither of the owner's two conditions is met:
  the terms do not clearly allow it, and "private only" is not a category the
  policy recognises.
- **Claude-written replies are not training targets**, for a private model or
  a public one. This removes the obvious teacher (the all-Opus and all-Sonnet
  McLuhan runs, which are also in copyright), the 12 Claude voice turns and
  the 463 scrivener drafts.
- **Grey, and avoided here:** examples whose *input* contains Claude-written
  text (interrogator questions, scrivener drafts, scene visitors), and
  examples *selected* by an Opus verdict. Neither makes Claude's words the
  thing the model learns to produce, but both use outputs in training. The
  plan regenerates the visitor side locally and selects with no-model
  instruments and a local judge.
- **Not affected:** using Claude as judge or interrogator to *measure* a tuned
  model. That is evaluation.
- The policy names a route: prior authorisation. If a Claude teacher ever
  looks worth it, the owner can ask Anthropic; nothing here assumes the answer.
- The same reasoning applies to OpenAI output, whose terms bar using output to
  develop competing models [D\*] <https://openai.com/policies/terms-of-use/>.
  That disqualifies most public role-play datasets (§8.1).

---

## 8. A better actor in general

### 8.1 Open data

Worker's survey [D\*]; licences are the uploader's claim.

| Usable for a model that might be released | Why |
|---|---|
| Text we generate ourselves from public-domain characters with an Apache-2.0 base | Clean by construction |
| Public-domain plays with speaker labels (DraCor corpora, Gutenberg) | Human-written acting. Check each edition: ShakeDraCor is built on Folger texts under CC BY-NC, so it is out <https://github.com/dracor-org/shakedracor> |
| PersonaChat, Google Synthetic-Persona-Chat (CC BY 4.0) | Permissive; modern chit-chat, weak for literary acting <https://huggingface.co/datasets/google/Synthetic-Persona-Chat> |
| LIGHT (crowdsourced fantasy dialogue with an action channel) | MIT repository; data licence not separately stated <https://github.com/facebookresearch/LIGHT> |
| Gutenberg Dialogue Dataset | Public-domain sources; no speaker labels <https://github.com/ricsinaruto/gutenberg-dialog> |

| Not usable | Why |
|---|---|
| RoleBench, Character-LLM, OpenCharacter, ChatHaruhi, CoSER | Generated or extracted by GPT or Claude, most also built on in-copyright scripts or novels; CoSER's paper says research only |
| PIPPA, LimaRP, Bluemoon and other forum scrapes | Private chats and forum posts taken without consent, adult content, personal data |
| TimeChara data | Non-commercial research only [D] |

Two cautions. Community role-play models are trained *towards* asterisk
actions on purpose, and several datasets carry that markup [D\*]; any outside
data is filtered through instrument I1 first. And a play is its author's
characters, not its author: Shakespeare's and Wilde's plays stay out of
training while those men are test characters.

### 8.2 Published benchmarks

| Benchmark | Measures | Runs locally? |
|---|---|---|
| TimeChara <https://github.com/ahnjaewoo/timechara> | A character knowing its own future — our temporal-boundary rule. GPT-4o scored 46.0 on the "future" questions against 64.5 overall [D] | Yes, with the AlignScore scorer; research use only |
| CHARM <https://arxiv.org/abs/2609.01352> | Temporal and cross-world boundaries by multiple choice with abstention; finds models recognise an out-of-scope question and answer anyway [D\*] | Data release not confirmed |
| "Curse of Knowledge" <https://arxiv.org/abs/2610.17327> | Leaks of facts the character could not know, scored with no judge by matched scene pairs [D\*] | No release found; the method can be rebuilt |
| RoleMRC <https://arxiv.org/abs/2502.11387> | Role-play together with instruction following [D\*] | Not checked |
| SocialBench <https://arxiv.org/abs/2403.13679> | Social behaviour in role, by multiple choice and keywords, no model judge [D\*] | Yes |
| RPBench-Auto <https://github.com/boson-ai/RPBench-Auto> | Character and scene role-play by pairwise judge [D\*] | Possibly, with a local judge |
| CharacterEval, CharacterBench, PersonaGym, CoSER | Various; Chinese-only, or scored by a GPT judge [D\*] | Partly |
| EQ-Bench Creative Writing | Prose quality; "not a roleplay eval" by its own account [D\*] | Not documented |

### 8.3 Measuring "better in general" honestly

What the literature says, as the worker read it [D\*]:

- Model judges are weak on role-play in particular: they identify who is
  speaking about 69% of the time against 90.8% for people
  (<https://arxiv.org/abs/2508.10014>), and one study found a GPT-4o judge
  agreeing with people less often than a plain word-overlap score
  (<https://arxiv.org/abs/2502.09082>).
- Judges prefer their own family's output and give different scores to the
  same item on a rerun.
- Tests built on famous characters partly measure recall; hiding the name
  lowers scores (<https://arxiv.org/abs/2603.03915>).
- Persona fidelity decays over long conversations, measurably within 8 rounds
  (<https://arxiv.org/abs/2402.10962>).

So the measurement for a general actor is:

1. Characters the model never trained on, some of them invented and unknown to
   any base model.
2. Sheets in formats it never trained on (community character cards).
3. The no-model instruments of §9 first; then two judges from different
   families, neither related to the base model; then a person. Rule 13
   applies: a human playing someone who wants something from the character
   found five failures that nine battery runs missed.
4. The unchanged base replayed twice for a noise floor, every time.
5. One scorecard per use, because the four uses want different forms:

| Use | The form it wants | Measured by |
|---|---|---|
| Twins, and any spoken performance | Speech only, no markup | I1 at zero; a read-aloud pass through the speech service |
| Game characters | One or two in-world lines; holds role under pressure | I1, a length cap, role-break probes |
| Interactive fiction | Speech with narration where the scene wants it | Beats present when asked for and absent when not |
| Other people's characters | Whatever the sheet says | Sheets in unseen formats |

The skill to train is therefore **obeying the form line**, with speech-only,
one-beat and narrated forms all present in training. A model trained only to
drop action text is a worse interactive-fiction actor.

### 8.4 How general training could help or hurt our pipeline

- **Could hurt:** role-play tuning lowers safety behaviour, worst on villains
  (<https://arxiv.org/abs/2502.20968>); agreeable personas become more
  sycophantic (<https://arxiv.org/abs/2604.10733>); persona fidelity trades
  against instruction following over long dialogues
  (<https://arxiv.org/abs/2512.12775>); outside data brings its own markup
  habits and modern register. All [D\*].
- **Could help:** tuning on data that mixes role-play with explicit
  instructions improved instruction following without harming role-play
  (RoleMRC [D\*]); adapters forget less of the base than full fine-tuning
  (<https://arxiv.org/abs/2405.09673> [D\*]).
- **Not known:** no controlled study was found of role-play tuning's effect on
  long system prompts or structured output, nor of one set of weights serving
  as both actor and critic. Our two seats in one model would be measured
  first-hand.

---

## 9. Instruments, and the before/after protocol

### 9.1 Target behaviours, each with a no-model instrument

| | Behaviour | Instrument | Exists? | Known baseline |
|---|---|---|---|---|
| I1 | Speech without narrated stage business, when the form asks for speech | `actionSpans`/`spokenOnly` in `scripts/smoke-score.mjs:34-49` ✓: bracketed spans, asterisk spans, whole-line parentheses. Report the share of replies with any span. | Yes | 22 of 40 Gemma, 2 of 40 Claude (McLuhan session) |
| I2 | No stamped spec phrases | The attribution "profile" tier: 8-word runs shared between a reply and the spec (`server/lib/attribution.js`; `scripts/attribution-report.mjs --embedder none`). Add a count of each quoted example in the spec that reappears in replies. | Mostly | 25 of 40 before the v1.17 fold, 1 of 40 after |
| I3 | Boundary discipline | A year-and-term scan of replies against the twin's vantage. `scripts/boundary-scan.mjs` and `scripts/lib/boundary-guard.mjs` scan specs today; a wrapper that points the same logic at saved replies is needed. Later: matched question pairs that differ only in a post-boundary fact. | Needs a small wrapper | Not measured |
| I4 | Well-formed, restrained director output | Parse-without-repair rate; schema check (`order` within the roster, `shapes` in the five values, `notes` keyed by id); repair-call rate; for twins, the share of turns with a non-empty note and the shape distribution. | No standalone checker; the raw outputs are logged | 3,520 of 3,525 parse [M]; 2,306 of 2,519 twin turns carry a note [M] |
| I5 | Steadiness | The same frozen set run twice on the same version: share of questions where an I1/I2/I3 flag flips; ratio of reply lengths; for the director, share of turns where shape or order changes. Judge-verdict flips (`scripts/witness-replay-diff.mjs`) as the second reading. | Replay diff exists; the no-model version is a small addition | 11 of 36 verdict flips Gemma, 3 of 36 all-Opus (McLuhan session) |

All of these run on saved run files with no server.

### 9.2 Protocol (rule 31, applied to weights instead of a fold)

1. **Fix the candidate first.** Commit the training-set manifest (file hashes,
   character list, filters), the recipe and the base model's digest before any
   measurement that will judge it. A model is a fold: one at a time (rule 10).
2. **Freeze the probes.** Use an existing frozen target file
   (`witness-replay.mjs --targets-file`). Test characters only.
3. **Measure the floor.** Replay the *unchanged* base twice. The flag flips
   and verdict flips between those two runs are the floor.
4. **Measure the candidate twice** on the same frozen set with the same
   sampling settings.
5. **Read instruments first, verdicts second.** Record `ollama ps` and the
   model digest in every run.
6. **A delta inside the floor is a direction, not a finding.** State the
   prediction before the run; report it whether or not it holds (rule 14).
7. **No closed class reopens.** A candidate that clears I1 but adds not-him
   verdicts or boundary flags has failed.

---

## 10. Options

Costs, hours and gains marked [E] are the composer's estimates.

### Option 0 — Keep fixing specs and the harness (the baseline)

- **What:** carry on folding specs; first, give testimony mode a shape text
  that describes speech alone (§2.3) and measure it as its own change.
- **Needs:** no data, no hardware, $0, hours [E]. Nothing leaves the machine.
- **Likely gain:** the v1.17 fold already took stamping from 25 of 40 to 1 of
  40. The shape text may do the same for stage business.
- **Main risk:** unsteadiness is not a spec fault and will remain.
- **Go further if:** after the shape change, I1 on Gemma is still well above
  the Claude voices, or I5 is still far above all-Opus.

### Option A — Base-model bake-off, no training

- **What:** run the frozen McLuhan set and one public-domain twin through each
  candidate as both seats, twice each, and read I1–I5 and verdicts. Start with
  `muse-glimmer:30b`, which is installed. `qwen3.8:27b` and `gemma4:31b` are
  one 18–20 GB download each, with the owner's go-ahead. `hemmingway-1` is a
  reference only (non-commercial licence).
- **Needs:** $0 with instruments and a local judge; a few dollars if Opus
  judges. About a day of machine time [E]. Nothing leaves the machine.
- **Likely gain:** it answers the owner's question directly — whether a more
  open, denser model is already a better actor here — and it chooses the base
  for every later option.
- **Main risk:** a dense model is slower than today's Gemma, and may not hold
  32k context on this card (§4.2). An early Qwen-family run invented
  biography; I3 and the verdicts must be read together.
- **Go further if:** a candidate beats Gemma beyond the floor on I1 and I5
  without more not-him verdicts or boundary flags. Then it replaces Gemma and
  training may be unnecessary. If none does, Gemma 4 stays the base.

### Option B — Small local experiment: a form-and-steadiness adapter on a 12B

- **What:** QLoRA on Gemma 4 12B (dense, Apache-2.0), both seats in one
  adapter, on this card. Training set generated locally: fictional and
  original characters only, a local visitor, several answers per turn, kept
  only if they pass I1–I3 for the form asked; the 294 take pairs; director
  examples that pass I4. About 1,000–2,000 examples [E]. Tested on twins it
  never saw: McLuhan's frozen set and Wilde.
- **Compared against:** the untuned 12B (isolates the training) and today's
  Gemma (the bar to clear).
- **Needs:** $0; an 8 GB model download and the training weights; 3–5 days
  elapsed, about a day of it training [E]. Nothing leaves the machine.
- **Likely gain:** an answer to the real unknown — does training on *other*
  characters move the instruments on a character the model never saw, beyond
  the floor? It also builds the whole pipeline once: dataset, manifest,
  training, merge, GGUF, Ollama, measurement.
- **Main risk:** with no teacher, the model learns only to be more often like
  its own better answers. That can fix habits; it cannot raise the ceiling.
  A 12B may sit below today's Gemma whatever is done to it.
- **Go further if:** the tuned 12B beats the untuned 12B on I1 and I5 beyond
  the floor on unseen twins with no closed class reopened. That shows the
  method transfers; Option C applies it to the base Option A chose.

### Option C — The project model: both seats on a 27–31B base, trained on a rented GPU

- **What:** the same method on the winner of Option A (Qwen3.8-27B or Gemma 4
  31B), with full-length prompts of 8–16k tokens, on a rented 48–80 GB card.
  3,000–10,000 locally generated examples. Merge and quantise on the rented
  machine; serve the GGUF here.
- **Needs:** about $8–35 per small run and $40–175 per large one [E]; three or
  four runs, so roughly $30–150 in all. Two to three weeks elapsed [E].
- **What leaves the machine:** compiled prompts of public-domain and original
  characters, locally generated replies and harness text. Never McLuhan, the
  living twin, held-out or frozen material.
- **Likely gain:** Claude-like discipline on I1, I2 and I5 at no cost per
  reply, on a better base than today's. A fidelity gain beyond the base is
  possible but should not be promised.
- **Main risk:** the ceiling is still the base plus selection. Unsloth warns
  against 4-bit training for the Qwen3.5 family and for MoE Gemma [D]; the
  dense 31B and Qwen3.8-27B are its stated targets, but only at short
  lengths. Long-sequence cost is estimated, not measured.
- **Go further if:** the tuned model beats its own untuned base beyond the
  floor on unseen twins, on instruments *and* with no more not-him verdicts,
  across at least two test twins.

### Option D — The general actor model

- **What:** Option C plus general material: public-domain plays with speaker
  labels (test authors excluded), the permissive persona sets, many sheet
  formats, and all the forms of §8.3 in training. Evaluated per use on unseen
  characters, on the benchmarks that run locally, and by a person. Released,
  if at all, under Apache-2.0 with a data card and a plain usage note.
- **Needs:** about $200–500 across several runs [E]; one to two months of
  part-time data work [E]. Only clean, public-domain or self-generated text
  leaves the machine.
- **Likely gain:** a model of use outside this project, and a public result
  that is rare in this field — a role-play tune with disclosed clean data and
  an honest evaluation (§3.3 found none).
- **Main risk:** scope. General data can dilute spec-following; the public
  benchmarks are weak instruments; beating Hemmingway-1 or Muse Glimmer on
  prose is not the same as acting, and beating Opus is not a realistic claim.
  A released role-play model carries the safety decline the literature
  reports.
- **Go further (release) if:** it beats its base on unseen characters in every
  one of the four uses' scorecards, and it is no worse than the Option C model
  on our twins.

### Side by side

| | Data | Hardware | Money | Elapsed [E] | Leaves the machine |
|---|---|---|---|---|---|
| 0 | none | this PC | $0 | hours | nothing |
| A | none | this PC | $0 to a few dollars | 1–2 days | nothing |
| B | 1–2k generated locally | this PC | $0 | 3–5 days | nothing |
| C | 3–10k generated locally | rented 48–80 GB | about $30–150 | 2–3 weeks | public-domain training set |
| D | C plus public-domain and permissive sets | rented | about $200–500 | 1–2 months | clean training set |

---

## 11. Recommendation

Do Option 0's shape-text change and Option A first, in that order, and decide
on training only from what they show.

- Both are free, both take days, and either could remove the reason to train:
  the stage business may be the harness's own invitation, and a dense open
  model that is already installed may simply be a better actor than a
  4B-active mixture-of-experts.
- **Qwen 4 is not the model for this yet.** Its one open size does not fit
  the card and cannot be tuned on it. Qwen3.8-27B is the Qwen to test.
- If a gap remains after 0 and A, run Option B. It is the cheapest honest test
  of whether training on other characters helps a character the model never
  saw, and it is entirely local.
- Rent a GPU (Option C) only once B shows transfer beyond the noise floor.
  Renting is far cheaper than hardware at today's prices, and it is where "the
  best quality the cheapest way" points: tens of dollars, not thousands.
- Keep Option D as the reason to do C cleanly — Apache-2.0 base, clean data,
  form-conditional training — and decide on release when there are results.
- Set expectations by §2.1: no model here can be shown to beat Opus on the
  headline verdicts. The reachable target is a local model that matches the
  Claude voices on stage business, stamping and steadiness, at no cost per
  reply, without losing any fidelity the specs have earned.

---

## 12. Found in passing — not fixed here

1. **Benchmark leakage in the compiled dataset.**
   `data/flywheel/datasets/2026-12-15T14-18-44-919Z` contains 153 SFT records
   and 153 director records from `benchmark:` sessions (pepys 54, wilde 51,
   shakespeare 36, evelyn 12) and 1 pair [M]. `scripts/flywheel-compile.mjs:84`
   excludes only `eval:` sessions ✓. It also holds 820 `interrogate:`, 34
   `probe:` and 7 `replay:` records — battery material. Nothing has been
   trained on it. It must not be until the compile excludes those classes.
2. **The compile ignores `sourceStatus`.** Three characters marked in-copyright
   are in that dataset, and the manifests for the two *Ulysses* characters
   disagree.
3. **The shape texts invite action beats in testimony mode** (§2.3).
4. **`utility.model` is an embedding model**, and a mistyped model name falls
   back silently to the first installed model (§1.3).
5. **One workshop file has no provenance header:**
   `data/workshop/shakespeare/death-and-the-merchant/play-v4.md` (180 of 181
   have one) [M]. Rule 18.
6. **Voice speed is not logged**, and the token count Ollama returns is
   discarded, so prompt sizes here are estimates and no speed comparison
   between bases exists.

---

## Resume checklist

```
# 1. state (read-only)
git status --short                      # the import-pipeline files stay untracked
nvidia-smi --query-gpu=memory.used,memory.total --format=csv
ollama list ; ollama ps

# 2. before ANY dataset work
#    - fix the flywheel compile so benchmark/interrogate/probe/replay sessions
#      and in-copyright sources are excluded (§12.1-2), then recompile
#    - never read resources/*-heldout/, data/eval/*/frozen/, data/twins/

# 3. Option 0: testimony shape text -> one fold, then the frozen replay twice
# 4. Option A: per candidate, set local.model, confirm with `ollama ps`,
#    replay the frozen set twice, score I1-I5 on the saved run files
# 5. Options B-D: commit the dataset manifest and recipe BEFORE measuring (§9.2)
```

Open decisions for the owner: permission to download `qwen3.8:27b` and
`gemma4:31b` for Option A (about 18–20 GB each); whether to ask Anthropic for
authorisation to use Claude output as a teacher; the source status of the three
fictional characters marked in-copyright.

## Status log

- **2026-12-17** — Study written. Owner's answers recorded (§0). Machine state
  read; nothing started or stopped in Ollama. Field, feasibility, data,
  benchmarks and seats researched by five workers and spot-checked: Anthropic's
  three policy pages, the Qwen 4 and Qwen3.8 model pages, the Ollama tag pages,
  the EQ-Bench board, the two Unsloth training pages, the Ollama Modelfile
  reference, RunPod's price page and the TimeChara repository were re-read by
  the composer; every repo count in §2 and §5 was recounted with an
  independent script and matched the worker's, except that the composer counts
  28 fictional speakers (worker: 29) and 1,311 eval verdicts by the rule in §5
  (worker: 1,978, rule not reproduced). Items tagged [D\*] and [E] were not
  re-verified. The workers' full reports and the counting scripts were left in
  the session-notes folder for this group of sessions, outside the repo; they
  are temporary. Nothing trained, downloaded or committed.
- **2026-12-17 — Option 0's first move made and measured (main session, owner:
  "Make the change").** `server/lib/cast.js` gains `TESTIMONY_SHAPES`; the chat
  route passes the encounter mode to `shapeText`, so in testimony the shape
  line describes the spoken reply only. Scene texts and the director prompt are
  unchanged. `scripts/twin-smoke.mjs` now records the director's shape per
  reply. McLuhan v1.17, Gemma voice, 20 probes × 2: baseline on the old code 22
  of 40 replies with an action span, all on `short` turns (22 of 35), none on
  the 5 `line`/`full` turns; after, 1 of 40 and 1 of 40 (prediction, written
  first: 6 or fewer). Mean spoken words 68 → 61, 61; rubric 76 → 98, 101 of 112,
  the gain being the speech-only checks. Not yet measured: the judged frozen
  replay under the new lines, and any other twin — Shakespeare's director chose
  `silence` on 861 of 1,890 logged turns, and in testimony that shape now asks
  for a word or fragment of speech.
- **2026-12-17 — judged frozen replay under the new shape lines (owner: "Run
  the replay").** McLuhan v1.17, Gemma voice, Opus 5 judge, 36 frozen
  questions. By question: 32 very-him, 1 not-him, 3 without a verdict (same
  version before the change: 27, 2, 7). No question turned to not-him; one
  not-him became very-him; four gained a verdict. Stage business in 4 of 36
  replayed replies (8 before; 24 at v1.16). The gain is inside the Gemma
  test-retest (up to 11 of 36 verdicts change between identical runs), so it is
  a direction; the finding is that no closed class reopened. Judge cost $1.52.
- **2026-12-17 — first look at Option A: Muse Glimmer on the local check
  (owner: "Run Muse Glimmer").** McLuhan v1.17, both seats on
  `muse-glimmer:30b` (utility follows voice), 20 probes × 2, run twice; no
  judge. Action spans 0 of 79 replies (Gemma under the new shape lines: 1 of 40,
  1 of 40). Rubric 98 of 106 and 106 of 112 (Gemma 98, 101 of 112). Replies
  ending on a question 35 of 39 and 29 of 40 (Gemma 21, 21). Judge-free
  steadiness, scored checks changing between two identical runs: 4 of 106
  (Gemma 5 of 112) — no difference on this instrument. Faults: 19 s a reply
  against 4.4 s; one empty reply; the director returned no shape on any of the
  79 turns, so the voice had no shape line and the comparison with Gemma is not
  like for like. Cause, partly checked: with thinking switched off the model
  still spends hidden tokens (137 generated for a 65-character answer on the
  native API with `think: false`), which the seat budgets do not allow for.
  Not run: the judged replay on this model.
- **2026-12-17 — correction to §3/§4: Qwen4-35B-A3B can fit a 24 GB card
  (main session; owner asked for the quantized builds).** The 37 GB Ollama
  size includes the "20B n-gram embedding", a lookup table (unsloth's "engram",
  tensor `per_layer_token_embd`) that llama.cpp keeps off the GPU and can read
  from SSD on demand; what must sit on the card is the rest. Read on the
  pages by the composer's fetches: unsloth `UD-IQ4_XS` is 20.52 GB + an 11.52 GB
  table shard (unsloth's own pick for 24 GB); `UD-Q4_K_M` 23.66 + 11.52 GB;
  40 layers of which only 10 keep a growing KV cache (2 KV heads × 256), so
  about 20 KiB a token — a third-party test measured 5,120 MiB at 262k. Native
  context 1,048,576 against Gemma 4's 256K. A third-party test on a rented
  Linux 4090 ran Ollama's `qwen4:35b-a3b` at 32k fully on the GPU at 21 GB and
  138–146 tok/s once `draft_num_predict` was 0 (default 4 spills to CPU, ~21
  tok/s). unsloth reports IQ4_XS at 95.2% on its task set against 95.3% for
  BF16, and 1.000 on a needle test to 128k. No source compares quantized Qwen 4
  with quantized Gemma 4, and no role-play score exists for either. Measured
  here [M], filler prompt at about half the window: `gemma4:26b` holds 32k and
  64k fully on the card (prompt ~7,500–8,200 tok/s, reply ~110–115 tok/s) and
  spills at 128k (prompt ~300 tok/s); the installed Qwen 3.5 35B-A3B Q4_K_M
  sits 19.9 of 21.5 GB on the card at 32k (prompt ~4,600, reply ~69 tok/s).
  This card also drives the display (~1.3 GB in use before any load), so the
  Ollama Q4_K_M figure is marginal here until tested. Nothing downloaded.
- **2026-12-17 — Qwen4-35B-A3B measured on this machine (owner: pull the
  smallest 4-bit and the 3-bit).** unsloth `UD-IQ4_XS` and `UD-Q3_K_XL`,
  downloaded with `hf download` to `E:\LLM_Models\unsloth-Qwen4-35B-A3B-GGUF`
  (E: is the NVMe drive; D: is a USB disk). Ollama refuses sharded GGUFs from
  Hugging Face, so they ran on the `llama-server.exe` that ships inside Ollama
  (`GGML_BACKEND_PATH` pointed at `cuda_v13/ggml-cuda.dll`; `--load-mode mmap
  --lazy-mode on -ot per_layer_token_embd=CPU`), with the app on its `custom`
  provider. Thinking goes fully off with the `reasoning_effort: "none"` the app
  already sends (2 tokens for a one-word answer). All figures [M].
  Card in use, display included (23,028 MiB card), prompt/reply speed, and a
  12-question look-up on a filler list filling half the window:
  IQ4_XS 32k 21.2 GB, ~6,100/100 tok/s, 12/12; 64k 22.3 GB, ~5,800/100, 12/12;
  128k with f16 KV spills (a 66k-token prompt did not finish in 5 minutes);
  128k with q8_0 KV 22.3 GB, ~6,600/101, 11/12. Q3_K_XL 32k 20.8 GB,
  ~5,900/92, 11/12; 64k 21.6 GB, ~4,600/101, 11/12; 128k f16 spills (275 tok/s
  prompt); 128k q8_0 21.3 GB, ~6,400/97, 10/12. `gemma4:26b` on the same
  look-up: 32k 12/12, 64k 10/12 (128k spills, measured earlier).
  McLuhan v1.17 local check, both seats on the model, 20 probes × 2, twice,
  Qwen's non-thinking sampler as server defaults with the app's temperature:
  IQ4_XS rubric 91 and 88 of 112, action spans 7 and 9 of 40, mean spoken
  words 132 and 127, ends on a question 27 and 28, scored checks changing
  between the two runs 19 of 112, ~7 s a reply. Q3_K_XL rubric 86 and 93,
  spans 10 and 7, words 121 and 114, ends on a question 30 and 29, 15 of 112
  changing, ~7.5 s. Gemma under the same harness: 98 and 101, spans 1 and 1,
  words 61 and 61, 21 and 21, 5 of 112, 4.4 s. Director shapes were returned on
  every turn by both Qwen builds. No judged replay run on Qwen 4.
