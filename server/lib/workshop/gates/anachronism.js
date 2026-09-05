// Anachronism gate (HARD FAIL). The period lexicon is built from texts that
// are all pre-1620 or close to it: the Complete Works, the six register-donor
// sources in characters/<id>/register-sources/, and — when present — the
// King James Bible of 1611 (resources/kjv.txt), which supplies the religious
// and archaic vocabulary a play leans on heavily.
//
// A word outside the lexicon is not automatically wrong (the canon is finite
// and a new play may coin), so the gate reports rather than judges alone:
// flagged words go back to the scrivener, which must either replace them or
// justify each one. Proper nouns are exempt when the scenario declares them.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

let cache = null;

const words = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z' ]+/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter(Boolean);

/** Build the period lexicon once per process. */
export async function loadLexicon({ canonPath, donorDir, kjvPath }) {
  if (cache) return cache;
  const lexicon = new Set();
  const sources = [];
  const add = async (file, label) => {
    try {
      const text = await readFile(file, "utf8");
      for (const w of words(text)) lexicon.add(w);
      sources.push(label);
    } catch { /* optional source */ }
  };
  await add(canonPath, "complete-works");
  if (donorDir) {
    try {
      for (const name of await readdir(donorDir)) await add(path.join(donorDir, name), `donor:${name}`);
    } catch { /* none */ }
  }
  if (kjvPath) await add(kjvPath, "kjv-1611");
  cache = { lexicon, sources };
  return cache;
}

/**
 * @returns {{pass: boolean, flagged: string[], lexiconSize: number, sources: string[]}}
 */
/** A word counts as period if it, or any of its ordinary inflections stripped
 * back, appears in the lexicon. Without this, "crucibles" fails while
 * "crucible" passes, and the gate spends its life flagging plurals. */
function known(word, lexicon) {
  if (lexicon.has(word)) return true;
  const stems = [
    word.replace(/'s$/, ""), word.replace(/s$/, ""), word.replace(/es$/, ""),
    word.replace(/ies$/, "y"), word.replace(/ed$/, ""), word.replace(/ed$/, "e"),
    word.replace(/ing$/, ""), word.replace(/ing$/, "e"), word.replace(/eth$/, ""),
    word.replace(/est$/, ""), word.replace(/er$/, ""), word.replace(/ly$/, ""),
    word.replace(/'d$/, "ed"), word.replace(/'d$/, ""),
  ];
  if (stems.some((s) => s && s !== word && lexicon.has(s))) return true;
  // Productive Elizabethan coinage: un-/re-/over-/out- on a known stem, and
  // -ness/-less on one. The playwright coined words constantly, and an act run
  // spent its whole redraft budget fighting the gate over "unstirred" and
  // "unpersuaded", which are precisely his habit.
  const prefixed = word.match(/^(un|re|over|out|fore|mis|dis)(.+)$/);
  if (prefixed && known(prefixed[2], lexicon)) return true;
  const suffixed = word.match(/^(.+?)(ness|less|like|ward|wards)$/);
  if (suffixed && lexicon.has(suffixed[1])) return true;
  return false;
}

export async function checkAnachronism(draft, { canonPath, donorDir, kjvPath, properNouns = [] } = {}) {
  const { lexicon, sources } = await loadLexicon({ canonPath, donorDir, kjvPath });
  const exempt = new Set(properNouns.flatMap((n) => String(n).toLowerCase().split(/[^a-z']+/)).filter(Boolean));
  const flagged = [];
  const seen = new Set();
  // A capitalised word mid-sentence is a name; the scenario's declared names
  // are exempt, and so is any capitalised token not at the start of a line.
  const lines = String(draft).split("\n");
  for (const line of lines) {
    // Hyphenated compounds are checked part by part (a-purpose, glass-grinder),
    // which is how the period spelled and how the canon stores them.
    const tokens = line.trim().split(/[\s—–]+/).flatMap((t) => t.replace(/[’']/g, "'").split("-"));
    tokens.forEach((token, i) => {
      const bare = token.replace(/[^A-Za-z']/g, "").replace(/^'+|'+$/g, "");
      if (!bare || bare.length < 2) return;
      const lower = bare.toLowerCase();
      if (seen.has(lower) || exempt.has(lower)) return;
      if (known(lower, lexicon)) return;
      if (i > 0 && /^[A-Z]/.test(bare)) return; // an undeclared proper noun
      seen.add(lower);
      flagged.push(lower);
    });
  }
  return { pass: flagged.length === 0, flagged, lexiconSize: lexicon.size, sources };
}
