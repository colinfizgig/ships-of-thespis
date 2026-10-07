// Re-score banked repair rounds with the corrected rule (validateDraft
// before the compiler), with no model calls. Written after the first Qwen
// repair run counted empty and window-truncated replies as "rescued".
//
//   node scripts/studio-repair-rescore.mjs d0g-off d0g-on d0q-off d0q-on
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateDraft } from "../server/lib/studio/validate.js";
import { compileInk } from "../server/lib/studio/ink.js";
import { analyseGame } from "../server/lib/studio/analyse.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const STUDIO = path.join(ROOT, "data", "studio");
const arms = process.argv.slice(2);

for (const arm of arms) {
  let games = 0;
  let rescued = 0;
  let exhausted = 0;
  let invalid = 0;
  let gatePass = 0;
  const byRound = [0, 0, 0, 0, 0];
  const kept = [];
  for (const d of readdirSync(STUDIO).filter((x) => x.startsWith(`${arm}-`) && !x.endsWith(".json"))) {
    const f = path.join(STUDIO, d, "repair", "repair.json");
    if (!existsSync(f)) continue;
    const r = JSON.parse(readFileSync(f, "utf8"));
    if (r.rescued === null) continue;
    games += 1;
    if (r.contextExhausted) exhausted += 1;
    const firstChars = r.trajectory[0].chars;
    for (const t of r.trajectory.slice(1)) {
      const ink = readFileSync(path.join(STUDIO, d, "repair", `round-${t.round}.ink`), "utf8");
      const complete = (t.doneReason || "stop") === "stop";
      const v = validateDraft(ink, { knownComplete: complete });
      if (!v.ok) { invalid += 1; continue; }
      if (!compileInk(ink).ok) continue;
      rescued += 1;
      for (let k = t.round - 1; k < 5; k++) byRound[k] += 1;
      kept.push(+(t.chars / firstChars).toFixed(2));
      if (analyseGame(ink, { knownComplete: complete }).gate.pass) gatePass += 1;
      break;
    }
  }
  kept.sort((a, b) => a - b);
  console.log(`${arm.padEnd(8)} games ${games} | truly rescued ${rescued} (by round ${byRound.join("/")}) | gate pass ${gatePass} | context exhausted ${exhausted} | invalid replies ${invalid} | median size kept ${kept.length ? kept[Math.floor(kept.length / 2)] : "-"}`);
}
