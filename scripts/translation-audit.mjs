// Translation-sensitivity audit: the twin's load-bearing quotes (its voice
// samples and spec canon) are Casaubon's 1634 English. For each, locate the
// passage in the original Greek (Farquharson text, resources/greek/), give a
// literal fresh translation, and rule: does the evidence survive translation,
// or is it the translator's flourish? Verdicts:
//   SURVIVES  — meaning and force present in the Greek
//   PARTIAL   — core survives; register or emphasis is Casaubon's
//   ARTIFACT  — the quotable force is the translator's, not the Greek's
//   NOT-FOUND — cannot be located (possibly paraphrase or OCR mangling)
//
//   node scripts/translation-audit.mjs --twin marcus --judge claude-opus-5
import "dotenv/config";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { chatCompletion } = await import(new URL("../server/lib/providers.js", import.meta.url));
const { parseWithRepair } = await import(new URL("../server/lib/json-repair.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin || "marcus";
const model = args.judge || "claude-opus-5";
const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

// The Greek: twelve books, wikitext headers stripped.
const greekDir = path.join(ROOT, "resources", "greek");
let greek = "";
for (const name of (await readdir(greekDir)).filter((n) => n.endsWith(".txt")).sort((a, b) => Number(a.match(/\d+/)) - Number(b.match(/\d+/)))) {
  const book = (await readFile(path.join(greekDir, name), "utf8")).replace(/\{\{[\s\S]*?\}\}/g, "").replace(/\[\[[^\]]*\]\]/g, "").trim();
  greek += `\n\n===== ΒΙΒΛΙΟΝ ${name.match(/\d+/)[0]} =====\n${book}`;
}
log(`greek text: ${greek.length} chars`);

// The load-bearing quotes: every voice sample plus spec canon phrases.
const dossier = JSON.parse(await readFile(path.join(ROOT, "characters", twinId, "dossier.json"), "utf8"));
const quotes = (dossier.quotes || []).map((q) => (typeof q === "string" ? q : q.quote)).filter(Boolean);
quotes.push("Do what thy nature doth now require", "a soul that is simple, open, and visible");
log(`${quotes.length} load-bearing quotes to audit`);

const provider = { kind: "anthropic", model, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 1000000, supportsJsonMode: false };

const system = `You are a classical scholar auditing an English corpus of Marcus Aurelius against the original Greek of the Meditations (Farquharson's text, supplied in full). The English quotes are Casaubon's 1634 translation, and they carry evidential weight in a character model — so what matters is whether each quote's MEANING AND FORCE exist in the Greek, or belong to the translator.

For EACH numbered quote: locate the passage (book and chapter number where identifiable), quote the operative Greek words (short), give your own literal fresh translation of them, and rule:
- "SURVIVES": the meaning and force are Marcus's — any translation would carry them.
- "PARTIAL": the core survives but the memorable register, rhythm, or an added nuance is Casaubon's.
- "ARTIFACT": the quotable force is chiefly the translator's — the Greek is plainer, different, or absent the flourish.
- "NOT-FOUND": you cannot locate it (say why — paraphrase, corruption, or possibly not from the Meditations).
Be exacting about small additions: archaic doublings, intensifiers, and metaphors Casaubon supplies are exactly what this audit exists to catch. Return JSON only.`;

const user = `${greek}

===== THE QUOTES UNDER AUDIT (Casaubon) =====
${quotes.map((q, i) => `[${i + 1}] "${q}"`).join("\n")}

Return: { "audits": [ { "n": 1, "location": "IV.10", "greek": "...", "literal": "your fresh literal translation", "verdict": "SURVIVES|PARTIAL|ARTIFACT|NOT-FOUND", "note": "one sentence on what, if anything, is Casaubon's" } ] }`;

log(`auditing with ${model}…`);
const raw = await chatCompletion({ provider, system, messages: [{ role: "user", content: user }], maxTokens: 30000, stream: true, onDelta: () => {} });
await writeFile(path.join(ROOT, "data", "eval", twinId, "translation-audit-raw.txt"), raw, "utf8");
log(`raw response: ${raw.length} chars`);
const { parsed } = await parseWithRepair({ raw, provider });
const audits = (parsed?.audits || []).filter((a) => a && a.verdict);
if (!audits.length) log(`PARSE PROBLEM — raw head: ${raw.slice(0, 250).replace(/\s+/g, " ")}`);

const counts = {};
for (const audit of audits) counts[audit.verdict] = (counts[audit.verdict] || 0) + 1;
log(`verdicts: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(" · ")}`);
for (const audit of audits.filter((a) => a.verdict !== "SURVIVES")) {
  console.log(`\n[${audit.n}] ${audit.verdict} (${audit.location || "?"}): "${String(quotes[audit.n - 1]).slice(0, 80)}"`);
  console.log(`  literal: ${audit.literal}`);
  console.log(`  note: ${audit.note}`);
}

const outPath = path.join(ROOT, "data", "eval", twinId, "translation-audit.json");
await writeFile(outPath, JSON.stringify({ at: new Date().toISOString(), model, quotes: quotes.length, counts, audits }, null, 2) + "\n", "utf8");
log(`saved ${outPath}`);
