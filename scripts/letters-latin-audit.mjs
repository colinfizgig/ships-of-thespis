// Latin audit of the load-bearing Fronto-letter quotes: same method as the
// Greek Meditations audit. The letters are Haines's 1919-20 English of the
// Latin correspondence; for each spec-bearing quote, locate the Latin in the
// raw Loeb OCR (both volumes, facing-text, imperfect), retranslate literally,
// and rule SURVIVES / PARTIAL / ARTIFACT / NOT-FOUND.
//
//   node scripts/letters-latin-audit.mjs [--judge claude-opus-5]
import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRATCH = "C:/Users/Colin/AppData/Local/Temp/claude/E--projects2-Ripples-Colin-Riffs-JayFigures-figures/1c15c1d5-5577-4556-a6f4-497b3c9d76fd/scratchpad";
const { chatCompletion } = await import(new URL("../server/lib/providers.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const model = args.judge || "claude-opus-5";
const provider = { kind: "anthropic", model, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 1000000, supportsJsonMode: false };
const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

// Verified Marcus-authored quotes the specs lean on (attribution checked
// against the proofread transcription before this audit).
const QUOTES = [
  "Farewell, my Fronto, dearest and beyond all things sweetest to me.",
  "Hear now a very few points in favour of wakefulness against sleep",
  "it is much more agreeable to masticate the grapes parched than pulpy, for beyond question I would rather stamp them with my feet",
  "at the moment I have duties hanging over me that can hardly be begged off",
  "Farewell, my best of masters, man of the warm heart.",
  "our little daughter is better and can run about the bedroom",
  "Farewell, sweetest of souls. My Lady greets you.",
  "I have rested upon your advice, and I shall read it the oftener that I may the oftener rest upon it",
];

const v1 = await readFile(path.join(SCRATCH, "fronto-v1.txt"), "utf8");
const v2 = await readFile(path.join(SCRATCH, "fronto-v2.txt"), "utf8");
log(`latin sources: vol1 ${v1.length} chars, vol2 ${v2.length} chars (raw Loeb OCR, facing Latin+English)`);

const system = `You are a Latinist auditing English quotes from the Marcus Aurelius–Fronto correspondence against the Latin original. The English is Haines's Loeb translation (1919–20); the supplied source is the raw OCR of both Loeb volumes, containing the facing LATIN text interleaved with the English (the OCR is imperfect — reconstruct charitably from context, and note where OCR damage prevents certainty). The corpus itself survives in a damaged palimpsest, so some passages are editorial reconstructions.

For EACH numbered English quote: locate the underlying LATIN (quote the operative Latin words, cleaned of obvious OCR noise), give your own literal fresh translation, and rule:
- "SURVIVES": meaning and force are Marcus's Latin — any translation carries them.
- "PARTIAL": core survives; register, rhythm, or an added nuance is Haines's.
- "ARTIFACT": the quotable force is chiefly the translator's.
- "NOT-FOUND": you cannot locate the Latin (say whether OCR damage, palimpsest lacuna, or possible misattribution is the likely reason).
Also note for each whether the passage looks like palimpsest reconstruction territory. Return JSON only.`;

const user = `===== LOEB VOLUME 1 (raw OCR, Latin + English) =====\n${v1}\n\n===== LOEB VOLUME 2 (raw OCR, Latin + English) =====\n${v2}\n\n===== THE QUOTES UNDER AUDIT (Haines English) =====\n${QUOTES.map((q, i) => `[${i + 1}] "${q}"`).join("\n")}\n\nReturn: { "audits": [ { "n": 1, "latin": "...", "literal": "...", "verdict": "SURVIVES|PARTIAL|ARTIFACT|NOT-FOUND", "note": "one sentence — what is Haines's, and any reconstruction/OCR caveat" } ] }`;

log(`auditing ${QUOTES.length} quotes with ${model}…`);
const raw = await chatCompletion({ provider, system, messages: [{ role: "user", content: user }], maxTokens: 16000, stream: true, onDelta: () => {} });
const { parsed } = await parseWithRepair({ raw, provider });
const audits = (parsed?.audits || []).filter((a) => a && a.verdict);
if (!audits.length) log(`PARSE PROBLEM — raw head: ${String(raw).slice(0, 250)}`);

const counts = {};
for (const audit of audits) counts[audit.verdict] = (counts[audit.verdict] || 0) + 1;
log(`verdicts: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(" · ")}`);
for (const audit of audits) {
  console.log(`\n[${audit.n}] ${audit.verdict}: "${QUOTES[audit.n - 1].slice(0, 70)}"`);
  console.log(`  latin: ${String(audit.latin).slice(0, 140)}`);
  console.log(`  literal: ${audit.literal}`);
  console.log(`  note: ${audit.note}`);
}
await writeFile(path.join(ROOT, "data", "eval", "marcus", "letters-latin-audit.json"), JSON.stringify({ at: new Date().toISOString(), model, counts, audits, quotes: QUOTES }, null, 2) + "\n", "utf8");
log("saved data/eval/marcus/letters-latin-audit.json");
