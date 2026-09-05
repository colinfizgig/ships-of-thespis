// Plagiarism gate (HARD FAIL). The measured failure mode of a local model
// asked for Shakespeare is recall-and-corrupt: in a human-run session the
// twin spliced the opening of "How weary, stale, flat and unprofitable"
// onto "To be, or not to be" with an invented middle. An n-gram check
// against the canon catches exactly that.
//
// Any 8-gram shared with the Complete Works fails the draft; the longest
// shared run (down to 3 words) is reported as a statistic even when passing.
//
// PERFORMANCE: the first version computed the longest run with ~1,200
// `String.includes` scans of the 5.6MB canon per size — 3.4 seconds per
// draft, a minute of pure gate time per act. The index is now sorted
// Uint32Arrays of rolling gram hashes for every size 3..8 (~22MB, built once
// per process), so membership is a binary search and `includes` runs only to
// verify the rare hash hit before it is reported.
import { readFile } from "node:fs/promises";

const DEFAULT_N = 8;
const MIN_RUN = 3;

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

/** Rolling gram hashes: H(i, size) = H(i, size-1) * 31 + wordHash[i + size - 1],
 * so every size from MIN_RUN to n comes out of one pass over the words. */
function gramHashes(wordHashes, size, previous) {
  const count = Math.max(0, wordHashes.length - size + 1);
  const out = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const base = size === 1 ? 0 : previous[i];
    out[i] = (Math.imul(base, 31) + wordHashes[i + size - 1]) >>> 0;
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

let cache = null;

/** Build (once per process) sorted hash arrays for every gram size 3..n. */
export async function loadCanonIndex(canonPath, n = DEFAULT_N) {
  if (cache && cache.n === n && cache.path === canonPath) return cache;
  const raw = await readFile(canonPath, "utf8");
  const text = normalise(raw);
  const words = text.split(" ");
  const wordHashes = new Uint32Array(words.length);
  for (let i = 0; i < words.length; i++) wordHashes[i] = fnv1a(words[i]);
  const bySize = new Map();
  let rolling = gramHashes(wordHashes, 1);
  for (let size = 2; size <= n; size++) {
    rolling = gramHashes(wordHashes, size, rolling);
    if (size >= MIN_RUN) bySize.set(size, rolling.slice().sort());
  }
  cache = { n, path: canonPath, bySize, text };
  return cache;
}

/** Hashes for every gram of `size` in the draft, plus the word list. */
function draftHashes(words, size, previous, wordHashes) {
  return gramHashes(wordHashes, size, previous);
}

/**
 * @returns {{pass: boolean, hits: Array<{ngram: string, at: number}>, longest: number, n: number}}
 * `longest` is the longest shared run found (reported even when passing, as a
 * quality statistic: a draft creeping toward the threshold is pastiche).
 */
export async function checkPlagiarism(draft, { canonPath, n = DEFAULT_N, allowlist = [] } = {}) {
  const index = await loadCanonIndex(canonPath, n);
  const allowed = new Set(allowlist.map((phrase) => normalise(phrase)));
  const words = normalise(draft).split(" ").filter(Boolean);
  const wordHashes = new Uint32Array(words.length);
  for (let i = 0; i < words.length; i++) wordHashes[i] = fnv1a(words[i]);

  // One rolling pass gives the draft's hashes at every size.
  const perSize = new Map();
  let rolling = gramHashes(wordHashes, 1);
  for (let size = 2; size <= n; size++) {
    rolling = gramHashes(wordHashes, size, rolling);
    if (size >= MIN_RUN) perSize.set(size, rolling);
  }

  // The gate: verified n-gram hits.
  const hits = [];
  const seen = new Set();
  const gateHashes = perSize.get(n) || new Uint32Array(0);
  const gateIndex = index.bySize.get(n);
  for (let i = 0; i < gateHashes.length; i++) {
    if (!sortedContains(gateIndex, gateHashes[i])) continue;
    const gram = words.slice(i, i + n).join(" ");
    if (!index.text.includes(gram)) continue; // hash collision
    if (allowed.has(gram) || seen.has(gram)) continue;
    seen.add(gram);
    hits.push({ ngram: gram, at: i });
  }

  // The statistic: longest verified shared run, largest size first.
  let longest = 0;
  for (let size = n; size >= MIN_RUN && longest === 0; size--) {
    const hashes = perSize.get(size);
    const canon = index.bySize.get(size);
    if (!hashes || !canon) continue;
    for (let i = 0; i < hashes.length; i++) {
      if (!sortedContains(canon, hashes[i])) continue;
      if (index.text.includes(words.slice(i, i + size).join(" "))) { longest = size; break; }
    }
  }
  return { pass: hits.length === 0, hits, longest, n };
}
