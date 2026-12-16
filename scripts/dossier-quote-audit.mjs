// Quote integrity for a twin's dossier: every quote it holds must occur
// verbatim (after whitespace normalisation and trimming of enclosing
// quotation marks) in the transcript of some journal entry of that twin.
//
//   node scripts/dossier-quote-audit.mjs --twin <id>                  characters/<id>/dossier.json
//   node scripts/dossier-quote-audit.mjs --twin <id> --draft <draftId> data/drafts/<draftId>/evidence.json
//   node scripts/dossier-quote-audit.mjs --twin <id> --file <path>
// With no dossier.json and no --draft/--file, the draft open in
// data/eval/<id>/mint-cli.json (scripts/mint-twin.mjs) is audited.
//
// What the scan itself checks (server/lib/textscan.js locateQuote): a quote
// is kept when it occurs in the joined journal after a LOOSER normalisation
// (lower-cased, curly quotes folded, æ→ae, whitespace collapsed, enclosing
// quote marks and trailing punctuation stripped), across entry boundaries,
// headers included. This audit is stricter: case and punctuation must match,
// and the quote must sit inside one entry's transcript (not its header). A
// failure that the looser rule would accept is reported as "loose-only".
//
// Prints counts and the ids/indices of failures, never any text. Exit 1 on
// any failure.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const collapse = (text) => String(text).replace(/\s+/g, " ").trim();
const ENCLOSING = /^["'‘’“”\s]+|["'‘’“”\s]+$/g;
export const strictForm = (quote) => collapse(quote).replace(ENCLOSING, "");

function looseForm(text) {
  return String(text)
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/æ/g, "ae")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/**
 * Pure audit. `dossier` = { evidence: [{ quote, from? }], quotes: [string] };
 * `entries` = [{ id, transcript }]. Returns counts and failure locations.
 */
export function auditQuotes(dossier, entries) {
  const bodies = (entries || []).map((entry) => ({ id: entry.id, strict: collapse(entry.transcript || ""), loose: looseForm(entry.transcript || "") }));
  const items = [];
  (Array.isArray(dossier?.quotes) ? dossier.quotes : []).forEach((quote, index) => {
    const text = typeof quote === "string" ? quote : quote?.quote;
    if (typeof text === "string" && text.trim()) items.push({ where: "quotes", index, text });
  });
  (Array.isArray(dossier?.evidence) ? dossier.evidence : []).forEach((note, index) => {
    if (note && typeof note.quote === "string" && note.quote.trim()) items.push({ where: "evidence", index, text: note.quote, entryId: note.from?.entryId || null });
  });
  const failures = [];
  const misattributed = [];
  let passed = 0;
  for (const item of items) {
    const needle = strictForm(item.text);
    const hits = needle ? bodies.filter((b) => b.strict.includes(needle)) : [];
    if (!hits.length) {
      const looseNeedle = looseForm(needle).replace(/^["'\s]+|["'\s.,;:!?]+$/g, "");
      const looseOnly = Boolean(looseNeedle) && bodies.some((b) => b.loose.includes(looseNeedle));
      failures.push({ where: item.where, index: item.index, looseOnly });
      continue;
    }
    passed += 1;
    if (item.entryId && !hits.some((b) => b.id === item.entryId)) misattributed.push({ where: item.where, index: item.index, entryId: item.entryId });
  }
  return { checked: items.length, passed, failures, misattributed };
}

async function main() {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  process.chdir(ROOT);
  const argv = process.argv.slice(2);
  const value = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : "";
  };
  const twinId = value("--twin");
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(twinId)) {
    console.log("usage: node scripts/dossier-quote-audit.mjs --twin <id> [--draft <draftId> | --file <path>]");
    process.exit(2);
  }
  const { listEntries } = await import("../server/lib/twin/journal.js");
  let file = value("--file") ? path.resolve(value("--file")) : "";
  if (!file && value("--draft")) file = path.join(ROOT, "data", "drafts", value("--draft"), "evidence.json");
  if (!file) {
    file = path.join(ROOT, "characters", twinId, "dossier.json");
    try {
      await readFile(file);
    } catch {
      let state = {};
      try {
        state = JSON.parse(await readFile(path.join(ROOT, "data", "eval", twinId, "mint-cli.json"), "utf8"));
      } catch {
        // none
      }
      if (!state.draftId) {
        console.error(`[audit] no dossier for ${twinId}: no characters/${twinId}/dossier.json and no open mint draft`);
        process.exit(2);
      }
      file = path.join(ROOT, "data", "drafts", state.draftId, "evidence.json");
    }
  }
  const dossier = JSON.parse(await readFile(file, "utf8"));
  const entries = await listEntries(twinId);
  const result = auditQuotes(dossier, entries);
  const looseOnly = result.failures.filter((f) => f.looseOnly).length;
  console.log(`[audit] ${path.relative(ROOT, file)} against ${entries.length} journal entries`);
  console.log(`[audit] quotes checked ${result.checked}: verbatim ${result.passed}, NOT verbatim ${result.failures.length}${result.failures.length ? ` (${looseOnly} pass the scan's looser rule)` : ""}`);
  for (const f of result.failures) console.log(`  fail ${f.where}[${f.index}]${f.looseOnly ? " (loose-only)" : ""}`);
  if (result.misattributed.length) {
    console.log(`[audit] ${result.misattributed.length} note quote(s) verbatim, but not in the entry the note is tied to (warning):`);
    for (const m of result.misattributed) console.log(`  ${m.where}[${m.index}] tied to ${m.entryId}`);
  }
  process.exit(result.failures.length ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
