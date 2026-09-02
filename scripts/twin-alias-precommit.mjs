// Pre-commit belt-and-braces for twin aliasing: scan the STAGED content of
// filtered paths for any real term from the local dictionary. The clean
// filter should have aliased everything at `git add`; if a real name or
// event phrasing is still present (filter unconfigured, or a new journal
// entry narrates a flagged event in words the dictionary doesn't map yet),
// the commit is blocked until the dictionary covers it.
// Installed from .git/hooks/pre-commit; silently passes if no dictionary.
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";

const TWIN = "colin";
const FILTERED = [`characters/${TWIN}`, `worlds/${TWIN}-life`];

let dict;
try {
  dict = JSON.parse(await readFile(path.join(process.cwd(), "data", "twins", TWIN, "aliases.json"), "utf8"));
} catch {
  process.exit(0); // no dictionary on this machine — committed content is already sanitized
}
const terms = [];
for (const event of dict.events || []) for (const swap of event.swaps || []) terms.push({ real: swap.real, whole: false });
for (const group of ["people", "employers", "places"]) for (const real of Object.keys(dict[group] || {})) terms.push({ real, whole: true });
for (const trigger of dict.triggers || []) terms.push({ real: trigger, whole: false });

const staged = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACM", "--", ...FILTERED], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean);
let failures = 0;
for (const file of staged) {
  const content = execFileSync("git", ["show", `:${file}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  for (const term of terms) {
    const escaped = term.real.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const hit = term.whole
      ? new RegExp(`(?<=^|[^A-Za-z0-9]|\\\\[ntr])${escaped}(?=$|[^A-Za-z0-9])`).test(content)
      : content.toLowerCase().includes(term.real.toLowerCase());
    if (hit) {
      failures++;
      console.error(`twin-alias guard: staged ${file} still contains "${term.real}" — is the twinalias filter configured? (git config filter.twinalias.clean) If this is a new phrasing of a flagged event, add it to the dictionary first.`);
    }
  }
}
process.exit(failures ? 1 : 0);
