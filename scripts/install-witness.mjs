// Install prepared witness files into a twin's witness pile (McLuhan spec §6).
//
// The candidates were prepared in the research vault, each with a header the
// vault's agent wrote (title line, provenance, a bracketed DRAFT caveat for the
// owner to edit, a bracketed end-of-caveat line) and then the source's body,
// copied there by script. This installer:
//
//   - copies the BODY byte for byte (everything after the end-of-caveat line);
//   - in the HEADER only, turns the DRAFT caveat into an accepted one: the
//     opening caveat line loses its DRAFT marker and its brackets and carries
//     the note "caveat accepted by the owner <date>"; the end-of-caveat line
//     loses its brackets (the repo's witness headers use none) and keeps its
//     wording; the caveat's own wording is untouched;
//   - refuses any file that is not a plain *.md name inside the candidate
//     folder, any file whose header does not have exactly one DRAFT caveat
//     line and one end-of-caveat line, and any target folder that git does
//     not ignore;
//   - writes an install record (hashes, bytes, characters) OUTSIDE the
//     witness folder, because the seats read every file in that folder
//     (witness-interrogator.mjs / witness-critic.mjs: readdir, no extension
//     filter), so a JSON record there would be read as a witness.
//
// It never prints or logs any text of a witness file.
//
//   node scripts/install-witness.mjs --twin <twin-id> --vault "<vault>" \
//     --files <name-1>.md,<name-2>.md [--candidates <dir>] [--accepted 2026-12-15]
//     [--record data/eval/<twin>/witness-install.json] [--dry] [--force]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// The vault's header lines. The opening line must match exactly; the end line
// keeps whatever wording follows "END OF CAVEAT".
const DRAFT_LINE = /^\[CAVEAT — DRAFT — for the project lead to edit\](?=\r?$)/gm;
const END_LINE = /^\[(END OF CAVEAT\b[^\]\r\n]*)\](?=\r?$)/gm;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;

export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
export const codePoints = (s) => [...s].length;

/**
 * Split a candidate file into header and body at the end-of-caveat line.
 * The body starts at the first byte after that line's newline.
 */
export function splitWitness(buf) {
  const text = buf.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(buf)) throw new Error("not valid UTF-8 (would not round-trip)");
  const ends = [...text.matchAll(END_LINE)];
  if (ends.length !== 1) throw new Error(`expected exactly one end-of-caveat line, found ${ends.length}`);
  const nl = text.indexOf("\n", ends[0].index);
  if (nl < 0) throw new Error("end-of-caveat line has no newline after it");
  const header = text.slice(0, nl + 1);
  const headerBytes = Buffer.byteLength(header, "utf8");
  return { header, body: buf.subarray(headerBytes) };
}

/** The header edit: DRAFT marker and brackets off, the acceptance note on. */
export function acceptHeader(header, acceptedOn) {
  const drafts = [...header.matchAll(DRAFT_LINE)];
  if (drafts.length !== 1) throw new Error(`expected exactly one DRAFT caveat line in the header, found ${drafts.length}`);
  let out = header.replace(DRAFT_LINE, `CAVEAT — caveat accepted by the owner ${acceptedOn}`);
  out = out.replace(END_LINE, "$1");
  if (/\bDRAFT\b/.test(out)) throw new Error("a DRAFT marker remains in the header after the edit");
  return out;
}

/** Resolve a requested name inside the candidate folder, or throw. */
export function resolveCandidate(candidatesDir, name) {
  if (typeof name !== "string" || !SAFE_NAME.test(name)) throw new Error(`refused: "${name}" is not a plain .md file name`);
  const dir = realpathSync(candidatesDir);
  const file = path.join(dir, name);
  if (!existsSync(file)) throw new Error(`refused: ${name} is not in the candidate folder`);
  const real = realpathSync(file);
  if (path.dirname(real) !== dir) throw new Error(`refused: ${name} resolves outside the candidate folder`);
  return real;
}

/** Transform one candidate; returns the installed bytes and the record row. */
export function transformWitness(srcBuf, acceptedOn) {
  const { header, body } = splitWitness(srcBuf);
  const newHeader = acceptHeader(header, acceptedOn);
  const headerBuf = Buffer.from(newHeader, "utf8");
  const out = Buffer.concat([headerBuf, body]);
  // Re-read the installed bytes: the accepted end-of-caveat line must be the
  // last header line, and what follows it is the body.
  const outText = out.toString("utf8");
  const endAccepted = [...outText.matchAll(/^END OF CAVEAT\b[^\r\n]*\r?\n/gm)];
  if (endAccepted.length !== 1) throw new Error("installed header does not carry exactly one end-of-caveat line");
  const afterStart = Buffer.byteLength(outText.slice(0, endAccepted[0].index + endAccepted[0][0].length), "utf8");
  if (afterStart !== headerBuf.length) throw new Error("installed header boundary moved");
  const after = { body: out.subarray(afterStart) };
  const bodyBefore = sha256(body);
  const bodyAfter = sha256(after.body);
  if (bodyBefore !== bodyAfter) throw new Error("body changed in transformation");
  const srcText = srcBuf.toString("utf8");
  return {
    out,
    record: {
      sourceSha256: sha256(srcBuf),
      installedSha256: sha256(out),
      bodySha256Before: bodyBefore,
      bodySha256After: bodyAfter,
      bodyEqual: bodyBefore === bodyAfter,
      bodyBytes: body.length,
      sourceBytes: srcBuf.length,
      installedBytes: out.length,
      // "characters" as the seats count them: a JS string's length after
      // readFile(…, "utf8") (UTF-16 code units; a BOM counts as one).
      sourceChars: srcText.length,
      installedChars: outText.length,
      installedCodePoints: codePoints(outText),
      headerBytesBefore: srcBuf.length - body.length,
      headerBytesAfter: out.length - after.body.length,
      bom: srcBuf[0] === 0xef && srcBuf[1] === 0xbb && srcBuf[2] === 0xbf,
      crlf: srcText.includes("\r\n"),
    },
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) args[key] = true;
    else { args[key] = next; i++; }
  }
  return args;
}

function assertIgnored(repoRoot, rel) {
  try {
    execFileSync("git", ["check-ignore", "-q", rel], { cwd: repoRoot, stdio: "ignore" });
  } catch {
    throw new Error(`refused: ${rel} is not ignored by git; a witness pile in copyright must never be committable`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const twin = args.twin;
  const vault = args.vault;
  if (!twin || !/^[a-z0-9][a-z0-9-]*$/.test(twin) || (!vault && !args.candidates) || !args.files) {
    console.error("usage: install-witness.mjs --twin <id> --vault <vault> --files a.md,b.md [--candidates <dir>] [--accepted YYYY-MM-DD] [--record <path>] [--dry] [--force]");
    process.exit(2);
  }
  const acceptedOn = typeof args.accepted === "string" ? args.accepted : "2026-12-15";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(acceptedOn)) throw new Error("--accepted must be YYYY-MM-DD");
  const peak = twin.replace(/^[a-z]+-/, "peak-"); // mcluhan-1969 → peak-1969
  const candidates = typeof args.candidates === "string" ? args.candidates : path.join(vault, "_research", "prepared", peak, "witness");
  const names = String(args.files).split(/[,\s]+/).filter(Boolean);
  if (new Set(names).size !== names.length) throw new Error("duplicate file in --files");

  const targetRel = path.posix.join("characters", twin, "witness");
  assertIgnored(ROOT, `characters/${twin}/`);
  assertIgnored(ROOT, `${targetRel}/probe.md`);
  const targetDir = path.join(ROOT, "characters", twin, "witness");
  const recordPath = path.resolve(ROOT, typeof args.record === "string" ? args.record : path.join("data", "eval", twin, "witness-install.json"));
  if (recordPath.startsWith(targetDir + path.sep)) throw new Error("refused: the install record may not live in the witness folder (the seats read every file there)");

  const rows = [];
  for (const name of names) {
    const src = resolveCandidate(candidates, name);
    const srcBuf = await readFile(src);
    const { out, record } = transformWitness(srcBuf, acceptedOn);
    const dest = path.join(targetDir, name);
    if (existsSync(dest) && !args.force) {
      const existing = await readFile(dest);
      if (!existing.equals(out)) throw new Error(`refused: ${dest} exists with different content (use --force)`);
    }
    rows.push({ file: name, source: path.relative(vault || candidates, src).split(path.sep).join("/"), ...record,
      headerEdit: `opening caveat line: DRAFT marker and brackets removed, note "caveat accepted by the owner ${acceptedOn}" added; end-of-caveat line: brackets removed, wording kept; caveat wording unchanged` });
    if (!args.dry) {
      await mkdir(targetDir, { recursive: true });
      await writeFile(dest, out);
      const check = await readFile(dest);
      if (sha256(check) !== record.installedSha256) throw new Error(`write check failed for ${name}`);
    }
    console.log(`${args.dry ? "would install" : "installed"} ${name}: ${record.installedChars} chars, ${record.installedBytes} bytes, body ${record.bodyEqual ? "unchanged" : "CHANGED"} (sha256 ${record.bodySha256After.slice(0, 12)}…)`);
  }
  if (!args.dry) {
    await mkdir(path.dirname(recordPath), { recursive: true });
    await writeFile(recordPath, JSON.stringify({ at: new Date().toISOString(), twin, candidates: candidates.split(path.sep).join("/"), acceptedOn, files: rows }, null, 2) + "\n", "utf8");
    console.log(`record: ${path.relative(ROOT, recordPath).split(path.sep).join("/")}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
