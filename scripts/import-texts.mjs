// Import a text-message thread as twin evidence — the living-twin witness path.
//
// A thread carries two kinds of evidence and they are kept strictly apart:
//
//   1. THE SUBJECT'S OWN MESSAGES → journal entries (own-words, dialogue
//      register — the only large sample of the subject in conversation, which
//      is the register the twin actually performs). Each entry is one
//      consecutive run of the subject's messages; the counterpart's preceding
//      message rides in the entry's `question` field, so the scan reads a
//      properly attributed Q/A and the other side's words are NEVER scanned
//      as the subject's own.
//
//   2. THE FULL LABELED THREAD → a witness file under data/twins/<id>/witness/
//      (LOCAL-ONLY, gitignored) — the counterpart as independent contemporary
//      eyewitness: their reactions, pushback, and call-outs, interleaved with
//      the subject's verbatim conduct. Unlike the historical twins' witness
//      piles (public domain, committed), a living subject's raw threads stay
//      on this machine. Only distilled, reviewed spec artifacts ever leave.
//
// CONSENT: the counterpart owns their side of the thread. The importer
// refuses to run without a witness consent record — create one on first run
// with --consented-by "<who confirmed>". No-go topics can be added to the
// record by hand; the importer drops any message matching a noGo topic term
// from BOTH outputs.
//
// PRIVACY / ALIAS LAYER: journal entries are committed (alias-filtered), so
// after import the script scans everything it wrote to the journal for
// capitalized tokens that look like names and are NOT in the alias
// dictionary (data/twins/<id>/aliases.json), and prints the list — add
// mappings before committing, or edit the entries. The raw witness file
// never leaves data/ and needs no aliasing.
//
// SCRUB LIST (at-rest sanitization, applied BEFORE anything is written):
// data/twins/<id>/scrub.json (local-only) holds
//   { "replace": { "Real Name": "Pseudonym", ... },   // friends' names — a
//     "strip":   [ "Acme Corp", "Building 7", ... ] } // consistent pseudonym
// `replace` swaps whole-word, case-insensitive, in EVERY output (journal
// entries, question context, witness file); `strip` replaces the term with
// [redacted]. Built-in scrubs always run: phone numbers and email addresses
// become [phone]/[email]. Distinguish the layers: people the twin should
// KNOW (family, the witness) stay real here and are decoyed only at commit
// by the alias dictionary; scrub.json is for what should never be stored —
// passing acquaintances, workplaces, addresses. Scrubbing is import-time
// only: the raw export in its gitignored folder is untouched.
//
// FRONTIER SEATS (decision stub, deliberately unbuilt): nothing this script
// writes may be sent to a non-local model. The witness file is read by
// interrogator/judge seats only under requireLocal for a living twin; a
// sanitize-before-frontier pass (alias clean applied to an API payload, not
// just to git) is a separate, explicit build if ever wanted.
//
// Formats accepted (auto-detected; continuation lines append):
//   JSON:      [ { "from": "Name", "text": "...", "at": "ISO-ish" }, ... ]
//   iMessage export blocks (iMazing-style):
//              ----------------------------------------------------
//              Contact Name
//              <message UUID>
//              2022-11-23 17:16:04 from Contact Name (+15551234567) - Read
//              <blank>
//              message text…
//              ("from NAME" = they sent it; "to NAME" = the subject sent it.
//               Phone numbers in the header are metadata and are dropped.)
//   WhatsApp:  1/3/26, 10:42 AM - Name: message
//   Bracketed: [1/3/26, 10:42:17 AM] Name: message
//   Simple:    Name: message            (optional "=== 2026-03-01" date lines)
//
// ANONYMIZE MODE (--anonymize [--role "close family, ~20 years"]): the
// counterpart becomes a stable role handle (W1, W2, …) EVERYWHERE the import
// writes — speaker labels, question context, the witness file text and its
// header — with their real identity living only in the local consent record
// (which gains the handle and role). The handle is assigned once per witness
// and reused across threads. Their name tokens (minus any shared with the
// subject's name, e.g. a family surname) are auto-added to the replace rules
// so in-text self-mentions are caught too. The witness-file header states the
// role tier and that the thread grounds BEHAVIOR-WITH-INTIMATES, not any
// named relationship — a future spec pass must not cite it against a named
// stance. Honest limit, stated in the header: this is pseudonymization —
// shared events remain the fingerprint to anyone who knows the subject's
// life; the strong wall is still that these files never leave the machine.
// Consent is still required: anonymity does not un-author their words.
//
//   node scripts/import-texts.mjs --twin colin --file <thread.txt|.json> \
//     --self "Colin" --witness "<witness>" [--slug spring-trip] \
//     [--consented-by "<witness>, in person 2026-09-03"] [--no-journal] \
//     [--anonymize] [--role "close family"] [--max 120] [--min-run 15]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { addEntry } = await import(new URL("../server/lib/twin/journal.js", import.meta.url));
const { requireConsent } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
const { heldOutIds } = await import(new URL("../server/lib/twin/split.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i].replace(/^--/, "");
  if (["no-journal", "anonymize"].includes(key)) args[key] = true;
  else args[key] = process.argv[++i];
}
const twinId = args.twin || "colin";
const file = args.file;
const selfName = args.self;
const witnessName = args.witness;
if (!file || !selfName || !witnessName) {
  console.error('usage: import-texts.mjs --twin <id> --file <thread> --self "<name in thread>" --witness "<name in thread>" [--slug s] [--consented-by "..."] [--no-journal] [--max 120] [--min-run 15]');
  process.exit(2);
}
const maxEntries = Number(args.max) || 120;
const minRun = Number(args["min-run"]) || 15;

// Regenerate characters/<id>/journal/entries/.gitignore so every dialogue
// entry file (promptId free:texts, or tagged "texts") is git-excluded. The
// index (metadata only) stays committed; the PII-dense text never leaves.
async function writeDialogueGitignore(id) {
  const { readIndex } = await import(new URL("../server/lib/twin/journal.js", import.meta.url));
  const index = await readIndex(id);
  const ids = index.entries.filter((e) => e.promptId === "free:texts" || (Array.isArray(e.tags) && e.tags.includes("texts"))).map((e) => e.id);
  const lines = [
    "# Auto-generated by scripts/import-texts.mjs — do not edit by hand.",
    "# Text-thread dialogue entries are LOCAL ONLY: they carry third parties'",
    "# names, places, and medical details that enumerated scrubbing cannot fully",
    "# sanitize. The twin reads them locally; only the index metadata is committed.",
    ...ids.map((eid) => `${eid}.json`),
    "",
  ];
  const { writeFile: wf } = await import("node:fs/promises");
  await wf(path.join(ROOT, "characters", id, "journal", "entries", ".gitignore"), lines.join("\n"), "utf8");
  console.log(`dialogue .gitignore: ${ids.length} entry file(s) marked local-only`);
}

const consent = await requireConsent(twinId);
if (consent.relation === "historical") {
  console.error("import-texts is the living-twin witness path; historical twins take documentary witnesses.");
  process.exit(2);
}
console.log(`twin ${twinId} (${consent.subject}) — self=${selfName}, witness=${witnessName}`);

// ---- Witness consent record (required) -----------------------------------
const witnessSlug = witnessName.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
const witnessDir = path.join(ROOT, "data", "twins", twinId, "witnesses");
const witnessConsentPath = path.join(witnessDir, `${witnessSlug}.json`);
let witnessConsent = null;
try {
  witnessConsent = JSON.parse(await readFile(witnessConsentPath, "utf8"));
} catch {
  // none yet
}
if (!witnessConsent) {
  if (!args["consented-by"]) {
    console.error(`No witness consent record at ${path.relative(ROOT, witnessConsentPath)}.`);
    console.error(`The counterpart owns their side of the thread. Confirm with them first, then re-run with:`);
    console.error(`  --consented-by "<who confirmed, how, when>"`);
    process.exit(2);
  }
  witnessConsent = {
    formatVersion: 1,
    witness: witnessName,
    relation: "witness",
    consentedBy: args["consented-by"],
    noGo: [],
    threads: [],
    createdAt: new Date().toISOString(),
  };
  await mkdir(witnessDir, { recursive: true });
  console.log(`witness consent record created (${args["consented-by"]})`);
}

// ---- Anonymize mode: a stable role handle instead of the name ------------
const anonymize = Boolean(args.anonymize);
let handle = null;
let role = null;
let slug = (args.slug || path.basename(file).replace(/\.[^.]+$/, "")).toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 40);
const anonReplace = {};
if (anonymize) {
  // Reuse this witness's handle if one was ever assigned; else take the next
  // free W-number across all of this twin's witness records.
  if (witnessConsent.handle) {
    handle = witnessConsent.handle;
  } else {
    const { readdir } = await import("node:fs/promises");
    const taken = new Set();
    try {
      for (const name of await readdir(witnessDir)) {
        if (!name.endsWith(".json")) continue;
        try {
          const rec = JSON.parse(await readFile(path.join(witnessDir, name), "utf8"));
          if (rec.handle) taken.add(rec.handle);
        } catch { /* skip */ }
      }
    } catch { /* dir may not exist yet */ }
    let n = 1;
    while (taken.has(`W${n}`)) n++;
    handle = `W${n}`;
    witnessConsent.handle = handle;
  }
  role = args.role || witnessConsent.role || "someone who has known the subject well";
  witnessConsent.role = role;

  // Their name tokens → handle, EXCEPT tokens shared with the subject's name
  // (a family surname must not swap the subject's own references).
  const selfTokens = new Set(selfName.toLowerCase().split(/\s+/));
  anonReplace[witnessName] = handle;
  for (const token of witnessName.split(/\s+/)) {
    if (token.length >= 3 && !selfTokens.has(token.toLowerCase())) anonReplace[token] = handle;
  }

  // The slug must not carry the name either: rebuild it from the handle when
  // the default (filename-derived) or a user slug contains a name token.
  const nameTokens = witnessName.toLowerCase().split(/\s+/).filter((t) => t.length >= 3);
  if (nameTokens.some((t) => slug.includes(t))) {
    const base = `${handle.toLowerCase()}-texts`;
    let candidate = base;
    let i = 2;
    while ((witnessConsent.threads || []).includes(candidate)) candidate = `${base}-${i++}`;
    if (args.slug) console.warn(`--slug "${args.slug}" contains the witness's name — using "${candidate}" instead`);
    slug = candidate;
  }
  console.log(`anonymize: ${handle} (${role}) — name tokens mapped: ${Object.keys(anonReplace).join(", ")}`);
}
console.log(`thread slug: "${slug}"`);

// ---- Parse the thread ----------------------------------------------------
const raw = (await readFile(path.isAbsolute(file) ? file : path.join(ROOT, file), "utf8")).replace(/\r\n/g, "\n").replace(/^﻿/, "");
let messages = []; // { from, text, at (string|null) }

// The header parenthetical carries the counterpart's identifier — a phone
// number OR an email/handle (e.g. "from Jane Doe (jdoe@example.com)"). Drop
// ANY parenthetical so no identifier is absorbed into the speaker name.
const imessageHeader = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})(?:\s+[+-]\d{4})?\s+(from|to)\s+(.+?)(?:\s+\([^)]*\))?\s+-\s+\w+/;
if (raw.trimStart().startsWith("[") || raw.trimStart().startsWith("{")) {
  const parsed = JSON.parse(raw);
  const list = Array.isArray(parsed) ? parsed : parsed.messages;
  if (!Array.isArray(list)) throw new Error("JSON thread must be an array (or {messages:[...]}) of {from,text,at?}");
  messages = list
    .filter((m) => m && typeof m.from === "string" && typeof m.text === "string" && m.text.trim())
    .map((m) => ({ from: m.from.trim(), text: m.text.trim(), at: typeof m.at === "string" ? m.at : null }));
} else if (raw.split("\n").some((l) => imessageHeader.test(l))) {
  // iMessage export blocks: dashed separators; each block is contact line,
  // UUID line, header line, blank, then the message text. Direction decides
  // the speaker: "from NAME" is the counterpart, "to NAME" is the subject.
  for (const block of raw.split(/^-{10,}\s*$/m)) {
    const lines = block.split("\n");
    const headerIdx = lines.findIndex((l) => imessageHeader.test(l));
    if (headerIdx < 0) continue;
    const m = lines[headerIdx].match(imessageHeader);
    const from = m[2] === "from" ? m[3].trim() : selfName;
    const text = lines
      .slice(headerIdx + 1)
      .join("\n")
      .trim();
    if (text) messages.push({ from, text, at: m[1] });
  }
} else {
  const whatsapp = /^(\d{1,2}\/\d{1,2}\/\d{2,4},? \d{1,2}:\d{2}(?::\d{2})?\s?[AP]?M?)\s?[-–]\s?([^:]{1,40}):\s?(.*)$/;
  const imessage = /^\[(\d{1,2}\/\d{1,2}\/\d{2,4},? \d{1,2}:\d{2}(?::\d{2})?\s?[AP]?M?)\]\s?([^:]{1,40}):\s?(.*)$/;
  const simple = /^([A-Za-z][\w .'-]{0,30}):\s?(.*)$/;
  const dateLine = /^[=\-#]{2,}\s*(.+?)\s*[=\-#]*$/;
  let currentDate = null;
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let m;
    if ((m = line.match(whatsapp)) || (m = line.match(imessage))) {
      messages.push({ from: m[2].trim(), text: m[3].trim(), at: m[1] });
    } else if ((m = line.match(dateLine)) && !line.includes(":")) {
      currentDate = m[1];
    } else if ((m = line.match(simple))) {
      messages.push({ from: m[1].trim(), text: m[2].trim(), at: currentDate });
    } else if (messages.length) {
      messages[messages.length - 1].text += "\n" + line.trim(); // continuation
    }
  }
}
if (!messages.length) throw new Error("no messages parsed — check the format against the header comment");

// ---- Scrub pass (at-rest sanitization, before anything is written) -------
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
let scrub = { replace: {}, strip: [] };
const scrubPath = path.join(ROOT, "data", "twins", twinId, "scrub.json");
try {
  const loaded = JSON.parse(await readFile(scrubPath, "utf8"));
  scrub.replace = loaded.replace && typeof loaded.replace === "object" ? loaded.replace : {};
  scrub.strip = Array.isArray(loaded.strip) ? loaded.strip.filter((t) => typeof t === "string" && t.trim()) : [];
} catch {
  console.log(`no scrub list at ${path.relative(ROOT, scrubPath)} — only built-in scrubs (phones, emails) will run;`);
  console.log(`create it as { "replace": { "Real Name": "Pseudonym" }, "strip": ["Workplace", "Address"] } to sanitize names and locations.`);
}
Object.assign(scrub.replace, anonReplace);
const scrubCounts = {};
const bump = (k, n) => { if (n) scrubCounts[k] = (scrubCounts[k] || 0) + n; };
// \b only exists next to a word character — a term starting or ending with
// punctuation (a URL fragment, a path) gets no boundary on that side.
const termRe = (term) => new RegExp(`${/^\w/.test(term) ? "\\b" : ""}${escapeRe(term)}${/\w$/.test(term) ? "\\b" : ""}`, "gi");
const scrubText = (text) => {
  let out = text;
  for (const [real, pseudo] of Object.entries(scrub.replace)) {
    const re = termRe(real);
    const n = (out.match(re) || []).length;
    out = out.replace(re, pseudo);
    bump(`replace ${real}→${pseudo}`, n);
  }
  for (const term of scrub.strip) {
    const re = termRe(term);
    const n = (out.match(re) || []).length;
    out = out.replace(re, "[redacted]");
    bump(`strip ${term}`, n);
  }
  const phoneRe = /(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
  bump("phone→[phone]", (out.match(phoneRe) || []).length);
  out = out.replace(phoneRe, "[phone]");
  const emailRe = /\b[\w.+-]+@[\w-]+\.[\w.]+\b/g;
  bump("email→[email]", (out.match(emailRe) || []).length);
  out = out.replace(emailRe, "[email]");
  return out;
};
messages = messages.map((m) => ({ ...m, text: scrubText(m.text), from: scrub.replace[m.from] || m.from }));
if (Object.keys(scrubCounts).length) {
  console.log("scrub pass:");
  for (const [rule, n] of Object.entries(scrubCounts)) console.log(`  ${rule}: ${n}`);
} else {
  console.log("scrub pass: nothing matched");
}

const speakers = [...new Set(messages.map((m) => m.from))];
const witnessLabel = anonymize ? handle : witnessName;
const known = new Set([selfName, witnessLabel]);
const thirdParties = speakers.filter((s) => !known.has(s));
console.log(`parsed ${messages.length} messages from ${speakers.length} speaker(s): ${speakers.join(", ")}`);
if (!speakers.includes(selfName)) throw new Error(`--self "${selfName}" never speaks in this thread`);
if (!speakers.includes(witnessLabel)) console.warn(`WARNING: the witness never speaks in this thread`);
if (thirdParties.length) console.warn(`THIRD PARTIES present (their words are NOT covered by this consent record — confirm or trim): ${thirdParties.join(", ")}`);

// ---- No-go filter --------------------------------------------------------
const noGoTerms = (witnessConsent.noGo || []).map((t) => (typeof t === "string" ? t : t.topic)).filter(Boolean);
if (noGoTerms.length) {
  const before = messages.length;
  const re = new RegExp(noGoTerms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i");
  messages = messages.filter((m) => !re.test(m.text));
  console.log(`no-go filter (${noGoTerms.join(", ")}): dropped ${before - messages.length} message(s)`);
}

// ---- Witness file (local-only, full labeled thread) ----------------------
const threadText = messages.map((m) => `${m.at ? `[${m.at}] ` : ""}${m.from}: ${m.text}`).join("\n");
const witnessFileDir = path.join(ROOT, "data", "twins", twinId, "witness");
await mkdir(witnessFileDir, { recursive: true });
const witnessFile = path.join(witnessFileDir, `texts-${slug}.md`);
const thirdPartyNote = thirdParties.length ? `\nTHIRD PARTIES PRESENT (${thirdParties.join(", ")}) — their lines are not covered by this consent record.` : "";
const header = anonymize
  ? `# Witness source: text thread "${slug}" — ${selfName} with ${handle} (LOCAL-ONLY, never committed, never sent to a non-local model)

Dialogue evidence for the ${twinId} twin: the subject in conversation (the register the
twin performs), interleaved with an independent eyewitness — ${handle}, ${role}. The
witness is ANONYMIZED: this thread grounds the subject's behavior with intimates of this
tier, NEVER any named relationship — no spec pass may cite it against a named stance.
Pseudonymization is not unlinkability: shared events remain a fingerprint to anyone who
knows the subject's life, so this file stays on this machine regardless. CAVEATS: texting
register is its own dialect (compression, in-jokes, shared context invisible to a
reader); silences between messages are not evasions; and the counterpart's words are
evidence ABOUT the subject, never own-words. Witness consent: on file, local.${thirdPartyNote}`
  : `# Witness source: text thread "${slug}" — ${selfName} with ${witnessName} (LOCAL-ONLY, never committed, never sent to a non-local model)

Dialogue evidence for the ${twinId} twin: the subject in conversation (the register the
twin performs), interleaved with an independent eyewitness — ${witnessName}'s reactions,
pushback, and call-outs. CAVEATS: texting register is its own dialect (compression,
in-jokes, shared context invisible to a reader); silences between messages are not
evasions; and the counterpart's words are evidence ABOUT the subject, never own-words.
Witness consent: data/twins/${twinId}/witnesses/${witnessSlug}.json.${thirdPartyNote}`;
await writeFile(witnessFile, `${header}\n\n${threadText}\n`, "utf8");
console.log(`witness file: ${path.relative(ROOT, witnessFile)} (${threadText.length} chars)`);

// ---- Journal entries: the subject's own message-runs ---------------------
let imported = 0;
const unmappedNameCandidates = new Set();
if (!args["no-journal"]) {
  // Group into runs: consecutive messages by the same speaker.
  const runs = [];
  for (const m of messages) {
    const last = runs[runs.length - 1];
    if (last && last.from === m.from) {
      last.texts.push(m.text);
    } else {
      runs.push({ from: m.from, texts: [m.text], at: m.at, prev: last || null });
    }
  }
  let selfRuns = runs.filter((r) => r.from === selfName && r.texts.join(" ").length >= minRun);
  if (selfRuns.length > maxEntries) {
    const stride = selfRuns.length / maxEntries;
    selfRuns = Array.from({ length: maxEntries }, (_, i) => selfRuns[Math.floor(i * stride)]);
    console.log(`sampling ${maxEntries} of the eligible runs`);
  }

  const held = await heldOutIds(twinId);
  for (const run of selfRuns) {
    const context = run.prev && run.prev.from !== selfName ? `${run.prev.from}: «${run.prev.texts.join(" / ").slice(0, 380)}»` : "(opening the exchange)";
    const question = `Text thread "${slug}"${run.at ? `, ${run.at}` : ""} — his own messages, in dialogue. Replying to — ${context}`.slice(0, 600);
    await addEntry(
      twinId,
      {
        promptId: "free:texts",
        question,
        transcript: run.texts.join("\n"),
        modality: "typed",
        tags: ["imported", "dialogue", "texts", slug],
      },
      held,
    );
    imported++;
  }
  console.log(`journal: ${imported} own-words dialogue entries (runs under ${minRun} chars skipped for the journal, kept in the witness file)`);

  // LOCAL-ONLY dialogue corpus. Text-thread entries are structurally dense
  // with third parties' names, places, and medical details — including
  // misspellings no enumerated scrub can catch — so the entry FILES are never
  // committed: the twin reads them locally, and only the index metadata
  // (id/date/counts, no text) goes to git. Regenerate the entries/.gitignore
  // from the index every import so it always lists exactly the dialogue files.
  await writeDialogueGitignore(twinId);

  // Alias-layer safety scan: name-shaped tokens in what we just wrote to the
  // journal that the dictionary does not map. Crude on purpose — a review
  // list, not a gate.
  try {
    const aliases = JSON.parse(await readFile(path.join(ROOT, "data", "twins", twinId, "aliases.json"), "utf8"));
    const mapped = new Set(
      [aliases.people, aliases.employers, aliases.places].flatMap((section) => (section ? Object.keys(section).concat(Object.values(section)) : [])).map((n) => n.toLowerCase()),
    );
    const journaled = selfRuns.map((r) => r.texts.join(" ")).join(" ");
    for (const token of journaled.match(/\b[A-Z][a-z]{2,15}\b/g) || []) {
      if (mapped.has(token.toLowerCase())) continue;
      if (["The", "And", "But", "This", "That", "What", "When", "Where", "Then", "There", "Here", "Just", "Not", "Yes", "You", "Your", "Okay", "Also", "Maybe", "Sounds", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].includes(token)) continue;
      unmappedNameCandidates.add(token);
    }
  } catch {
    console.warn("no alias dictionary found — skipping the name scan");
  }
  const journaledText = selfRuns.map((r) => r.texts.join(" ")).join(" ");
  const phoneHits = (journaledText.match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g) || []).length;
  if (phoneHits) console.warn(`PHONE NUMBERS in ${phoneHits} place(s) inside the new journal entries — edit or delete those entries before committing.`);
}

// ---- Record the thread on the consent record -----------------------------
if (!witnessConsent.threads.includes(slug)) witnessConsent.threads.push(slug);
witnessConsent.updatedAt = new Date().toISOString();
await writeFile(witnessConsentPath, JSON.stringify(witnessConsent, null, 2) + "\n", "utf8");

console.log("\n=== IMPORT COMPLETE ===");
console.log(`witness file (local-only): data/twins/${twinId}/witness/texts-${slug}.md`);
console.log(`journal entries (committed, alias-filtered): ${imported}`);
if (unmappedNameCandidates.size) {
  console.log(`\nALIAS REVIEW before committing — name-shaped tokens in the new journal entries`);
  console.log(`that data/twins/${twinId}/aliases.json does not map:`);
  console.log(`  ${[...unmappedNameCandidates].sort().join(", ")}`);
  console.log(`For people the twin should KNOW: add real->decoy mappings to aliases.json (then git add --renormalize).`);
  console.log(`For passing acquaintances/workplaces: add to data/twins/${twinId}/scrub.json and re-import.`);
}
console.log(`\nFrontier-seat rule stands: nothing imported here may reach a non-local model;`);
console.log(`a sanitize-before-frontier pass is a separate, explicit build if ever wanted.`);
