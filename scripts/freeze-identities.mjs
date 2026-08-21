// Identity freeze (plan: freeze specs before corpus generation and the growth
// study). Records a sha256 per spec file per character; --check verifies the
// working tree against the recorded freeze and fails loudly on drift.
//   node scripts/freeze-identities.mjs           # write docs/study/identity-freeze.json
//   node scripts/freeze-identities.mjs --check   # verify, exit 1 on drift
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const SPEC_FILES = ["manifest.json", "prompt.md", "psyche.json", "anchor.json", "world.json", "variables.json", "dossier.json"];
const FREEZE_PATH = path.join(process.cwd(), "docs", "study", "identity-freeze.json");

async function currentHashes() {
  const characters = {};
  for (const id of (await readdir(path.join(process.cwd(), "characters"))).sort()) {
    const dir = path.join(process.cwd(), "characters", id);
    // Virtual twins (a consent record marks them) are exempt: they grow by design.
    try {
      await readFile(path.join(dir, "consent.json"), "utf8");
      continue;
    } catch {
      // not a twin
    }
    const files = {};
    for (const name of SPEC_FILES) {
      try {
        // Normalize line endings so a git CRLF round-trip is not "drift".
        const text = (await readFile(path.join(dir, name), "utf8")).replace(/\r\n/g, "\n");
        files[name] = createHash("sha256").update(text).digest("hex");
      } catch {
        // A character without this file simply has no entry for it.
      }
    }
    if (Object.keys(files).length) characters[id] = files;
  }
  return characters;
}

const check = process.argv.includes("--check");
const characters = await currentHashes();

if (check) {
  const frozen = JSON.parse(await readFile(FREEZE_PATH, "utf8"));
  const problems = [];
  for (const [id, files] of Object.entries(frozen.characters)) {
    if (!characters[id]) {
      problems.push(`${id}: character missing`);
      continue;
    }
    for (const [name, hash] of Object.entries(files)) {
      if (characters[id][name] !== hash) problems.push(`${id}/${name}: ${characters[id][name] ? "changed" : "missing"}`);
    }
  }
  for (const id of Object.keys(characters)) {
    if (!frozen.characters[id]) problems.push(`${id}: not in the freeze (added after?)`);
  }
  if (problems.length) {
    console.error(`IDENTITY DRIFT since freeze of ${frozen.frozenAt}:`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`identities intact: ${Object.keys(frozen.characters).length} characters match the ${frozen.frozenAt} freeze`);
  process.exit(0);
}

let gitCommit = null;
try {
  gitCommit = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
} catch {
  // Not fatal; the hashes stand on their own.
}

await mkdir(path.dirname(FREEZE_PATH), { recursive: true });
await writeFile(
  FREEZE_PATH,
  JSON.stringify({ formatVersion: 1, frozenAt: new Date().toISOString(), gitCommit, note: "Character specs are frozen for corpus generation and the growth study. Any change to a hashed file after this point invalidates comparability; run --check before every generation or study run.", characters }, null, 2) + "\n",
  "utf8",
);
console.log(`froze ${Object.keys(characters).length} characters → ${path.relative(process.cwd(), FREEZE_PATH)}`);
