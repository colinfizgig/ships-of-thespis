// Ingest a human judge's filled witness-review packet into the corrections
// journal — the living-twin half of the witness loop's judge seat.
//
// Reads the review-<stamp>.md written by witness-session.mjs after the judge
// has filled the VERDICT/WHY lines, and files each verdict as a corrections
// entry in the SAME shape the model critic and the subject's own me/not-me
// buttons use, so the next spec pass reads them identically. Discipline
// mirrored from the historical loop: a not-me REQUIRES a why (the human
// judge's anecdote is the citation — "when X happened, they actually did Y");
// a bare not-me is reported and dropped, never filed. very-me files with or
// without a why. skip/blank files nothing — silence is not error.
//
//   node scripts/witness-verdicts.mjs --twin colin --review data/twins/colin/review/review-….md \
//     [--judge "<witness>"] [--dry]
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { addEntry } = await import(new URL("../server/lib/twin/journal.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { heldOutIds } = await import(new URL("../server/lib/twin/split.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i].replace(/^--/, "");
  if (key === "dry") args[key] = true;
  else args[key] = process.argv[++i];
}
const twinId = args.twin || "colin";
const reviewPath = args.review;
const judgeName = args.judge || "the witness";
const dryRun = Boolean(args.dry);
if (!reviewPath) {
  console.error('usage: witness-verdicts.mjs --twin <id> --review <review-….md> [--judge "Name"] [--dry]');
  process.exit(2);
}

const consent = await requireConsent(twinId);
if (consent.relation === "historical") {
  console.error("witness-verdicts is the living-twin path; historical judges file through witness-critic.mjs.");
  process.exit(2);
}

const md = await readFile(path.isAbsolute(reviewPath) ? reviewPath : path.join(ROOT, reviewPath), "utf8");

// Parse: "## Exchange N (slug)" blocks, each with VISITOR / TWIN / VERDICT / WHY.
const blocks = md.split(/^## Exchange /m).slice(1);
const parsed = [];
for (const block of blocks) {
  const head = block.match(/^(\d+)\s*(?:\(([^)]*)\))?/);
  const twinText = block.match(/^TWIN:\s?([\s\S]*?)\n\s*\nVERDICT:/m)?.[1]?.trim();
  const verdictRaw = (block.match(/^VERDICT:\s*(.*)$/m)?.[1] || "").trim().toLowerCase();
  const why = (block.match(/^WHY:\s*([\s\S]*?)(?=\n---|\n## |$)/m)?.[1] || "").replace(/\s+/g, " ").trim();
  const verdict = /very[\s-]?me/.test(verdictRaw) ? "very-me" : /not[\s-]?me/.test(verdictRaw) ? "not-me" : null;
  parsed.push({ exchange: Number(head?.[1]), target: head?.[2] || "", twinText: twinText || "", verdictRaw, verdict, why });
}
console.log(`packet: ${blocks.length} exchanges — ${parsed.filter((p) => p.verdict).length} verdicts marked`);

const held = await heldOutIds(twinId);
let filed = 0;
let dropped = 0;
for (const p of parsed) {
  if (!p.verdict) continue; // skip / blank — silence is not error
  if (p.verdict === "not-me" && p.why.length < 8) {
    console.warn(`  exchange ${p.exchange}: not-me WITHOUT a why — dropped (the why is what teaches the twin; add a sentence and re-run)`);
    dropped++;
    continue;
  }
  const quote = p.twinText.slice(0, 1200);
  const transcript =
    p.verdict === "not-me"
      ? `The twin said: "${quote}" — that's not me, per a close witness (${judgeName}). Why: ${p.why}`
      : `The twin said: "${quote}" — that's very much me, per a close witness (${judgeName}): keep this behavior.${p.why ? ` Why: ${p.why}` : ""}`;
  if (!dryRun) {
    await addEntry(
      twinId,
      {
        promptId: p.verdict === "not-me" ? "corrections.note" : "corrections.confirmed",
        question:
          p.verdict === "not-me"
            ? "What did the twin say or do that wasn't the subject (witness verdict)?"
            : "What did the twin say or do that was exactly the subject (witness verdict)?",
        transcript,
        modality: "typed",
        tags: ["corrections", p.verdict === "not-me" ? "not-me" : "very-much-me", "witness", "judge:human"],
      },
      held,
    );
  }
  filed++;
  console.log(`\n${p.verdict.toUpperCase()} (exchange ${p.exchange}${p.target ? ` · ${p.target}` : ""}): "${quote.slice(0, 90)}"`);
  if (p.why) console.log(`  why: ${p.why.slice(0, 200)}`);
}
console.log(
  dryRun
    ? `\ndry run: ${filed} verdict(s) would be filed${dropped ? `, ${dropped} not-me(s) dropped for missing why` : ""} — nothing written`
    : `\nfiled ${filed} witness verdict(s) into characters/${twinId}/journal/ (corrections set)${dropped ? `; ${dropped} not-me(s) dropped for missing why` : ""}`,
);
if (filed && !dryRun) console.log(`Next: fold them in a spec pass — corrections outrank all inferred evidence.`);
