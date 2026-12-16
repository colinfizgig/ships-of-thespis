import { parseWithRepair } from "./json-repair.js";
import { modelCall } from "./mint-call.js";
import { estimateTokens } from "./tokens.js";
import { PSYCHE_SCHEMA } from "../wizard/steps.js";

// ---------------------------------------------------------------------------
// Source-text scanning: find every passage that references a character,
// extract typed evidence (with short quotes) in batches, collect the
// character's own spoken lines, and synthesize a psyche from the evidence.
// ---------------------------------------------------------------------------

const TARGET_PASSAGE_CHARS = 900;
const BATCH_TOKENS = 5000;
const MAX_QUOTE_CHARS = 220;

export const EVIDENCE_TYPES = [
  "appearance",
  "speech",
  "behavior",
  "values",
  "fears",
  "desires",
  "relationships",
  "background",
  "events",
  // Twin-flavored types: a living person's own account carries these.
  "habits",
  "opinions",
  "work",
  "humor",
  "catchphrase",
  "bodyLanguage",
];

// Split text into paragraph-based passages of roughly TARGET_PASSAGE_CHARS.
export function segmentText(text) {
  const normalized = text.replace(/\r\n?/g, "\n");
  const paragraphs = normalized.split(/\n\s*\n+/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  const passages = [];
  let current = "";
  for (const paragraph of paragraphs) {
    if (current && current.length + paragraph.length + 1 > TARGET_PASSAGE_CHARS) {
      passages.push(current);
      current = paragraph;
    } else {
      current = current ? `${current}\n${paragraph}` : paragraph;
    }
    // Very long single paragraphs are split hard.
    while (current.length > TARGET_PASSAGE_CHARS * 2) {
      passages.push(current.slice(0, TARGET_PASSAGE_CHARS * 2));
      current = current.slice(TARGET_PASSAGE_CHARS * 2);
    }
  }
  if (current) passages.push(current);
  return passages;
}

/** The provenance tag a dossier note carries: entry id plus the entry's sourceId/date/register when set. */
export function provenanceTag(entry) {
  const prov = entry?.provenance;
  if (!prov || typeof prov !== "object") return null;
  const from = { entryId: entry.id };
  for (const key of ["sourceId", "date", "register"]) if (prov[key] !== undefined && prov[key] !== null && prov[key] !== "") from[key] = prov[key];
  return from;
}

/**
 * Passages for a journal source whose entries carry `provenance` (the
 * importers' entries). Each such entry is split on its own and EVERY passage
 * begins with the entry's header on its own line ("Q: <question>"), so each
 * note can be tied to its register and source; the passage carries `from`
 * (see provenanceTag). An entry without provenance in the same source is
 * split as one block of its own ("Q: …" header then transcript), as
 * journalAsSources writes it. Journals with no provenance-bearing entry never
 * come here: their sources are segmented by segmentText exactly as before.
 * Returns [{ text, from? }].
 */
export function entryPassages(entries) {
  const out = [];
  for (const entry of entries) {
    const transcript = typeof entry?.transcript === "string" ? entry.transcript : "";
    const question = typeof entry?.question === "string" ? entry.question : "";
    const from = provenanceTag(entry);
    if (!from) {
      for (const text of segmentText(`${question ? `Q: ${question}\n` : ""}${transcript}`)) out.push({ text });
      continue;
    }
    const header = question ? `Q: ${question.replace(/\s+/g, " ").trim()}` : "";
    for (const passage of segmentText(transcript)) out.push({ text: header ? `${header}\n${passage}` : passage, from });
  }
  return out;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Passages mentioning any alias, plus one neighbor on each side for context.
export function findReferences(passages, aliases) {
  const clean = aliases.map((a) => a.trim()).filter((a) => a.length >= 2);
  if (!clean.length) return { hits: [], counts: {} };
  const patterns = clean.map((alias) => new RegExp(`\\b${escapeRegExp(alias)}\\b`, "i"));
  const counts = Object.fromEntries(clean.map((alias) => [alias, 0]));
  const hitIndex = new Set();
  passages.forEach((passage, index) => {
    let matched = false;
    clean.forEach((alias, i) => {
      const matches = passage.match(new RegExp(patterns[i].source, "gi"));
      if (matches) {
        counts[alias] += matches.length;
        matched = true;
      }
    });
    if (matched) {
      hitIndex.add(index);
      if (index > 0) hitIndex.add(index - 1);
      if (index < passages.length - 1) hitIndex.add(index + 1);
    }
  });
  const hits = [...hitIndex].sort((a, b) => a - b).map((index) => ({ index, text: passages[index] }));
  return { hits, counts };
}

// Group hit passages into batches under a token budget, preserving order.
export function batchPassages(hits, budgetTokens = BATCH_TOKENS) {
  const batches = [];
  let current = [];
  let used = 0;
  for (const hit of hits) {
    const cost = estimateTokens(hit.text) + 8;
    if (current.length && used + cost > budgetTokens) {
      batches.push(current);
      current = [];
      used = 0;
    }
    current.push(hit);
    used += cost;
  }
  if (current.length) batches.push(current);
  return batches;
}

const EXTRACT_SYSTEM = `You are a meticulous literary researcher. You read passages from a source text and extract EVIDENCE about one specific character — only what the text supports, never inference beyond it. Return JSON only.`;

export async function extractEvidence({ provider, characterName, aliases, narrator, batch, batchIndex, batchCount, firstPerson = false }) {
  const passages = batch.map((hit, i) => `[Passage ${hit.index}]\n${hit.text}`).join("\n\n");
  // Cloud mint only: the label names the batch in the mint log and in errors.
  const label = `scan batch ${batchIndex + 1}/${batchCount}`;
  const raw = await modelCall({
    tag: "scan-extract",
    provider,
    system: EXTRACT_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Character: ${characterName} (also referred to as: ${aliases.join(", ")})
Batch ${batchIndex + 1} of ${batchCount}.
${firstPerson ? `IMPORTANT: these passages are ${characterName}'s OWN WORDS — their own account of themselves, in the first person. "I", "my", and "me" ARE ${characterName}. Lines beginning "Q:" are the question they were asked (never evidence about them). Everything else is theirs: treat stated habits, opinions, reactions, and turns of phrase as direct evidence, and record recurring phrasings as speech/catchphrase.` : narrator ? `IMPORTANT: this text is narrated in the first person by ${narrator}. In narration, "I", "my", and "me" are ${narrator} — NOT ${characterName}. Attribute a trait, feeling, or act to ${characterName} only when the text states it OF ${characterName} (by name or alias) or ${characterName} says it in their own quoted speech.` : `IMPORTANT: if the passages are narrated in the first person, "I" is the narrator, who may not be ${characterName}. Attribute a trait, feeling, or act to ${characterName} only when the text states it OF ${characterName} (by name or alias) or ${characterName} says it in their own quoted speech.`}

${passages}

From these passages ONLY, extract evidence about ${characterName}. Return:
{
  "notes": [
    { "type": "one of ${EVIDENCE_TYPES.join(" | ")}", "note": "one concrete sentence of what the text shows", "quote": "a SHORT verbatim phrase or sentence from the passage that supports it (under ${MAX_QUOTE_CHARS} characters), or empty string", "passage": passage number }
  ],
  "quotes": [{ "quote": "${firstPerson ? `a verbatim sentence of ${characterName}'s own words that sounds most like THEM — characteristic phrasing, rhythm, humor, or a line they would plausibly say aloud` : `a verbatim line that ${characterName} SPEAKS ALOUD — their own dialogue, never a line spoken to or about them, never narration`} — under ${MAX_QUOTE_CHARS} characters", "passage": passage number }]
}

Rules: type meanings — appearance (body, face, dress, physical state), speech (how they talk: diction, rhythm, habits), behavior (what they do under pressure, kindness, threat, touch), values (what they hold sacred, moral lines), fears, desires (what they want), relationships (specific people and how they feel about them), background (origin, class, upbringing, education, era), events (things that happen to them, in order), habits (routines, rituals, daily practices), opinions (stated positions on public or everyday questions), work (trade, jobs, skills, how they work), humor (what they find funny, how they joke), catchphrase (recurring phrases, verbal tics, how they open or close), bodyLanguage (hands, posture, face, what they do when nervous or thinking). Skip passages that are not really about ${characterName}. Aim for 4-12 notes for a rich batch, fewer for a thin one. Preserve PROPER NAMES exactly as the text gives them — people, places, pets, employers; a note about a person must carry their name when the text names them. Never invent; if the passages give nothing, return empty lists.`,
      },
    ],
    temperature: 0.2,
    maxTokens: 2500,
    responseFormat: { type: "json_object" },
  }, { floor: "scan", label });

  const { parsed } = await parseWithRepair({ raw, provider, label: `${label} repair` });
  const notes = Array.isArray(parsed?.notes) ? parsed.notes : [];
  const quotes = Array.isArray(parsed?.quotes) ? parsed.quotes : [];
  return {
    notes: notes
      .filter((n) => n && typeof n.note === "string" && n.note.trim())
      .map((n) => ({
        type: EVIDENCE_TYPES.includes(n.type) ? n.type : "behavior",
        note: n.note.trim().slice(0, 300),
        quote: typeof n.quote === "string" ? n.quote.trim().slice(0, MAX_QUOTE_CHARS) : "",
        passage: Number.isInteger(n.passage) ? n.passage : batch[0]?.index ?? null,
      })),
    quotes: quotes
      .map((q) => (typeof q === "string" ? { quote: q, passage: batch[0]?.index ?? null } : q))
      .filter((q) => q && typeof q.quote === "string" && q.quote.trim())
      .map((q) => ({ quote: q.quote.trim().slice(0, MAX_QUOTE_CHARS), passage: Number.isInteger(q.passage) ? q.passage : batch[0]?.index ?? null })),
  };
}

// ---------------------------------------------------------------------------
// Quote verification. Three gates, cheapest first:
//   1. verbatim — the line must literally occur in the source text;
//   2. dialogue — that occurrence must sit inside quotation marks (first-person
//      narration is not speech);
//   3. attribution — the model judges the speaker from tight local context.
// ---------------------------------------------------------------------------

export function normalizeForMatch(text) {
  return text
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/æ/g, "ae")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

// Returns { index, context, inDialogue } or null when the quote is not verbatim.
export function locateQuote(quote, normalizedText) {
  const needle = normalizeForMatch(quote).replace(/^["'\s]+|["'\s.,;:!?]+$/g, "");
  if (needle.length < 8) return null;
  const index = normalizedText.indexOf(needle);
  if (index === -1) return null;
  const before = normalizedText.slice(Math.max(0, index - 700), index);
  const after = normalizedText.slice(index + needle.length, index + needle.length + 700);
  // Opening quote mark before the line, without a closing one intervening.
  const lastOpen = before.lastIndexOf('"');
  const inDialogue = lastOpen !== -1 && !/["]/.test(before.slice(lastOpen + 1)) && after.includes('"');
  const context = normalizedText.slice(Math.max(0, index - 350), index + needle.length + 350);
  return { index, context, inDialogue };
}

const ATTRIBUTION_SYSTEM = `You verify who speaks a quoted line in a novel, using only the surrounding context. Be strict: a first-person narrator's "I" is the narrator, not necessarily the character asked about. Return JSON only.`;

async function verifyQuoteAttribution({ provider, characterName, aliases, narrator, candidates }) {
  if (!candidates.length) return [];
  const list = candidates
    .map((c, i) => `${i + 1}. LINE: "${c.quote}"\n   CONTEXT: …${c.context}…`)
    .join("\n\n");
  const raw = await modelCall({
    tag: "scan-batch",
    provider,
    system: ATTRIBUTION_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Character: ${characterName} (aliases: ${aliases.join(", ")})${narrator ? `\nThe text is narrated in the first person by ${narrator}; "I" in narration is ${narrator}.` : ""}

For each candidate, decide from its CONTEXT whether the LINE is spoken aloud BY ${characterName} — not by ${narrator || "the narrator"} or anyone else, not spoken TO or ABOUT ${characterName}. When in doubt, exclude.

${list}

Return: { "spokenBy": [numbers of the lines that ${characterName} speaks] }`,
      },
    ],
    temperature: 0,
    maxTokens: 300,
    responseFormat: { type: "json_object" },
  }, { floor: "scan", label: "scan attribution" });
  const { parsed } = await parseWithRepair({ raw, provider, label: "scan attribution repair" });
  const keep = new Set(Array.isArray(parsed?.spokenBy) ? parsed.spokenBy.map(Number) : []);
  return candidates.filter((_, i) => keep.has(i + 1)).map((c) => c.quote);
}

const SYNTH_SYSTEM = `You are a literary scholar and dramaturg. You build a character's psyche — a structured sheet of who they are as a person — STRICTLY from evidence extracted from the source text, filling gaps only with what the era, class, and text make near-certain, and marking any such inference with the word "(inferred)". Write in second person ("you"), vivid and specific. Return JSON only.`;

export async function synthesizePsyche({ provider, characterName, book, dossier, existingPsyche }) {
  const byType = {};
  for (const note of dossier.evidence) (byType[note.type] ||= []).push(note);
  const evidenceText = Object.entries(byType)
    .map(([type, notes]) => `## ${type} (${notes.length})\n${notes.slice(0, 40).map((n) => `- ${n.person ? `[${n.person}] ` : ""}${n.note}${n.quote ? ` — "${n.quote}"` : ""}`).join("\n")}`)
    .join("\n\n");
  const quotesText = dossier.quotes.slice(0, 40).map((q) => `- "${q}"`).join("\n");

  const raw = await modelCall({
    tag: "scan-synth",
    provider,
    system: SYNTH_SYSTEM,
    messages: [
      {
        role: "user",
        content: `Character: ${characterName}${book ? ` — from ${book}` : ""}
${dossier.blended ? `\nBLEND: the evidence below comes from DIFFERENT people in different texts (${[...new Set(dossier.evidence.map((n) => n.person).filter(Boolean))].join(", ")}). Compose ONE person from them — ${characterName} — keeping what they share, choosing between what conflicts, and letting the strongest traits of each survive. Do not write a committee; write a person who could have lived all of it.\n` : ""}
EVIDENCE FROM THE TEXT:
${evidenceText.slice(0, 22000)}

THE CHARACTER'S OWN WORDS:
${quotesText.slice(0, 5000)}
${existingPsyche ? `\nAn earlier psyche exists; keep what the evidence confirms, correct what it contradicts, and enrich the rest:\n${JSON.stringify(existingPsyche).slice(0, 6000)}\n` : ""}
Produce the psyche as JSON with exactly these keys:

${PSYCHE_SCHEMA}

Every field must be grounded in the evidence above wherever it speaks. Where the text is silent, infer conservatively from era, class, and what the character does elsewhere, and append "(inferred)" to that field's text.`,
      },
    ],
    temperature: 0.4,
    maxTokens: 4000,
    responseFormat: { type: "json_object" },
  }, { floor: "step", label: "scan psyche synthesis" });

  const { parsed } = await parseWithRepair({ raw, provider, label: "scan psyche synthesis repair" });
  return parsed && typeof parsed === "object" ? { formatVersion: 2, ...parsed } : null;
}

// Full pipeline with progress callbacks. Returns { dossier, psyche }.
// mode: "rebuild" composes the psyche from evidence alone; "refine" starts from
// the existing psyche and corrects/enriches it with the evidence.
// Passages → referencing hits → batches, with no model call. scanSources runs
// exactly this; the mint CLI calls it to count the extract calls in advance.
// A source may carry precomputed `passages` ([{ text, from? }], see
// entryPassages); without them it is segmented by segmentText as always.
export function planScan({ sources, aliases }) {
  const allHits = [];
  const counts = {};
  const perSource = [];
  // A source may carry its own aliases: then it describes a DIFFERENT person
  // (a pulp hero from another story, say) who is being blended into this one.
  const blended = sources.some((source) => Array.isArray(source.aliases) && source.aliases.length);
  for (const source of sources) {
    const pre = Array.isArray(source.passages) ? source.passages : null;
    const passages = pre ? pre.map((p) => p.text) : segmentText(source.text);
    const sourceAliases = Array.isArray(source.aliases) && source.aliases.length ? source.aliases : aliases;
    // "own-words": the whole text is the person's own account — every
    // passage is about them, so alias gating is the wrong filter.
    const ownWords = source.kind === "own-words";
    const { hits, counts: c } = ownWords
      ? { hits: passages.map((text, index) => ({ index, text })), counts: {} }
      : findReferences(passages, sourceAliases);
    if (pre) for (const hit of hits) if (pre[hit.index]?.from) hit.from = pre[hit.index].from;
    for (const [alias, n] of Object.entries(c)) counts[alias] = (counts[alias] || 0) + n;
    perSource.push({ name: source.name, kind: ownWords ? "own-words" : "text", passages: passages.length, referencing: hits.length, aliases: sourceAliases });
    for (const hit of hits) allHits.push({ ...hit, source: source.name, aliases: sourceAliases, person: sourceAliases[0], ownWords });
  }
  // Batches never mix sources when blending, so each batch is about one person.
  const batches = blended || allHits.some((hit) => hit.ownWords)
    ? sources.flatMap((source) => batchPassages(allHits.filter((hit) => hit.source === source.name)))
    : batchPassages(allHits);
  return { allHits, counts, perSource, blended, batches };
}

// `synthesize: false` skips the closing psyche synthesis (the wizard never
// uses that psyche; the cloud mint passes false so it is not a paid call).
export async function scanSources({ provider, characterName, book, aliases, narrator = "", sources, existingPsyche, mode = "rebuild", onProgress, signal, synthesize = true, batchCache = null }) {
  const normalizedFull = normalizeForMatch(sources.map((source) => source.text).join("\n\n"));
  const { allHits, counts, perSource, blended, batches } = planScan({ sources, aliases });
  onProgress?.({ stage: "scanned", perSource, counts, referencing: allHits.length });

  const evidence = [];
  const quotes = [];
  const rejected = { notVerbatim: 0, narration: 0, otherSpeaker: 0 };
  for (let i = 0; i < batches.length; i++) {
    if (signal?.aborted) break;
    onProgress?.({ stage: "extracting", done: i, total: batches.length });
    try {
      const batchAliases = batches[i][0]?.aliases || aliases;
      const batchPerson = blended ? batches[i][0]?.person || characterName : characterName;
      const ownWords = Boolean(batches[i][0]?.ownWords);
      // Optional resume cache (cloud mint only; the caller supplies it): a
      // batch already extracted in an interrupted run is not paid for twice.
      const cached = batchCache ? await batchCache.get(i, batches[i]) : null;
      const result = cached || await extractEvidence({ provider, characterName: batchPerson, aliases: batchAliases, narrator, batch: batches[i], batchIndex: i, batchCount: batches.length, firstPerson: ownWords });
      if (!cached && batchCache) await batchCache.set(i, batches[i], result);
      // Provenance-bearing passages only: which entry (and its source, date,
      // register) the note's cited passage came from.
      const fromByIndex = batches[i].some((hit) => hit.from) ? new Map(batches[i].map((hit) => [hit.index, hit.from])) : null;
      // Notes: keep the note, but drop a supporting quote that isn't verbatim.
      for (const note of result.notes) {
        if (note.quote && !locateQuote(note.quote, normalizedFull)) note.quote = "";
        if (blended) note.person = batchPerson;
        if (fromByIndex?.get(note.passage)) note.from = { ...fromByIndex.get(note.passage) };
        evidence.push(note);
      }
      // Quotes: verbatim → inside dialogue → attributed by tight context.
      const candidates = [];
      for (const q of result.quotes) {
        const located = locateQuote(q.quote, normalizedFull);
        if (!located) {
          rejected.notVerbatim += 1;
          continue;
        }
        // Own words need no dialogue or attribution gate: the whole text is
        // the person speaking. Verbatim is the only gate that applies.
        if (ownWords) {
          quotes.push(q.quote);
          continue;
        }
        if (!located.inDialogue) {
          rejected.narration += 1;
          continue;
        }
        candidates.push({ quote: q.quote, context: located.context });
      }
      for (let start = 0; start < candidates.length; start += 8) {
        const slice = candidates.slice(start, start + 8);
        try {
          const kept = await verifyQuoteAttribution({ provider, characterName: batchPerson, aliases: batchAliases, narrator, candidates: slice });
          rejected.otherSpeaker += slice.length - kept.length;
          quotes.push(...kept);
        } catch (verifyError) {
          if (verifyError?.mintFatal) throw verifyError;
          console.error("Attribution check failed; dropping unverified quotes", verifyError);
        }
      }
      onProgress?.({ stage: "extracted", done: i + 1, total: batches.length, notes: evidence.length, quotes: quotes.length, rejected });
    } catch (error) {
      // A cloud-mint failure stops the scan: a silently dropped batch would
      // thin the dossier without a trace. Every other provider's batch
      // failure is skipped as before.
      if (error?.mintFatal) throw error;
      console.error(`Evidence batch ${i} failed`, error);
      onProgress?.({ stage: "batch-failed", done: i + 1, total: batches.length });
    }
  }

  // De-duplicate quotes (case/punctuation-insensitive), keep order.
  const seen = new Set();
  const uniqueQuotes = quotes.filter((q) => {
    const key = q.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const dossier = {
    formatVersion: 1,
    character: characterName,
    aliases,
    sources: perSource,
    referencingPassages: allHits.length,
    counts,
    narrator: narrator || null,
    blended,
    ownWords: sources.some((source) => source.kind === "own-words"),
    rejectedQuotes: rejected,
    evidence,
    quotes: uniqueQuotes,
    generatedAt: new Date().toISOString(),
    provider: { kind: provider.kind, model: provider.model },
  };

  let psyche = null;
  if (evidence.length && synthesize) {
    onProgress?.({ stage: "synthesizing" });
    try {
      psyche = await synthesizePsyche({ provider, characterName, book, dossier, existingPsyche: mode === "refine" ? existingPsyche : null });
    } catch (error) {
      if (error?.mintFatal) throw error;
      console.error("Psyche synthesis failed", error);
    }
  }
  return { dossier, psyche };
}
