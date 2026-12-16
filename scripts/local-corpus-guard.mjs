// Commit guard for in-copyright corpora that live in the repo tree but must
// never be committed (McLuhan twins; spec §2, E1). Three refusals:
//
//   1. PATH  — any staged path under a protected folder, even force-added.
//   2. TEXT  — any staged text file sharing an 8-gram with the local corpus.
//   3. MSG   — a commit message sharing an 8-gram with the local corpus.
//
// The 8-gram test is the workshop plagiarism gate's: the same normalisation
// (imported from server/lib/workshop/gates/plagiarism.js) and the same FNV-1a
// word hash with a rolling ×31 gram hash (mirrored here: that module does
// not export them, and its index is one canon file, not a folder of files).
// Every hash hit is verified against the corpus text before it counts.
//
// "Staged text" = the full index blob (`git show :path`) of every added,
// copied, modified, renamed or type-changed path, i.e. exactly what the
// commit will contain after clean filters. Blobs with a NUL byte in the
// first 8,000 bytes are binary and skipped (git's own heuristic).
//
// The corpus = text-bearing files under characters/mcluhan-*/ and
// resources/mcluhan-*/ on this machine: journal entry transcripts and
// questions, witness files, dossier quotes and passages, staged sources and
// witness parents. Never anything under a *-heldout folder: held-out files are
// never opened by a build tool; the path refusal alone protects them. Spec
// files written by hand (anchor, psyche, prompt, manifest, claims, consent,
// folds) are not corpus and are not read. With no corpus on the machine the
// text checks pass vacuously (said on stderr); the path check always runs.
//
// FALSE POSITIVES: McLuhan quotes Shakespeare, Joyce, the King James Bible
// and others that other twins legitimately commit. A refusal names the
// staged file and line to look at; it never prints the matching words. There
// is no bypass switch.
//
//   node scripts/local-corpus-guard.mjs --pre-commit        (pre-commit hook)
//   node scripts/local-corpus-guard.mjs --commit-msg <file> (commit-msg hook)
//   node scripts/local-corpus-guard.mjs --install           (writes the hooks)
//
// The shingle index is cached under data/local-corpus-guard/ (git-ignored),
// keyed on every corpus file's path, size and mtime. It holds hashes only.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalise } from "../server/lib/workshop/gates/plagiarism.js";

export const N = 8;
export const PROTECTED = [
  "characters/mcluhan-1969/",
  "characters/mcluhan-1979/",
  "resources/mcluhan-1969/",
  "resources/mcluhan-1969-heldout/",
  "resources/mcluhan-1979/",
  "resources/mcluhan-1979-heldout/",
];
const CORPUS_PARENTS = ["characters", "resources"];
const CORPUS_DIR = /^mcluhan-/i;
const HELDOUT = /heldout/i;
const TEXT_EXT = new Set([".txt", ".md", ".json", ".jsonl", ".srt", ".vtt"]);
const SKIP_NAMES = new Set(["routing.json", "readme.md", "manifest.md", "manifest.json"]);
// Keys whose string values are corpus text inside JSON files.
const TEXT_KEYS = new Set(["transcript", "originaltranscript", "question", "text", "body", "quote", "quotes", "passage", "ownwords", "rejectedquotes"]);
const CACHE_VERSION = 1;

// ---------------------------------------------------------------- hashing
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h;
}

/** Hashes of every n-gram of a word list (rolling, as the plagiarism gate). */
export function gramHashes(words, n = N) {
  const count = Math.max(0, words.length - n + 1);
  const out = new Uint32Array(count);
  const wh = words.map(fnv1a);
  for (let i = 0; i < count; i++) {
    let h = 0;
    for (let k = 0; k < n; k++) h = (Math.imul(h, 31) + wh[i + k]) >>> 0;
    out[i] = h;
  }
  return out;
}

function sortedContains(sorted, value) {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = sorted[mid];
    if (v === value) return true;
    if (v < value) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

// ---------------------------------------------------------------- git
export function repoRoot(cwd = process.cwd()) {
  return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" }).trim();
}

function git(root, args, opts = {}) {
  return execFileSync("git", args, { cwd: root, maxBuffer: 256 * 1024 * 1024, ...opts });
}

export function isProtected(file) {
  const p = String(file).replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
  return PROTECTED.some((prefix) => p.startsWith(prefix));
}

function stagedPaths(root) {
  return git(root, ["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMRT"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
}

// ---------------------------------------------------------------- corpus
async function walk(dir, out) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === ".git" || HELDOUT.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
}

/** Which corpus files exist, and how each is read ("text" | "json"). */
export async function corpusFiles(root) {
  const files = [];
  for (const parent of CORPUS_PARENTS) {
    let dirs = [];
    try {
      dirs = await readdir(path.join(root, parent), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of dirs) {
      if (!d.isDirectory() || !CORPUS_DIR.test(d.name) || HELDOUT.test(d.name)) continue;
      const base = path.join(root, parent, d.name);
      const found = [];
      if (parent === "characters") {
        // Corpus only: the journal, the witness pile, the dossier.
        await walk(path.join(base, "journal", "entries"), found);
        await walk(path.join(base, "witness"), found);
        if (existsSync(path.join(base, "dossier.json"))) found.push(path.join(base, "dossier.json"));
      } else {
        await walk(base, found);
      }
      for (const file of found) {
        const ext = path.extname(file).toLowerCase();
        if (!TEXT_EXT.has(ext) || SKIP_NAMES.has(path.basename(file).toLowerCase())) continue;
        files.push({ file, kind: ext === ".json" || ext === ".jsonl" ? "json" : "text" });
      }
    }
  }
  return files.sort((a, b) => a.file.localeCompare(b.file));
}

function collectStrings(value, out, keyed = false) {
  if (typeof value === "string") {
    if (keyed) out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out, keyed);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) collectStrings(child, out, keyed || TEXT_KEYS.has(key.toLowerCase()));
  }
}

/** Each corpus file as a list of normalised text units (no gram spans units). */
async function readUnits(entry) {
  const raw = await readFile(entry.file, "utf8");
  if (entry.kind === "text") return [normalise(raw)];
  const strings = [];
  const parse = (text) => {
    try {
      collectStrings(JSON.parse(text), strings);
    } catch {
      /* not JSON: ignore */
    }
  };
  if (entry.file.toLowerCase().endsWith(".jsonl")) for (const line of raw.split("\n")) line.trim() && parse(line);
  else parse(raw);
  return strings.map(normalise).filter(Boolean);
}

async function corpusKey(files) {
  const h = createHash("sha256");
  h.update(`v${CACHE_VERSION} n${N}\n`);
  for (const { file } of files) {
    const s = await stat(file);
    h.update(`${file}\t${s.size}\t${s.mtimeMs}\n`);
  }
  return h.digest("hex");
}

/** Sorted 8-gram hashes of the whole corpus, cached under data/. */
export async function loadCorpusIndex(root) {
  const files = await corpusFiles(root);
  if (!files.length) return null;
  const key = await corpusKey(files);
  const cacheDir = path.join(root, "data", "local-corpus-guard");
  const binPath = path.join(cacheDir, "index.bin");
  const keyPath = path.join(cacheDir, "index.key");
  try {
    if ((await readFile(keyPath, "utf8")).trim() === key) {
      const buf = await readFile(binPath);
      return { files, hashes: new Uint32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4), cached: true };
    }
  } catch {
    /* no cache yet */
  }
  const parts = [];
  let total = 0;
  for (const entry of files) {
    for (const unit of await readUnits(entry)) {
      const g = gramHashes(unit.split(" ").filter(Boolean));
      parts.push(g);
      total += g.length;
    }
  }
  const hashes = new Uint32Array(total);
  let at = 0;
  for (const g of parts) {
    hashes.set(g, at);
    at += g.length;
  }
  hashes.sort();
  try {
    await mkdir(cacheDir, { recursive: true });
    await writeFile(binPath, Buffer.from(hashes.buffer, hashes.byteOffset, hashes.byteLength));
    await writeFile(keyPath, key + "\n", "utf8");
  } catch {
    /* cache is an optimisation only */
  }
  return { files, hashes, cached: false };
}

/** Exact verification of candidate grams against the corpus text (rare path). */
async function verifier(index) {
  let units = null;
  return async (gram) => {
    if (!units) {
      units = [];
      for (const entry of index.files) for (const unit of await readUnits(entry)) units.push(` ${unit} `);
    }
    const needle = ` ${gram} `;
    return units.some((u) => u.includes(needle));
  };
}

/**
 * Lines of `text` that start a gram shared with the corpus.
 * Returns { count, lines: [lineNumber, ...] } — never the words themselves.
 */
export async function sharedGramLines(text, index, verify) {
  const words = [];
  const lineOf = [];
  String(text).split("\n").forEach((line, i) => {
    for (const w of normalise(line).split(" ")) {
      if (!w) continue;
      words.push(w);
      lineOf.push(i + 1);
    }
  });
  const grams = gramHashes(words);
  let count = 0;
  const lines = new Set();
  for (let i = 0; i < grams.length; i++) {
    if (!sortedContains(index.hashes, grams[i])) continue;
    if (!(await verify(words.slice(i, i + N).join(" ")))) continue; // hash collision
    count++;
    lines.add(lineOf[i]);
  }
  return { count, lines: [...lines].sort((a, b) => a - b) };
}

function isBinary(buf) {
  return buf.subarray(0, 8000).includes(0);
}

function report(lines, label) {
  const shown = lines.slice(0, 20).join(", ");
  return `${label} line${lines.length === 1 ? "" : "s"} ${shown}${lines.length > 20 ? `, … (${lines.length} lines)` : ""}`;
}

// ---------------------------------------------------------------- modes
async function preCommit(root) {
  let failures = 0;
  const staged = stagedPaths(root);
  for (const file of staged) {
    if (!isProtected(file)) continue;
    failures++;
    console.error(`local-corpus guard: ${file} is under a protected in-copyright folder and may never be committed. Unstage it: git rm --cached -- "${file}"`);
  }
  const index = await loadCorpusIndex(root);
  if (!index) {
    console.error("local-corpus guard: no local corpus on this machine; 8-gram check passes vacuously (path check ran).");
    return failures;
  }
  const verify = await verifier(index);
  for (const file of staged) {
    if (isProtected(file)) continue;
    let buf;
    try {
      buf = git(root, ["show", `:${file}`]);
    } catch {
      continue; // e.g. a submodule entry
    }
    if (isBinary(buf)) continue;
    const { count, lines } = await sharedGramLines(buf.toString("utf8"), index, verify);
    if (!count) continue;
    failures++;
    console.error(`local-corpus guard: staged ${file} shares ${count} ${N}-gram${count === 1 ? "" : "s"} with the local in-copyright corpus at ${report(lines, "")}. Look at those lines (a quotation McLuhan shares with another author can trip this); remove or rephrase them, then stage again.`);
  }
  return failures;
}

async function commitMsg(root, msgFile) {
  if (!msgFile) {
    console.error("local-corpus guard: --commit-msg needs the message file path");
    return 1;
  }
  const index = await loadCorpusIndex(root);
  if (!index) {
    console.error("local-corpus guard: no local corpus on this machine; commit-message check passes vacuously.");
    return 0;
  }
  const text = await readFile(path.resolve(root, msgFile), "utf8");
  const { count, lines } = await sharedGramLines(text, index, await verifier(index));
  if (!count) return 0;
  console.error(`local-corpus guard: the commit message shares ${count} ${N}-gram${count === 1 ? "" : "s"} with the local in-copyright corpus at ${report(lines, "message")}. Rewrite it with titles, IDs and numbers only.`);
  return 1;
}

const HOOK_MARK = "# local-corpus-guard";
// Fails closed on the path check even where the script is absent (another
// branch, an old checkout): a protected path is refused by the shell alone.
const PRE_COMMIT_BLOCK = `${HOOK_MARK} (installed by scripts/local-corpus-guard.mjs --install)
if [ -f scripts/local-corpus-guard.mjs ]; then
  node scripts/local-corpus-guard.mjs --pre-commit || exit 1
elif git diff --cached --name-only --diff-filter=ACMRT | grep -iqE '^(characters/mcluhan-19(69|79)|resources/mcluhan-19(69|79)(-heldout)?)/'; then
  echo "local-corpus guard: a protected in-copyright path is staged; refusing." >&2
  exit 1
fi
`;
const COMMIT_MSG_BLOCK = `${HOOK_MARK} (installed by scripts/local-corpus-guard.mjs --install)
if [ -f scripts/local-corpus-guard.mjs ]; then
  node scripts/local-corpus-guard.mjs --commit-msg "$1" || exit 1
fi
`;

async function installHook(file, block) {
  let current = "";
  try {
    current = await readFile(file, "utf8");
  } catch {
    /* new hook */
  }
  if (current.includes(HOOK_MARK)) return "already installed";
  const next = current.trim() ? `${current.replace(/\s*$/, "\n")}${block}` : `#!/bin/sh\n${block}`;
  await writeFile(file, next, { encoding: "utf8", mode: 0o755 });
  return current.trim() ? "extended" : "created";
}

async function install(root) {
  const hooksDir = path.resolve(root, git(root, ["rev-parse", "--git-path", "hooks"], { encoding: "utf8" }).trim());
  await mkdir(hooksDir, { recursive: true });
  const pre = await installHook(path.join(hooksDir, "pre-commit"), PRE_COMMIT_BLOCK);
  const msg = await installHook(path.join(hooksDir, "commit-msg"), COMMIT_MSG_BLOCK);
  console.log(`pre-commit: ${pre}; commit-msg: ${msg} (${path.relative(root, hooksDir) || hooksDir})`);
  return 0;
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const mode = process.argv[2] || "--pre-commit";
  const root = repoRoot();
  let code;
  if (mode === "--install") code = await install(root);
  else if (mode === "--commit-msg") code = await commitMsg(root, process.argv[3]);
  else if (mode === "--pre-commit") code = (await preCommit(root)) ? 1 : 0;
  else {
    console.error(`unknown mode ${mode}`);
    code = 2;
  }
  process.exit(code);
}
