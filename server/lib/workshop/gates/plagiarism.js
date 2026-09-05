// Plagiarism gate (HARD FAIL). The measured failure mode of a local model
// asked for Shakespeare is recall-and-corrupt: in a human-run session the
// twin spliced the opening of "How weary, stale, flat and unprofitable"
// onto "To be, or not to be" with an invented middle. An n-gram check
// against the canon catches exactly that.
//
// Any 8-gram shared with the Complete Works fails the draft. The index is a
// hash set (FNV-1a, 32-bit) for memory, and every hash hit is verified
// against the real text before it is reported, so collisions cost time and
// never truth.
import { readFile } from "node:fs/promises";

const DEFAULT_N = 8;

export function normalise(text) {
  return String(text)
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h;
}

let cache = null;

/** Build (once per process) the canon's n-gram hash set. */
export async function loadCanonIndex(canonPath, n = DEFAULT_N) {
  if (cache && cache.n === n && cache.path === canonPath) return cache;
  const raw = await readFile(canonPath, "utf8");
  const words = normalise(raw).split(" ");
  const hashes = new Set();
  for (let i = 0; i + n <= words.length; i++) hashes.add(fnv1a(words.slice(i, i + n).join(" ")));
  cache = { n, path: canonPath, hashes, words, text: normalise(raw) };
  return cache;
}

/**
 * @returns {{pass: boolean, hits: Array<{ngram: string, at: number}>, longest: number}}
 * `longest` is the longest shared run found (reported even when passing, as a
 * quality statistic: a draft creeping toward the threshold is pastiche).
 */
export async function checkPlagiarism(draft, { canonPath, n = DEFAULT_N, allowlist = [] } = {}) {
  const index = await loadCanonIndex(canonPath, n);
  const allowed = new Set(allowlist.map((phrase) => normalise(phrase)));
  const words = normalise(draft).split(" ").filter(Boolean);
  const hits = [];
  const seen = new Set();
  for (let i = 0; i + n <= words.length; i++) {
    const gram = words.slice(i, i + n).join(" ");
    if (!index.hashes.has(fnv1a(gram))) continue;
    if (!index.text.includes(gram)) continue; // verify the hash hit
    if (allowed.has(gram)) continue;
    if (seen.has(gram)) continue;
    seen.add(gram);
    hits.push({ ngram: gram, at: i });
  }
  // longest shared run, for the statistic
  let longest = 0;
  for (let size = n; size >= 3 && longest === 0; size--) {
    for (let i = 0; i + size <= words.length; i++) {
      const gram = words.slice(i, i + size).join(" ");
      if (index.text.includes(gram)) { longest = Math.max(longest, size); break; }
    }
  }
  return { pass: hits.length === 0, hits, longest, n };
}
