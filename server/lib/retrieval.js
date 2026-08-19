import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValidCharacterId } from "./characters.js";
import { parseStorySections } from "./compile.js";
import { discoverLocal } from "./providers.js";
import { estimateTokens } from "./tokens.js";

// ---------------------------------------------------------------------------
// Retrieval by meaning.
//
// Each character's retrievable material — world lore, story sections, dossier
// evidence, memories, growth — is embedded once (cached by content hash in
// data/index/<id>.json) and searched per turn with the visitor's latest beat
// plus the character's intention. The top hits enter the prompt as
// "# What comes to mind". Keyword lore still fires as before; this fills the
// rest of the budget with what is *relevant* rather than what merely matched.
//
// Embeddings come from Ollama's /api/embed (nomic-embed-text by default) or
// OpenAI's embeddings endpoint when only a cloud key exists. With neither
// available, retrieval quietly does nothing.
// ---------------------------------------------------------------------------

const INDEX_DIR = path.join(process.cwd(), "data", "index");
const OLLAMA_EMBED_MODELS = ["nomic-embed-text", "mxbai-embed-large", "bge-m3", "snowflake-arctic-embed", "all-minilm"];
const OPENAI_EMBED_MODEL = "text-embedding-3-small";
const EMBED_BATCH = 32;
const MAX_ITEM_CHARS = 1600;

let embedderCache = { at: 0, embedder: null };

function sha(text) {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

// Pick an embedder: Ollama with an embedding model pulled, else OpenAI, else null.
export async function resolveEmbedder(settings = {}) {
  const now = Date.now();
  if (now - embedderCache.at < 30_000) return embedderCache.embedder;
  let embedder = null;
  const preferred = settings.embeddings?.model || "";
  const local = (await discoverLocal()).find((entry) => entry.kind === "ollama");
  if (local) {
    const names = local.models || [];
    const wanted = [preferred, ...OLLAMA_EMBED_MODELS].filter(Boolean);
    const found = wanted.map((w) => names.find((n) => n === w || n.startsWith(`${w}:`))).find(Boolean);
    if (found) {
      const root = local.baseUrl.replace(/\/v1$/, "");
      const isNomic = /nomic/.test(found);
      embedder = {
        id: `ollama:${found}`,
        async embed(texts, kind) {
          const prefix = isNomic ? (kind === "query" ? "search_query: " : "search_document: ") : "";
          const response = await fetch(`${root}/api/embed`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: found, input: texts.map((t) => prefix + t) }),
          });
          if (!response.ok) throw new Error(`embed failed: ${response.status}`);
          const data = await response.json();
          return data.embeddings || [];
        },
      };
    }
  }
  if (!embedder && process.env.OPENAI_API_KEY && settings.embeddings?.allowCloud !== false) {
    embedder = {
      id: `openai:${OPENAI_EMBED_MODEL}`,
      async embed(texts) {
        const response = await fetch("https://api.openai.com/v1/embeddings", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
          body: JSON.stringify({ model: OPENAI_EMBED_MODEL, input: texts }),
        });
        if (!response.ok) throw new Error(`embed failed: ${response.status}`);
        const data = await response.json();
        return (data.data || []).sort((a, b) => a.index - b.index).map((d) => d.embedding);
      },
    };
  }
  embedderCache = { at: now, embedder };
  return embedder;
}

// The retrievable units of a character, as { key, kind, id, text, prompt }.
// `text` is what gets embedded; `prompt` is what enters the system prompt.
export function retrievableItems(figure, { memories = [] } = {}) {
  const items = [];
  const clip = (t) => String(t || "").slice(0, MAX_ITEM_CHARS);

  for (const entry of figure.world?.entries || []) {
    if (entry.constant) continue; // always compiled anyway
    items.push({ key: `world-triggered:${entry.id}`, kind: "world", id: entry.id, text: clip(`${entry.title}\n${entry.content}`), prompt: `## ${entry.title}\n\n${entry.content}` });
  }
  const sections = parseStorySections(figure.story);
  for (const section of sections) {
    if (!section.keys.length && !section.optional) continue; // constant story is always compiled
    const kind = section.keys.length ? "story-triggered" : "story";
    items.push({ key: `${kind}:${section.title || "story"}`, kind: "story", id: section.title || "story", text: clip(section.content), prompt: section.content });
  }
  (figure.evidence || []).forEach((note, index) => {
    if (!note?.note) return;
    const text = `${note.type ? `[${note.type}] ` : ""}${note.note}${note.quote ? ` — "${note.quote}"` : ""}`;
    items.push({ key: `evidence:${index}`, kind: "evidence", id: String(index), text: clip(text), prompt: `- ${note.note}${note.quote ? ` (as the text has it: "${note.quote}")` : ""}` });
  });
  // Memories beyond the dozen most recent (those compile every turn already).
  const older = Array.isArray(memories) ? memories.slice(0, Math.max(0, memories.length - 12)) : [];
  for (const memory of older) {
    items.push({ key: `memory:${memory.id}`, kind: "memory", id: memory.id, text: clip(`${memory.summary} ${memory.feeling || ""}`), prompt: `- ${memory.when ? `(${memory.when}) ` : ""}${memory.summary}${memory.feeling ? ` — you were left feeling: ${memory.feeling}` : ""}` });
  }
  return items;
}

function indexPath(characterId) {
  assertValidCharacterId(characterId);
  return path.join(INDEX_DIR, `${characterId}.json`);
}

async function readIndex(characterId) {
  try {
    return JSON.parse(await readFile(indexPath(characterId), "utf8"));
  } catch {
    return { embedder: null, vectors: {} };
  }
}

// Ensure every item has a vector under the current embedder; embed only what
// changed. Returns { items: [{...item, vector}], embedded: n }.
export async function ensureIndex(figure, items, embedder) {
  const stored = await readIndex(figure.id);
  const vectors = stored.embedder === embedder.id ? stored.vectors || {} : {};
  const missing = items.filter((item) => !vectors[item.key] || vectors[item.key].hash !== sha(item.text));
  let embedded = 0;
  for (let i = 0; i < missing.length; i += EMBED_BATCH) {
    const batch = missing.slice(i, i + EMBED_BATCH);
    const embeddings = await embedder.embed(batch.map((item) => item.text), "document");
    batch.forEach((item, j) => {
      if (Array.isArray(embeddings[j])) {
        vectors[item.key] = { hash: sha(item.text), vector: embeddings[j] };
        embedded += 1;
      }
    });
  }
  // Drop vectors for items that no longer exist.
  const live = new Set(items.map((item) => item.key));
  for (const key of Object.keys(vectors)) if (!live.has(key)) delete vectors[key];
  if (embedded || stored.embedder !== embedder.id || Object.keys(stored.vectors || {}).length !== Object.keys(vectors).length) {
    await mkdir(INDEX_DIR, { recursive: true });
    await writeFile(indexPath(figure.id), JSON.stringify({ formatVersion: 1, embedder: embedder.id, updatedAt: new Date().toISOString(), vectors }), "utf8");
  }
  return { items: items.map((item) => ({ ...item, vector: vectors[item.key]?.vector || null })).filter((item) => item.vector), embedded };
}

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length && i < b.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// Rank the character's items against a query vector; keep the top hits above
// a floor, within a token budget.
export function rankItems(items, queryVector, { k = 6, minScore = 0.5, spread = 0.1, budgetTokens = 1200 } = {}) {
  const scored = items
    .map((item) => ({ ...item, score: cosine(queryVector, item.vector) }))
    .filter((item) => item.score >= minScore)
    .sort((a, b) => b.score - a.score);
  // Embedding scores cluster tightly; a clear winner should not drag along
  // everything merely near it. Keep hits within `spread` of the best.
  const top = scored[0]?.score ?? 0;
  const close = scored.filter((item) => item.score >= top - spread);
  const out = [];
  let used = 0;
  for (const item of close) {
    if (out.length >= k) break;
    const cost = estimateTokens(item.prompt);
    if (used + cost > budgetTokens) continue;
    used += cost;
    out.push(item);
  }
  return out;
}

// One-call convenience for the chat route. Returns [] when retrieval is off
// or nothing is relevant. `queryVector` may be shared across characters.
export async function retrieveForFigure({ figure, memories, embedder, queryVector, k, budgetTokens }) {
  if (!embedder || !queryVector) return [];
  const items = retrievableItems(figure, { memories });
  if (!items.length) return [];
  const { items: indexed } = await ensureIndex(figure, items, embedder);
  return rankItems(indexed, queryVector, { k, budgetTokens });
}

export async function embedQuery(embedder, text) {
  if (!embedder || !text?.trim()) return null;
  const [vector] = await embedder.embed([text.trim().slice(0, 2000)], "query");
  return Array.isArray(vector) ? vector : null;
}
