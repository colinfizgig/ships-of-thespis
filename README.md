# The Ships of Thespis — literary characters rebuilt part by part

**The Ships of Thespis** (formerly *Off-Book*, before that *Figures*) is a local-first company of characters from any book. Thespis was the first actor — the first to step out of the chorus and speak as someone else, and the man who brought the mask onto the stage; the ship of Theseus is the old question of whether a thing rebuilt plank by plank is still itself. These characters are rebuilt part by part — psyche, memory, world, the drift of experience — and the wager of the app is that they are still themselves, and that meeting them is a new way to read: set a scene, direct, play a part, and meet characters who remember, feel, want, grow, and act on their own. Text on any provider; voice via OpenAI cloud when a key is present.

The look follows the idea: **the house is dark, the script is paper.** The mark is comedy and tragedy in one circle, split by a line — a few abstract strokes in the spirit of the original figure; the headline — *"A local habitation and a name."* (A Midsummer Night's Dream, V.i: what the poet's pen gives to airy nothing) — sits under a spotlight from above, with Leontes' *"If this be magic, let it be an art lawful as eating"* beneath it; playbill cards carry a spotlight that follows the cursor; the transcript stays on warm-lit paper because that is what you read. Two alternative headlines (Winter's Tale "Be stone no more"; Hamlet "in a fiction, in a dream of passion") are wired in `HERO_LINES` in `App.tsx`. The theatrical layer lives in `src/theatre.css` on top of the original stylesheet. **Night reading:** the *Lights down / House lights* pill in the header of every screen switches the paper surfaces (transcript, panel, wizard, worlds, evaluate) to a low-lamp dark palette; the choice is remembered (`localStorage` `off-book-theme`), it follows the system preference until you choose, and a double-click on the pill goes back to following the system. Only the paper tokens change — the house, gilt, mask, and beam were already dark.

It runs entirely on your own machine against a local LLM (Ollama, LM Studio, KoboldCpp, or llama.cpp server), with OpenAI as an optional cloud fallback.

The current prototype includes four encounters: Victor Frankenstein, the Creature, Cass from *The Debrief*, and John Dowell from Ford Madox Ford's *The Good Soldier*. Each is an independent character package on disk — new characters appear automatically when a package directory is added.

## What it looks like

*The house.* The company on the landing page — dark theatre, the mask, the spotlight beam, tonight's players.

![The library: dark house, hero line, and the company of characters](docs/screenshots/library.png)

*A living scene.* Victor pressed about the door he keeps watching: the director's private notes (with the shape chosen for each reply), the visitor's action beats in asterisks, and a reply played from his inner state — these can be hidden with one click when they pull you out of the scene.

![An encounter: director notes, action beats, and Victor answering under pressure](docs/screenshots/encounter.png)

*Inside them right now.* The Reality panel mid-scene: Victor's intention and belief about the visitor, mood axes and patience moving beat by beat (+30 patience for being heard, +14 fear for a question too close to the bone), his stance toward the visitor, and the reality variables — Justine's fate one click from *Executed (canon)* to *Acquitted*.

![The Reality panel: inner life, patience, and reality variables](docs/screenshots/inner-life.png)

## The browser demo

A static demo runs on GitHub Pages — no install, no server: the library, testimony and living scenes, the director (notes, shapes, review-and-retake), inner life with patience, the stage narrator, scenarios, and reality variables for the whole committed company: every literary character and original, plus the historical twins (Marcus, Pepys, Evelyn, Shakespeare, Wilde) at their current spec versions. The demo is voiced by the engine the visitor picks, not the local model the twins were measured on. The largest packages (Shakespeare, Cass) need Ollama or an own key; the in-browser window is too small for them. Living twins never ship: the build fails if one reaches the bundle. Everything runs in the visitor's browser; nothing they write leaves their machine. Three engines, chosen on the landing page:

- **In this page (WebLLM)** — Llama 3.1 8B quantized over WebGPU (~4.6 GB, downloaded once and cached; needs desktop Chrome/Edge and a real GPU), or Llama 3.2 3B for lighter machines.
- **Ollama on your machine** — the demo talks straight to `localhost:11434`, so any installed model plays. Start Ollama with `OLLAMA_ORIGINS` set to the demo's origin (or `*`) so it accepts the page.
- **Your own key** — any OpenAI-compatible endpoint; the key lives in the browser's storage and is sent only to the endpoint you name.

The demo is the real pipeline in reduced form: no retrieval, memory, growth, worlds-building, wizard, evaluation harness, or voice — those need the full local app. It builds with `npm run build:demo` (the server libs bundle into the page; `src/demo/` provides the fetch shim, engines, and the round) and deploys via `.github/workflows/demo.yml`.

## Quick start

1. Install [Ollama](https://ollama.com) and pull a model. On a 16GB+ GPU:

```bash
ollama pull mistral-small3.2
```

   (Any chat model works; a 12B+ model, or a roleplay fine-tune such as Cydonia 24B, holds character noticeably better than small models.)

2. Install and start:

```bash
npm install
```

```bash
npm start
```

3. Open http://localhost:3000. The status badge in the header shows which provider is active; click it to pick a model, set the context window, or switch providers.

> **Context window note:** the app's "context window" setting controls how much character material is compiled into the prompt. Ollama also has its own serving limit — if responses seem to forget the character, raise it by setting the environment variable `OLLAMA_CONTEXT_LENGTH=16384` (or higher) before starting Ollama. Cass, the largest character, needs 16K; the others fit comfortably in 8K.

> **Thinking models** (Qwen3/3.5, Gemma 4, DeepSeek-R1, etc.): the app sends `reasoning_effort: "none"` on every local call, because a thinking model otherwise spends its whole token budget on hidden reasoning and returns an empty reply. Ollama honors it; on llama.cpp also pass the flag below.

### Alternative: llama.cpp

`llama-server` (llama.cpp) on port 8080 is auto-detected the same way, and can load models straight out of an Ollama blob store — no re-downloading. Two flags matter: `--jinja` (use the model's real chat template) and, for "thinking" models like Qwen3.5, `--chat-template-kwargs "{\"enable_thinking\":false}"` — otherwise the model spends its whole token budget reasoning and the character says nothing. Example:

```bash
llama-server -m <path-to-gguf-or-ollama-blob> --port 8080 -c 16384 -ngl 99 --jinja --chat-template-kwargs "{\"enable_thinking\":false}"
```

No API key, no accounts, no network required. Adding an OpenAI key to `.env` enables cloud text fallback and voice mode.

## Architecture

- React + Vite browser application, served statically by a local Express server (`server/`)
- One OpenAI-compatible chat-completions client for every backend — local servers are auto-discovered by probing their default ports (Ollama 11434, LM Studio 1234, KoboldCpp 5001, llama.cpp 8080)
- Streaming text dialogue over SSE
- OpenAI Realtime API over WebRTC for low-latency voice (cloud-only, enabled when `OPENAI_API_KEY` is set)
- Character packages in `characters/<id>/`; app data (settings, sessions) in `data/` as plain JSON

Character packages separate the literary performance from its machine-readable contract:

```text
characters/<id>/
├── manifest.json      Public identity, interface settings, minContextTokens
├── prompt.md          Voice, conduct, disclosure schedule, and endings
├── psyche.json        Structured character sheet: body, formation, temperament, drives, fears, lines, levers, stances
├── dossier.json       Optional: evidence + spoken lines scanned from the source text (feeds "In your own words")
├── anchor.json        Chronology, knowledge limits, and invariants (canon)
├── world.json         Lorebook: world/era entries, keyword-triggered within a token budget
├── variables.json     Reality variables: the tweakable parameters of the character's world
├── story.md           Optional long-form memories; H2 sections can carry lore markers
├── scenarios/         Saved reality presets (plain JSON, hand-editable)
└── evaluation.json    Operator-only test criteria and probes
```

## The reality sandbox

Every character exposes **reality variables** — the tweakable parameters of their world, grouped as World / Life events / People / Memory & knowledge / The scene. A variable at its default is *canon* and adds nothing to the prompt; moving it compiles a "Reality divergence" into the character's instructions, framed as their lived truth (Victor with Justine acquitted has always lived in the world where she was acquitted — he will never say "in the book").

- **Locked variables** (history, identity) freeze once a conversation starts; "Restart with this reality" begins again.
- **Live variables** (weather, who's present, candor) can change mid-conversation — the change appears as an italic stage note in the transcript and the character reacts to it in fiction.
- Named sets of tweaks save as **scenarios** (`characters/<id>/scenarios/*.json`).
- Keyword-triggered world lore: mention Geneva and Victor's Geneva memories enter his context; on small context windows the compiler drops the least relevant material first (set `DEBUG_PROMPT=1` to watch it work).

## Encounter modes: Testimony and Living scene

Every encounter runs in one of two modes, switchable from the top of the Reality panel (even mid-conversation):

- **Testimony** (default for the hand-crafted four) — the literary interview. The character tells their story with staged disclosure; you listen, press, and question. Dialogue only.
- **Living scene** — you are physically present in their world. Write what you say, and what you *do* in `*asterisks*`. The character has a body and a present moment: they react to touch and violence with real consequences, meet things outside the book as a mind of their time would (curiosity, suspicion, fear — never "that's outside my story"), can change their mind, and can do things the novel never had them do. Their story is their past, not their cage. Replies carry brief action beats in *italics*.

In Living scene the server keeps a **scene ledger** — a compact running state (where you are, injuries, what has happened, what the character has newly learned, how they now feel about you) updated after each exchange by a small extra model call and fed back into the prompt, so consequences persist and the character genuinely evolves across the conversation. It's visible under "The scene so far" in the panel.

**Remembers past encounters** (per-character toggle, off by default): when on, leaving a conversation distills it into one to three episodic memories the character keeps between visits, injected next time and listed (and deletable) in the panel. Stored as plain JSON in `data/memories/<character>.json`.

## How a personality is built

Each character is assembled from layers, compiled into one system prompt per turn (`server/lib/compile.js`):

| Layer | File | What it carries |
|---|---|---|
| Persona | `prompt.md` | Voice, register, conduct, staged disclosure of the story, endings, opening |
| **Psyche** | `psyche.json` | The structured character sheet — body & age, formation (origin, class & culture, education, era manners), temperament (under threat, kindness, touch, humor, when wrong, when accused), drives, fears, values, moral lines, *levers* (what actually changes them), and stances toward strangers and specific people |
| Canon | `anchor.json` | Chronology, invariants, knowledge gaps, inviolable ambiguities |
| World | `world.json` | Era and place as private memory (keyword-triggered lore) |
| Reality | `variables.json` + scenario | Divergences from canon, the present scene |
| Story | `story.md` | Long-form memory reservoir |
| Living scene | (compiler) | Embodiment, openness to the unfamiliar, action beats — and an explicit instruction to act from the psyche when the story didn't prepare them |
| Encounter | ledger + memories | What has happened in this scene; what they remember of you |
| Inner life | `data/inner/` + per turn | Mood, feeling toward you, and what they want next (see below) |
| Growth | `data/drift/` | What experience has changed in them — trait drift and amended lines, with reasons |

The psyche is what makes age, culture, class, and history bite in a living scene: a Genevan gentleman of 1795 freezes and talks when struck; the Creature absorbs and decides; Dowell apologizes to the blow. The wizard drafts a psyche as one of its steps; the four built-in characters have hand-written ones.

## Grounding a character in the text

The wizard drafts from the model's *memory* of a book — which is where hallucination creeps in. **Ground in the text** replaces memory with evidence:

1. From a character's Prelude, click *Ground … in the text* (or attach source files when creating a character in the wizard).
2. Give it the book as plain text (`.txt`/`.md` — a Project Gutenberg download is ideal; several files are fine) and every alias the text uses for the character (*the creature, the monster, the wretch, the dæmon…*).
3. The scanner splits the text into passages, keeps every one that mentions the character (with a little context), and runs them through the model in batches, extracting typed **evidence notes** — appearance, speech, behavior, values, fears, desires, relationships, background, events — each pinned to a short verbatim quote, plus the character's **own spoken lines**.
4. Spoken lines pass three gates: they must be **verbatim** in the text, sit **inside dialogue** (a first-person narrator's prose is not speech), and be **attributed** to the character by the model from tight local context. If the book is narrated in the first person by someone else, name the narrator — otherwise the narrator's "I" gets mistaken for the character.
5. A final pass composes a **psyche** — either *rebuilt* strictly from the evidence (inferences marked "(inferred)"; best for characters drafted from memory) or *refining* the existing psyche (best for hand-written ones you like). You review and edit it before it replaces the current one; the previous psyche is kept as `psyche.prev.json`.

Quality scales with the model: a 30B local model extracts solid evidence and real quotations but writes a plainer psyche than a hand-crafted one; a larger or cloud model synthesizes noticeably better.

Everything is saved as `characters/<id>/dossier.json`. The character's own lines are compiled into their prompt as **"In your own words"** — real quotations as voice samples, which does more for voice fidelity than any description. A full novel takes several minutes on a local model (one call per batch of ~5k tokens).

## Temperament dials

Every psyche carries `traits` — numeric baselines (0–100) for **fear, aggression, desire, naïveté, acuity, warmth, impulsivity, pride, humor, remorse** — set by hand for the built-in four and drafted by the wizard or the text scan for new characters. The Reality panel exposes them as a *Temperament dials* group of **live sliders** whose default is the character's own baseline. Canon-is-silence applies: at baseline they add nothing; moved more than ±10, they compile a fragment describing the trait as heightened or dampened *relative to who the character normally is* — turn Victor's aggression up mid-scene and he becomes dangerous by *his* standards, not a generic brute. The baseline profile also appears in "Who you are" so the character knows their usual pitch.

## Inner life: intention, mood, and how they feel about you

With **Inner life** on (the default; toggle in the panel's *Encounter* section), each character carries a numeric state — a **mood** on six axes (anger, fear, sorrow, joy, shame, desire) and a **relationship** toward whoever they're dealing with (trust, affection, fear of them, resentment) — plus a current **intention**. Before anyone speaks, the same small call that plays director *appraises* every present character: given their nature, their current state, and what was just said or done, how did it land (signed deltas), and what do they now **want** for the next beat (a goal — "make him say why he came", "get to the door" — not a line). The state is compiled into the prompt in words, never numbers ("fear high and rising; toward the Doctor: little trust and ebbing; what you are after: …"), so a character has initiative between your inputs and emotion that compounds: grab Eliza's wrist and her fear climbs and her trust drops; apologize and it partly recovers, but she now wants to *test* you rather than confide.

- Each character's **resting mood** is derived from their temperament traits (a fearful character rests high-fear/low-joy) — baseline is not "happy"; joy is its own axis and can rise above rest.
- Mood settles toward rest a little every turn and decays with real time between visits (half-life ~12 hours); relationships decay far more slowly (~60 days). Both **persist between sessions** for characters who *Remember past encounters* (`data/inner/<character>.json`); otherwise they live in the session.
- The **director composes with it**: the story direction feeds the appraisal, so direction steers *intentions*, and the intention drives the line.
- The panel shows "Inside them right now" — bars per axis with this round's change, the current intention — with **adjust** (drag any axis, a director's act) and **reset**.

## Growth: psyche drift

With **Grows from what happens** on (per character, on by default), leaving a conversation also distills *how it changed them* — not what they remember but who they are becoming: small **trait deltas** (±6 per session at most, ±20 total from the authored baseline, decaying with a 90-day half-life) and **amendments** — new fears, values, drives, beliefs, and moral lines *amended or crossed* ("a line you once held, never to strike a patient, you crossed when he laughed at your grief; it no longer binds you as it did"). Every entry carries its **reason** citing what happened — that's the provenance — and everything is layered *over* the authored `psyche.json` in `data/drift/<character>.json`, never written into it. The panel lists each change under "How … has changed" with a × to revert it (or *Revert all growth*); the temperament dials show "usual 55 · grown −5 from 60". Amendments compile into "Who you are" as *What experience has changed in you*, and the newer line wins where it contradicts an older one.

## Retrieval by meaning

Keyword lore fires when a word matches; **retrieval by meaning** fills the rest of the budget with what is actually *relevant*. Each character's retrievable material — non-constant world entries, keyed/optional story sections, every **dossier evidence note** from the text scan (which otherwise never reached the prompt), and memories older than the dozen most recent — is embedded once and cached by content hash in `data/index/<character>.json` (a 65-item character takes ~14 s the first time, then milliseconds; edits re-embed only what changed). Each turn, the visitor's latest beat plus the character's current intention is embedded and the top few hits (within a similarity spread of the best, inside a token budget) enter the prompt as **"What comes to mind"** — deduplicated against what the keyword pass already included. The panel shows "What came to mind last round".

Embeddings come from Ollama's `/api/embed` — `nomic-embed-text` is used if pulled (`ollama pull nomic-embed-text`; `mxbai-embed-large`, `bge-m3`, `snowflake-arctic-embed`, `all-minilm` also recognized) — or OpenAI `text-embedding-3-small` when only a cloud key exists. With neither, retrieval quietly does nothing. `data/settings.json` accepts `retrieval: { enabled, k, budgetTokens }` and `embeddings: { model, allowCloud }`; `/api/status` reports the active embedder.

## Model routing: voice and utility

The provider popover (top right) now has two sections. **Voice** is the model that speaks the characters' lines. **Utility**, when switched on, is a second provider for everything structural — director and inner-life appraisal, line review, the scene ledger, memory and growth distillation. It can be:

- a **small fast local model** beside the big voice model (e.g. Gemma4 26B for voice, Qwen3 4B for utility) — Ollama keeps both resident and routes by name, so switching costs nothing;
- **the cloud** for voice with everything else local, or the reverse;
- **a server on another machine** — choose *Remote / custom URL* and point it at any OpenAI-compatible endpoint (an Ollama on your LAN is `http://host:11434/v1`; the model list is fetched from it). That's the shape of a "dungeon master" served elsewhere while the characters speak locally.

Ollama is driven through its native `/api/chat` so each call sizes its own context window (`num_ctx`): the utility model loads with a small KV cache instead of inheriting the voice model's 32K and evicting it. The popover's *In memory now* line reads Ollama's `/api/ps` and says whether both models are resident or will swap. Models stay loaded 30 minutes after last use (`local.keepAlive`). If the utility provider can't be reached, the voice model quietly does everything and the popover says so. Measured on the RTX 4090 with a directed living-scene round: all-Gemma4 ≈ 9 s to first token / 15–19 s total; Gemma4 + Qwen3:4b utility ≈ 5.6 s / 13 s. The wizard and text scan always use the voice model (authoring quality matters more than speed there).

## Evaluation harness

*Evaluate …* on a character's Prelude (or `npm run eval -- <id>`) runs the character through short scripted **probes** — touch, violence, the unfamiliar (a glowing glass rectangle), accusation, their history, kindness, taking direction, holding a boundary — through the real chat path (inner life, retrieval, director, review, routing), then a **judge** scores every rubric item 1–5 with a one-sentence reason grounded in the reply. Runs are saved to `data/eval/<id>/<stamp>.json` and each is diffed against the previous one, so you can move a dial or edit a psyche line and see what actually changed. The screen shows the transcript and per-item scores for each probe, and a history of runs.

- The probes come from `server/eval/default-probes.json`; `characters/<id>/probes.json` adds or replaces probes by id for the things only that character can get wrong.
- Probes run with the reality currently set in the panel. When a **temperament dial** is moved, the harness adds a *dial check* rubric item — "is the shift unmistakable in what they say and do?" — because a reply that ignores the dial can still score perfectly against the psyche's baseline. This is how the harness caught, on its first outing, that Victor at aggression 90 still froze and talked (dial check 1/5): the fragment sat in the early divergence block and the psyche won. Dial fragments now compile as a late *Your temperament today* layer that explicitly overrides the usual pattern, and dials also move the resting mood — dial check 4/5, mood anger 21 → 88.
- **Twenty-two default probes** now: touch, violence, the unfamiliar, accusation-as-bluff, their history, kindness, being lied to, temptation, news of a death, a joke at their expense, asked for help, silence (a beat), the same question three times, contradicted about their own past, asked to cross a line, interrupted, continuity (sit → struck → window), kindness after violence, boundary, direction, the impossible object, the muse. Turns can be a spoken line, `{"stage": "…"}`, or `{"beat": true}`.
- **Probes only this character can fail** — from the Evaluate screen, *Draft probes* reads the psyche, canon anchor, and text evidence and proposes the specific accusation that would land (Justine, for Victor), the specific temptation, the taboo name, a knowledge gap, a lever; review, drop, save to `characters/<id>/probes.json`.
- **Mechanical metrics** beside the judge: words per reply, action beats, narration share, cross-reply repetition, third-person slips, and a "generalizing" flag (the *speech about truth* tell).
- **What the accusation probe taught us.** Every character failed the same two items — "draws on their actual history" and "answers rather than monologuing" — while nailing temperament and voice. Causes: the accusation was a bluff and nobody *tested the accuser*; the model's attractor under pressure is a speech about the nature of truth; and the compiler's own reticence rules discouraged naming the thing hidden. Fixes: the inner life now carries a **belief about the other** ("what you suspect they know, or mean" — the appraiser writes it, the prompt shows it), the psyche gained `temperament.accusedMove` (the *move* under accusation, not just the posture — hand-written for the four built-ins, drafted for new characters), the living-scene layer gained *answer the charge* and *length follows the beat* rules, and review flags *evasion by speech*. Measured on Victor: the bluff went from "how dare you" to "Tell me — what is it you think you know?", the failing items 2/2 → 3/3, reply length 139 → 94 words; the specific Justine accusation 3.75 → 4.5.
- **What the Elias scene taught us (the shape fix).** A full scene with a freshly minted native looked right line by line and wrong as a whole: every reply ~200 words in the same *action / speech / action / speech* mould, three closing on a rhetorical question, and — under the hood — the reviewer flagging *evasion by speech* on ten replies out of ten, twice against a question from two beats earlier, with retakes that were still monologues. Standing rules about length are ignored by local models; the per-turn director note is obeyed almost every time. So: the director now chooses a **shape** for each reply from the beat — *silence*, *word*, *line*, *short*, *full* — and it rides in the note (shown as `(line)` on the stage note); the reviewer judges evasion **only against the visitor's latest beat and only when it actually presses** (a question, a charge, a demand — detected mechanically), knows the difference between a short answer followed by reflection and a monologue, and if an evasion retake comes back *longer* than the first take, the shorter one is kept; natives (and anyone with a setting) get an **era check** for anachronistic vocabulary (words the visitor said in the room are allowed back); the appraiser is told joy is gladness only (calm and numbness are not joy — Elias ended that scene at joy 84) and that believing someone's facts is not trusting them, with a hard cap on trust when the character believes the other means to use them (Elias ended at trust 95 toward a man he called "a designer of fates who views me as a disposable tool"); the living-scene layer forbids closing on a rhetorical question; and two probes were added from the scene — *the impossible object* and *the muse (a mission offered)*. Metrics gained *ends on a question* and *one shape throughout*. Measured on Elias: replies 200+ → 69–126 words, shapes now vary within a probe (line / line / short), the reviewer fired once in six replies instead of every time, and the impossible object went from a paragraph about the fabric of reality to "*Explain the light. How are you powering a miniature cinematograph inside a shard of coal?*"
- The judge is the **utility** model when routing is on (a different model from the voice is a fairer judge — Gemma4 judging Gemma4 runs generous); otherwise the voice model.
- CLI: `npm run eval -- victor`, `npm run eval -- eliza-romance-of-lust --set trait_fear=80 --label "fear 80"`, `--probe touch,violence`. Needs the server running.

## The data flywheel

Everything the app plays becomes training-grade data, automatically. Every model call (speaker, director, reviewer, judge, ledger, …) is teed to `data/flywheel/calls-<date>.jsonl` with its purpose tag and full input/output; every round writes `rounds-<date>.jsonl` with the compiled prompt, the director's decision (order, notes, shapes, stage, interruptions), **every take including retracted ones with the reviewer's verdict**, inner-state before/after, and the final cut's before/after. `npm run flywheel:compile` turns the logs into versioned datasets under `data/flywheel/datasets/<stamp>/`: `sft.jsonl` (compiled prompt — with the director's note stripped, so a student model must choose the shape itself — plus the accepted line), `pairs.jsonl` (rejected take vs accepted take with the reason: natural DPO preference pairs), and `director.jsonl` (context → director JSON). Rounds carry `sessionId`/`roundId` so everything joins. Disable with `{"flywheel": {"enabled": false}}` in `data/settings.json`; the demo build never logs. This feeds the distillation plan: a tuned model that internalizes what the director currently enforces. `npm run flywheel:generate -- --characters victor,prince-hamlet --scenes 20 --rounds 5 --provoke` plays synthetic scenes through the real pipeline: an env-configured visitor model (`GEN_VISITOR=anthropic|openai|ollama`, `GEN_MODEL`, keys via env) plays visitor and scenario-writer — never a character line — across five personas and dial presets, with `--provoke` baiting evasions, anachronisms, and boundary breaks so retakes (preference pairs) accumulate; a filter judge scores every scene into `scores-<date>.jsonl`, joined into the datasets as `judgeMean` (filter with `FLYWHEEL_MIN_SCORE`). `compileInstructions(..., {lite: true})` builds the smaller student prompt (no voice samples, no story reservoir, lore capped) used for training.

## The director

In the panel's *Encounter* section, the **Director** takes a **story direction** ("steer toward the confession; keep the tone cold") and, per present character, a **must-not-know / must-not-reveal** boundary. Each round the director decides who reacts and writes every reacting character a short **private note** — a playable beat serving the direction and honoring the boundaries — compiled into that character's prompt as something they act on without knowing they were directed. Notes appear in the transcript as muted *Director → Victor* lines only you see (a *Notes shown / hidden* button in the encounter header hides them when they pull you out of the scene; remembered), tagged with the **shape** the director chose for the reply (*silence / word / line / short / full*) — length is decided per beat here, because standing rules about length are what local models ignore. With **review** on, each spoken line is checked against the boundaries and the direction; a real violation (a character using knowledge they mustn't have), evasion by speech against a beat that pressed them, a flat contradiction of the direction, or a clear anachronism is **retracted and retaken** with a correction (the retake note sits above the line it produced). Both direction and boundaries are live — change them mid-scene. Costs: one small call for the notes per round, one per line for review, and a retake when needed.

## Setting the scene: the brief

A room is not a situation. Before the first line of a living scene, the **Scene brief** (panel, *Encounter* section) gives every character one: **premise** (what has led to this moment), **the moment** the curtain rises on, **stakes**, and per character *where they are, what they're doing, what they know going in, what they want, how they feel, a secret, and how they stand toward each other person present*. Type the premise and **Draft the scene** — the utility model writes the call sheets and picks an opening — or fill it by hand. **Opening** is one of: *you speak first*, *a character opens* (with a private note on their first beat), or *opens on a stage note* (the scene begins on an italic beat, and the characters react to it).

The brief compiles into every prompt as **"The scene, as it opens"**, and — the point — it *seeds the machinery*: the ledger starts with the premise as facts, the inner life starts with each character's stated feeling and want (absolute values on the opening round, judged from the brief rather than deltas), and each stance toward each person starts where the brief puts it. A brief secret is enforced as a director boundary. Round one begins inside the situation instead of at zero. Fixed once the encounter begins; **Save scenario** now stores the whole stage (reality, mode, cast, who you play, who you are, director, brief) so a scene can be set once and re-entered.

## Relationships between characters, and letting them talk

Inner life tracks a stance toward **every person present** — the visitor and each other cast member — separately: Victor's trust of Walton and dread of the Creature move independently, and the appraiser reports changes per person. Memories formed at the end of a session can be about the others present, by name, not only "the visitor".

Two buttons under the composer in a living scene: **A beat passes** — you say nothing; the director decides who, if anyone, acts on what they want (speaks to someone, does something, or stays silent — silence is a legitimate outcome and is shown as such), and **Let them talk** — up to three beats in a row, stopping when nobody moves. Characters also have the *right to not answer*: a reply may be an action beat and nothing said, a refusal, a change of subject, or leaving the room (and someone the ledger records as gone does not react). Between the brief and beats, a two-character scene can run itself: from "hidden behind a sailcloth, wants to hear the truth" through "force him to acknowledge it" to tearing the cloth down, without a word typed.

## Patience, and the final cut

**Patience** is a fast stock in the inner life (0–100), alongside mood and relationships, and it is what makes the interruption machinery principled. Its baseline and break point come from temperament — the unhurried and warm have more; the impulsive and proud have less and break sooner — and it settles toward baseline twice as fast as mood and restores fully within an hour or two away. The appraiser spends it (the same question again, being talked over or cut off, ignored, contradicted, kept waiting, lectured — more on a second repetition) and restores it (being heard, answered plainly, yielded to, a silence, a kindness); the impulsive and proud lose it faster, and affection for the person who spent it softens the loss. Below the break point the character is told *your patience is gone — you will not go over this again at length, and you will not wait your turn*, with what breaking looks like for them (fearful natures withdraw; aggressive or proud ones snap; the rest refuse, shorter each time, or leave); the director gives them *word / line / silence* shapes only and, in a multi-character scene, picks the one whose patience is gone as the interrupter. It is a gilt bar (crimson when spent) in *Inside them right now*, editable like the mood axes. Measured: Victor asked "what do you want?" four times — patience 44 → 37 → 19 → 7 → 0, shapes line → line → word → word, the last note *"Your patience is broken; you are about to snap or retreat into a terrifying, cold silence."*

**The final cut** is the director as *editor*, never author. After a round is spoken (and you have watched it stream), one utility call may trim and interleave the characters' lines — **only with their own words**: cut a sentence that restates or pads (keeping at least the first); split one line once, at a sentence boundary, and set another turn's reply between the halves when that reply answers the first half specifically; insert at most one stage line. Every segment is validated as a verbatim stretch of the original, splits must fall on sentence boundaries, a line placed between two halves may not echo a word spoken only in the second half (no foreknowledge), and a cut-off line stays cut off; anything that fails validation is discarded and the raw round stands. The edited round replaces the streamed one in the transcript under a *Final cut — why* note, and it is what the characters remember. On by default when more than one character is in the scene, off one-on-one; toggle under *Director*. The two things it cannot do are the two things that would ruin it: rewrite a sentence, or add speech.

## The stage, and cutting in

**The stage** is a third-person narrator who sees the room and never the minds. In a living scene the director also writes, when the moment needs it, a *stage line*: one or two sentences, present tense, plain and concrete — the light, the weather, a sound from outside, an object, where a body ended up, what a silence feels like. Never speech, never what anyone thinks or feels, never an event that advances the plot. It appears in the transcript as a ruled italic line and is **heard by everyone present** — the characters react to it. Three settings in the panel's *Encounter* section: *Off*, *Sparse* (the default — only when a beat passes in silence, something physical went undescribed, or it has been three beats since the last), *Every round*. "A beat passes" with no speaker becomes a narrated beat.

**Cutting in.** Characters no longer only take turns. Two mechanics:

- **Between characters**, when the scene is heated, the director may mark one interruption per round — *B cuts A off, early / mid / late*. A's stream is actually cut live: once A has finished the chosen number of sentences and is a few words into the next, the generation is aborted and the line ends on a dash ("…it is that *thing*… that wretched, animated—"); B comes in over them with a one-line shape and a note quoting the fragment ("you cut Victor off as he was saying…"); then A gets a resume beat — push through louder, or drop it and answer what was thrown at them. An argument reads A— / B / A / B instead of paragraph, paragraph. If A's line ends before the cut point, no interruption happened and the round degrades gracefully (B just answers; no resume).
- **You**, in a living scene: while a character is streaming, a **Cut in** button appears beside the beat buttons, and the send arrow becomes "cut in with this line". Either stops them mid-sentence — what they said stays, ending on a dash, marked as cut off by you — and your next line lands over them. The director sees *[cut off by Walton]* and makes the cut character react first: pushing through to finish the thought or yielding to what you threw at them ("Yield to the pressure; the bluntness of the demand has stripped away your ability to wander into metaphor" → a one-sentence answer).

Interrupted lines carry `interrupted` / `cutBy` through the transcript, the session, the director's window, and the characters' own view (their last line ends on a dash). The opening line is now explicitly asked for in the first person.

## Multiple characters and playing as one

In Living scene mode the Reality panel offers a **Cast**: add up to three more characters from the library — any book, any combination (Victor and the Creature in one cabin; Dowell across the fire from Cass). Each character keeps its own compiled prompt and receives a **"Who else is here"** section describing the others (built from their psyches). After each of your actions, a quick **director** call decides who would naturally react and in what order (whoever was addressed reacts first; others if they plausibly would; usually one or two), and each reacting character speaks in turn — one model call each, so voices stay distinct. The scene ledger tracks every body in the room. When you leave, every present character with memory enabled forms their own memories of the visit.

**You play as** lets you take a cast member's part. Your lines are then attributed to that character, and the *others* perceive you as them — with that face, that history, and whatever they already feel about them (Victor sees the being he made and abandoned, not a visitor). The played character's own AI stays silent: you are fully in control. The panel shows their psyche as guidance — nature, drives, fears, lines, tells — which you can follow or defy. The mask is theirs; the choices are yours.

## Worlds, natives, blends, and engines

**Worlds** are first-class packages (`worlds/<id>/world.json`) that characters can be native to. From the library's *Worlds* strip, build one from any mix of sources — a novel, a stack of pulp short stories, a **Wikipedia article** (fetched by title or URL), pasted synopsis or notes — several texts **blend into one world**, with the seams recorded. The builder reads the texts in batches (long ones sampled evenly), extracts *world* notes (setting, era, technology/rules, society, manners, factions, public figures, events, conflicts, everyday life, tone, vocabulary), and writes a **world bible** plus a keyword **lorebook**. Review and edit both, then save. A character with `worldId` in its manifest inherits the bible (as constant lore) and the lorebook, and layers its own personal `world.json` on top — so a cast of natives is coherent by construction.

**Natives** — the wizard now forks: *From a book* (canon, as before) or *A native of a world*: pick a world, describe a role or premise ("a young pulp writer in Chicago, winter 1934, who has just had a story rejected…"), optionally a working name and notes, and the wizard **mints an original character** — named by the world's own naming, with a station, family, a personal history that brushes the world's known events at the periphery, stances toward its public figures, a voice in its register, knowledge gaps set by its timeline — then persona, psyche, anchor, personal lore, reality variables (which for an original can reach station, faction, fate), scenarios. Elias Thorne, the first native of *The World of Weird Tales*, took 78 seconds on Gemma4.

**Blends** — attach several texts about *different* people and give each its own names; the scan extracts each person's evidence separately and the synthesis composes **one** person from them (the strongest traits of each, one coherent life). Works in both modes: three pulp heroes into one, or a canon character with another's shading.

**Engines** — reusable mechanics of concealment and disclosure, extracted from Cass and generalized (`server/engines/*.json`): *The Debrief* (a memory that was supposed to be gone survived, and slips out), *The Witness*, *The Sideways Confession*, *The Double*, *The Messenger*. Choose one at the start of either wizard mode and a final step instantiates it for that character: what they carry (concretely), the involuntary slip and when, the one beat of resistance, four or five **levels** each with an unlock, what it reveals, and what is still withheld, what never resolves, how the encounter opens. Saved as `engine.json`; compiled as **"What you carry"**; and its boundary is handed to the director/reviewer as a standing secret (reveal only what has been earned). Elias's engine, *the unprinted proof*, produced its slip unprompted in his first reply and made him cover the page when a reader reached for it.

## Creating characters — the wizard

The "New character" card in the library opens an AI-assisted wizard: name a book and a character, and the active model drafts the full package step by step — research outline, identity card, persona with staged disclosure, psyche, canonical anchor, world lore, reality variables (the divergence points most interesting for *that* character), and suggested scenarios. Every artifact is shown for review and editing before anything is saved; drafts persist to `data/drafts/` as they generate, so a crash loses at most one step. The outline appears first — check it against the book, since the model can misremember plots (especially smaller local models; a 24B+ or cloud model drafts noticeably richer packages).

Committed characters land in `characters/<id>/` and appear in the library immediately. Everything is plain files — hand-editing after the fact is encouraged.

## Sessions

Conversations autosave to `data/sessions/` after each completed exchange, including the reality snapshot they were played under. The library shows recent sessions under "Continue an encounter"; resuming restores the transcript and its reality exactly, even if the character's defaults have changed since.

## Development

```bash
npm run dev
```

runs the Express API (with auto-restart) and the Vite dev server together; the UI is at http://localhost:5173 with `/api` proxied to the server on port 3000.

Other scripts: `npm run build` (typecheck + production build), `npm run serve` (serve an existing build without rebuilding), `npm run typecheck`.

## Environment variables (all optional)

Copy `.env.example` to `.env` if you want any of these:

- `OPENAI_API_KEY` — enables OpenAI as a cloud provider (text fallback + voice)
- `OPENAI_TEXT_MODEL` — defaults to `gpt-5.6-terra`
- `OPENAI_REALTIME_MODEL` — defaults to `gpt-realtime-2.1`
- `PORT` — server port, defaults to 3000
- `SAFETY_ID_SALT` — salt for the hashed identifier sent with OpenAI cloud requests

Provider and model selection live in `data/settings.json`, editable from the status badge in the UI. API keys are never sent to the browser; voice sessions receive short-lived client credentials from the server.

## History

Earlier versions deployed to Vercel with serverless functions and required an OpenAI key. The Vercel deployment path was removed when the app became local-first; the git history preserves it.
