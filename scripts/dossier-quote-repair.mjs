// Make a dossier's quotes strictly verbatim. The evidence scan accepts a quote
// that matches the journal after folding case, curly quotes and trailing
// punctuation, so a model can hand back a quotation with a capital or a comma
// it changed. For every such quote this script finds the span in the journal
// entry and replaces the quote with the journal's own characters. A quote that
// matches nowhere, even loosely, is never rewritten: it is reported, and with
// --drop it is removed (a note keeps its text and loses its quote).
//
//   node scripts/dossier-quote-repair.mjs --twin <id> [--draft <draftId> | --file <path>] [--write] [--drop]
//
// Prints indices and counts only, never text. Without --write nothing changes.
import { readFile, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const collapse = (text) => String(text).replace(/\s+/g, " ").trim();
const ENCLOSING = /^["'‘’“”\s]+|["'‘’“”\s]+$/g;
const strictForm = (quote) => collapse(quote).replace(ENCLOSING, "");

/** Loose form of an already-collapsed string, with a map from each loose index to its source index. */
export function looseWithMap(collapsed) {
  let out = "";
  const map = [];
  for (let i = 0; i < collapsed.length; i += 1) {
    let ch = collapsed[i];
    if (/[‘’‚‛]/.test(ch)) ch = "'";
    else if (/[“”„‟]/.test(ch)) ch = '"';
    const lower = (ch === "æ" ? "ae" : ch === "Æ" ? "ae" : ch).toLowerCase();
    for (const c of lower) { out += c; map.push(i); }
  }
  return { loose: out, map };
}

/** The journal's own characters for a quote, or null. `bodies` = [{ id, strict, loose, map }]. */
export function exactSpan(quote, bodies, preferId = null) {
  const needle = strictForm(quote);
  if (!needle) return null;
  const ordered = preferId ? [...bodies.filter((b) => b.id === preferId), ...bodies.filter((b) => b.id !== preferId)] : bodies;
  for (const b of ordered) if (b.strict.includes(needle)) return { text: needle, changed: needle !== quote, entryId: b.id, already: true };
  const looseNeedle = looseWithMap(needle).loose.replace(/^["'\s]+|["'\s.,;:!?]+$/g, "");
  if (!looseNeedle) return null;
  for (const b of ordered) {
    const at = b.loose.indexOf(looseNeedle);
    if (at < 0) continue;
    const start = b.map[at];
    const end = b.map[at + looseNeedle.length - 1] + 1;
    return { text: b.strict.slice(start, end), changed: true, entryId: b.id, already: false };
  }
  return null;
}

async function main() {
  process.chdir(ROOT);
  const argv = process.argv.slice(2);
  const value = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : ""; };
  const twinId = value("--twin");
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(twinId)) { console.log("usage: node scripts/dossier-quote-repair.mjs --twin <id> [--draft <draftId> | --file <path>] [--write] [--drop]"); process.exit(2); }
  const write = argv.includes("--write");
  const drop = argv.includes("--drop");
  let file = value("--file") ? path.resolve(value("--file")) : "";
  if (!file && value("--draft")) file = path.join(ROOT, "data", "drafts", value("--draft"), "evidence.json");
  if (!file) file = path.join(ROOT, "characters", twinId, "dossier.json");
  const dossier = JSON.parse(await readFile(file, "utf8"));
  const { listEntries } = await import("../server/lib/twin/journal.js");
  const bodies = (await listEntries(twinId)).map((entry) => { const strict = collapse(entry.transcript || ""); return { id: entry.id, strict, ...looseWithMap(strict) }; });

  const stats = { checked: 0, verbatim: 0, repaired: 0, unmatched: 0, dropped: 0 };
  const unmatched = [];
  const quotes = Array.isArray(dossier.quotes) ? dossier.quotes : [];
  const keep = [];
  quotes.forEach((q, index) => {
    const text = typeof q === "string" ? q : q?.quote;
    if (typeof text !== "string" || !text.trim()) { keep.push(q); return; }
    stats.checked += 1;
    const span = exactSpan(text, bodies);
    if (!span) { stats.unmatched += 1; unmatched.push(`quotes[${index}]`); if (drop) { stats.dropped += 1; return; } keep.push(q); return; }
    if (span.already) { stats.verbatim += 1; keep.push(q); return; }
    stats.repaired += 1;
    keep.push(typeof q === "string" ? span.text : { ...q, quote: span.text });
  });
  if (Array.isArray(dossier.quotes)) dossier.quotes = keep;
  (Array.isArray(dossier.evidence) ? dossier.evidence : []).forEach((note, index) => {
    if (!note || typeof note.quote !== "string" || !note.quote.trim()) return;
    stats.checked += 1;
    const span = exactSpan(note.quote, bodies, note.from?.entryId || null);
    if (!span) { stats.unmatched += 1; unmatched.push(`evidence[${index}]`); if (drop) { stats.dropped += 1; note.quote = ""; } return; }
    if (span.already) { stats.verbatim += 1; return; }
    stats.repaired += 1;
    note.quote = span.text;
  });

  console.log(`[repair] ${path.relative(ROOT, file)}: checked ${stats.checked}; already verbatim ${stats.verbatim}; ${write ? "repaired" : "repairable"} ${stats.repaired}; matching nowhere ${stats.unmatched}${drop ? ` (dropped ${stats.dropped})` : ""}`);
  if (unmatched.length) console.log(`[repair] matching nowhere: ${unmatched.join(", ")}`);
  if (!write) { console.log("[repair] dry run: nothing written (pass --write)"); return; }
  if (!stats.repaired && !stats.dropped) { console.log("[repair] nothing to change"); return; }
  const backup = `${file}.before-quote-repair`;
  await copyFile(file, backup);
  await writeFile(file, JSON.stringify(dossier, null, 2) + "\n", "utf8");
  console.log(`[repair] written; previous file kept as ${path.relative(ROOT, backup)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
