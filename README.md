# Figures

**Figures** is a platform for sustained, multimodal conversations with fictional and historical figures. It turns a literary or theoretical prompt into a constrained performance that can be conducted by voice or text.

The current prototype includes four encounters: Victor Frankenstein, the Creature, Cass from *The Debrief*, and John Dowell from Ford Madox Ford's *The Good Soldier*. Each is implemented as an independent character package. Freud's design data is retained for later development but is intentionally hidden from the interface.

## Architecture

- React and Vite browser application
- Vercel serverless functions for protected prompt loading and model calls
- OpenAI Responses API for written dialogue
- OpenAI Realtime API over WebRTC for low-latency voice, transcription, and interruption
- Markdown prompts and JSON anchors stored in `characters/<id>/`

Character packages separate the literary performance from its machine-readable contract:

```text
characters/<id>/
├── manifest.json      Public identity and interface settings
├── prompt.md          Voice, conduct, disclosure schedule, and endings
├── anchor.json        Chronology, knowledge limits, and invariants
├── story.md           Optional long-form memories and canonical transcript fragments
└── evaluation.json    Operator-only test criteria and probes
```

Simple figures use the prompt and anchor alone. Narrative figures can add `story.md`; the server folds it into the same protected instruction package without changing the public API.

## Local development

Install dependencies and create a local environment file:

```bash
npm install
cp .env.example .env.local
```

Add an OpenAI API key to `.env.local`, then run through Vercel so the API routes are available:

```bash
npx vercel dev
```

For interface-only development, `npm run dev` starts Vite without the serverless API routes.

## Build

```bash
npm run build
```

## Environment variables

- `OPENAI_API_KEY` — required, server-side only
- `OPENAI_TEXT_MODEL` — optional; defaults to `gpt-5.6-terra`
- `OPENAI_REALTIME_MODEL` — optional; defaults to `gpt-realtime-2.1`
- `SAFETY_ID_SALT` — optional secret used when hashing privacy-preserving safety identifiers

The permanent OpenAI key and complete character instructions are never sent to the browser. Voice sessions receive short-lived client credentials from the server.
