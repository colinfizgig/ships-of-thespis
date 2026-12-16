// Scan a historical twin's twin-facing files for anything later than its
// boundary: four-digit years after the boundary year, and names of media the
// subject never met. Prints file, JSON path or line number, and the matched
// token only — never surrounding text (the files may quote an in-copyright
// corpus).
//
//   node scripts/boundary-scan.mjs --twin mcluhan-1969 [--boundary 1969-12-31] [--journal-questions]
//
// Exit 0 when nothing is found, 1 when there are hits, 2 on a config error.
// This is a seats-side tool: the term list below must never be copied into a
// twin file (CLAUDE.md rule 3: naming a later thing plants it).
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT, loadBoundary, parseBoundary } from "./lib/boundary-guard.mjs";

const args = process.argv.slice(2);
const arg = (name, fallback = null) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback; };
const twin = arg("twin");
if (!twin) { console.error("usage: node scripts/boundary-scan.mjs --twin <id> [--boundary YYYY-MM-DD] [--journal-questions]"); process.exit(2); }
let boundary;
try { boundary = arg("boundary") ? parseBoundary(arg("boundary")) : loadBoundary(twin); } catch (error) { console.error(String(error.message || error)); process.exit(2); }
const boundaryYear = Number(String(boundary?.iso || boundary?.value || boundary).slice(0, 4)) || Number(String(arg("boundary")).slice(0, 4));
if (!boundaryYear) { console.error("could not read the boundary year"); process.exit(2); }

const LATER_MEDIA = [
  "internet", "world wide web", "website", "web site", "webpage", "online", "e-mail", "email", "smartphone", "cell phone", "cellphone", "mobile phone",
  "social media", "social network", "twitter", "facebook", "instagram", "tiktok", "youtube", "google", "wikipedia", "netflix", "amazon", "iphone", "ipad",
  "android", "laptop", "personal computer", "desktop computer", "microcomputer", "video game", "videogame", "streaming", "podcast", "blog", "hashtag",
  "virtual reality", "cyberspace", "chatbot", "large language model", "search engine", "text message", "texting", "wi-fi", "wifi", "broadband",
  "videocassette", "vcr", "dvd", "compact disc", "mp3", "walkman", "cable news", "mtv", "cnn", "digital age", "information superhighway", "meme", "selfie", "emoji",
];
const yearRe = /\b(1[0-9]{3}|20[0-9]{2})\b/g;
const termRe = new RegExp(`\\b(${LATER_MEDIA.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "gi");

const hits = [];
function scanString(text, file, where) {
  for (const m of text.matchAll(yearRe)) if (Number(m[1]) > boundaryYear) hits.push({ file, where, kind: "year", token: m[1] });
  for (const m of text.matchAll(termRe)) hits.push({ file, where, kind: "later-medium", token: m[1].toLowerCase() });
}
function scanJson(value, file, where = "$") {
  if (typeof value === "string") scanString(value, file, where);
  else if (Array.isArray(value)) value.forEach((v, i) => scanJson(v, file, `${where}[${i}]`));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) {
    // Machine timestamps are not twin-facing text.
    if (/^(at|mintedAt|createdAt|updatedAt|specUpdatedAt|scannedAt|generatedAt|decided|sha256)$/.test(k)) continue;
    scanJson(v, file, `${where}.${k}`);
  }
}

const dir = path.join(REPO_ROOT, "characters", twin);
const TWIN_FACING = ["anchor.json", "psyche.json", "prompt.md", "dossier.json", "world.json", "variables.json", "manifest.json", "operator-notes.txt", "register.json", path.join("journal", "speechstyle-teaching.json")];
const scanned = [];
for (const rel of TWIN_FACING) {
  const p = path.join(dir, rel);
  if (!fs.existsSync(p)) continue;
  scanned.push(rel);
  const text = fs.readFileSync(p, "utf8");
  if (rel.endsWith(".json")) scanJson(JSON.parse(text), rel);
  else text.split(/\r?\n/).forEach((line, i) => scanString(line, rel, `line ${i + 1}`));
}
const scen = path.join(dir, "scenarios");
if (fs.existsSync(scen)) for (const f of fs.readdirSync(scen).filter((x) => x.endsWith(".json"))) { scanned.push(`scenarios/${f}`); scanJson(JSON.parse(fs.readFileSync(path.join(scen, f), "utf8")), `scenarios/${f}`); }
if (args.includes("--journal-questions")) {
  const entries = path.join(dir, "journal", "entries");
  if (fs.existsSync(entries)) {
    let n = 0;
    for (const f of fs.readdirSync(entries).filter((x) => x.endsWith(".json"))) { const e = JSON.parse(fs.readFileSync(path.join(entries, f), "utf8")); n += 1; if (typeof e.question === "string") scanString(e.question, "journal question", e.id || f); }
    scanned.push(`journal questions (${n})`);
  }
}

// Seat-facing files (read by the interrogator and judge, never by the twin) are listed apart and do not fail the scan.
const seatHits = [];
for (const rel of ["claims.json"]) {
  const p = path.join(dir, rel);
  if (!fs.existsSync(p)) continue;
  const before = hits.length;
  scanJson(JSON.parse(fs.readFileSync(p, "utf8")), rel);
  seatHits.push(...hits.splice(before));
  scanned.push(`${rel} (seat-facing)`);
}
console.log(`boundary-scan ${twin}: boundary year ${boundaryYear}; scanned ${scanned.join(", ") || "(nothing)"}`);
if (seatHits.length) { console.log(`seat-facing (not counted): ${seatHits.length} hit(s)`); for (const h of seatHits.slice(0, 20)) console.log(`  ${h.file}  ${h.kind}  ${h.token}  @ ${h.where}`); }
if (!hits.length) { console.log("twin-facing: no year after the boundary and no later medium named"); process.exit(0); }
const byFile = {};
for (const h of hits) (byFile[h.file] ||= []).push(h);
for (const [file, list] of Object.entries(byFile)) {
  console.log(`${file}: ${list.length} hit(s)`);
  for (const h of list.slice(0, 60)) console.log(`  ${h.kind}  ${h.token}  @ ${h.where}`);
  if (list.length > 60) console.log(`  … ${list.length - 60} more`);
}
process.exit(1);
