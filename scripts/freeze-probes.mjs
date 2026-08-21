// Held-out probe freeze (plan B3: freeze the eval set BEFORE corpus
// generation). Records which generic probes are held out of training-data
// generation, plus every character's own held-out ("ho-") probes, with file
// hashes so drift is detectable.
//   node scripts/freeze-probes.mjs           # write docs/study/probe-freeze.json
//   node scripts/freeze-probes.mjs --check   # verify, exit 1 on drift
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

// The held-out third of the generic set: one probe per interaction family
// (pressure, deception, warmth, mechanics, memory, era-absurdity, identity).
export const HELD_OUT_GENERIC = ["accusation-bluff", "lied-to", "kindness", "silence", "compounding", "impossible-object", "the-muse"];

const FREEZE_PATH = path.join(process.cwd(), "docs", "study", "probe-freeze.json");
const DEFAULT_PROBES = path.join(process.cwd(), "server", "eval", "default-probes.json");

const sha = (text) => createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex");

async function snapshot() {
  const generic = JSON.parse(await readFile(DEFAULT_PROBES, "utf8")).probes;
  const genericIds = generic.map((p) => p.id);
  for (const id of HELD_OUT_GENERIC) {
    if (!genericIds.includes(id)) throw new Error(`held-out generic probe missing from default set: ${id}`);
  }
  const files = { "server/eval/default-probes.json": sha(await readFile(DEFAULT_PROBES, "utf8")) };
  const perCharacter = {};
  for (const id of (await readdir(path.join(process.cwd(), "characters"))).sort()) {
    const probePath = path.join(process.cwd(), "characters", id, "probes.json");
    try {
      await readFile(path.join(process.cwd(), "characters", id, "consent.json"), "utf8");
      continue; // a virtual twin: never in the frozen study set
    } catch {
      // not a twin
    }
    let text;
    try {
      text = await readFile(probePath, "utf8");
    } catch {
      continue;
    }
    const own = JSON.parse(text).probes || [];
    const held = own.filter((p) => String(p.id || "").startsWith("ho-")).map((p) => p.id);
    if (held.length) {
      perCharacter[id] = held;
      files[`characters/${id}/probes.json`] = sha(text);
    }
  }
  return {
    heldOutGeneric: HELD_OUT_GENERIC,
    trainableGeneric: genericIds.filter((id) => !HELD_OUT_GENERIC.includes(id)),
    perCharacter,
    files,
  };
}

const check = process.argv.includes("--check");
const current = await snapshot();

if (check) {
  const frozen = JSON.parse(await readFile(FREEZE_PATH, "utf8"));
  const problems = [];
  for (const [file, hash] of Object.entries(frozen.files)) {
    if (current.files[file] !== hash) problems.push(`${file}: ${current.files[file] ? "changed" : "missing"}`);
  }
  for (const [id, ids] of Object.entries(frozen.perCharacter)) {
    const now = current.perCharacter[id] || [];
    for (const probeId of ids) if (!now.includes(probeId)) problems.push(`${id}: held-out probe ${probeId} missing`);
  }
  if (problems.length) {
    console.error(`PROBE DRIFT since freeze of ${frozen.frozenAt}:`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  const count = Object.values(frozen.perCharacter).reduce((n, ids) => n + ids.length, 0);
  console.log(`probes intact: ${frozen.heldOutGeneric.length} generic held-out + ${count} character held-out match the ${frozen.frozenAt} freeze`);
  process.exit(0);
}

let gitCommit = null;
try {
  gitCommit = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
} catch {
  // Hashes stand on their own.
}

await mkdir(path.dirname(FREEZE_PATH), { recursive: true });
await writeFile(
  FREEZE_PATH,
  JSON.stringify(
    {
      formatVersion: 1,
      frozenAt: new Date().toISOString(),
      gitCommit,
      note: "Held-out evaluation set, frozen before corpus generation. heldOutGeneric probes and every ho-* character probe are EVAL-ONLY: they must never seed training-data generation, and any scene traced to them must be excluded from training datasets. The q3 pilot batch predates this freeze and is pilot-only, not training data. Run --check before every generation or study run.",
      ...current,
    },
    null,
    2,
  ) + "\n",
  "utf8",
);
const count = Object.values(current.perCharacter).reduce((n, ids) => n + ids.length, 0);
console.log(`froze ${current.heldOutGeneric.length} generic held-out probes + ${count} character probes across ${Object.keys(current.perCharacter).length} characters → ${path.relative(process.cwd(), FREEZE_PATH)}`);
