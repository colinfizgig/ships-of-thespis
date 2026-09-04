// Build a twin's register.json — the labelled diction samples compiled as
// "# The grain of your English" (Layer 0: the subject's own written prose)
// and "# The sound of your circle" (Layer 1: the recorded talk and letters
// of people of their circle). See docs/experiments/shakespeare-register-donors.md.
//
// Layer 0 extracts from the Gutenberg Complete Works by play heading,
// speaker label, and opening phrase (scripts/register/<twin>-works-picks.json);
// a pick that cannot be found fails the build loudly, so the samples are
// always verbatim and reproducible. Sections are merged by id — building one
// layer leaves the others untouched.
//
//   node scripts/build-register.mjs --twin shakespeare --layer works
//   node scripts/build-register.mjs --twin shakespeare --layer circle
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const twinId = args.twin || "shakespeare";
const layer = args.layer || "works";

const registerPath = path.join(ROOT, "characters", twinId, "register.json");
let register = { formatVersion: 1, sections: [] };
try {
  register = JSON.parse(await readFile(registerPath, "utf8"));
} catch { /* first build */ }

const endOnSentence = (text, max) => {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return (stop > max * 0.4 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, "") + "…").trim();
};

async function buildWorks() {
  const picks = JSON.parse(await readFile(path.join(ROOT, "scripts", "register", `${twinId}-works-picks.json`), "utf8"));
  const works = (await readFile(path.join(ROOT, "resources", "Complete works of Shakespeare.txt"), "utf8")).replace(/\r\n/g, "\n");
  const samples = [];
  for (const pick of picks.picks) {
    // The play body begins at the column-0 heading (the contents list indents its copy).
    const playStart = works.indexOf(`\n${pick.play}\n`);
    if (playStart < 0) throw new Error(`play heading not found: ${pick.play}`);
    // Speeches are paragraphs; flatten each paragraph's line-wrapping so an
    // opening phrase can be matched across a wrapped line, and read the
    // speaker from the label paragraph that precedes it.
    const paragraphs = works.slice(playStart).split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim());
    const index = paragraphs.findIndex((p) => p.startsWith(pick.startsWith) || p.includes(" " + pick.startsWith));
    if (index < 0) throw new Error(`phrase not found in ${pick.play}: ${JSON.stringify(pick.startsWith)}`);
    // The speaker label opens the speech's own paragraph ("FALSTAFF. 'Tis not
    // due yet…"); fall back to a label paragraph just before it.
    let lastLabel = (paragraphs[index].match(/^([A-Z][A-Z .'’]+)\. /) || [])[1]?.trim() || null;
    // A speech interrupted by a stage-direction paragraph continues without
    // a new label, so walk back past directions to the last labelled paragraph.
    for (let j = index - 1; !lastLabel && j >= 0 && j >= index - 4; j--) {
      if (/^\[/.test(paragraphs[j])) continue;
      const m = paragraphs[j].match(/^([A-Z][A-Z .'’]+)\.(?: |$)/);
      if (m) lastLabel = m[1].trim();
      else break;
    }
    if (lastLabel !== pick.speaker) throw new Error(`speaker mismatch for ${JSON.stringify(pick.startsWith)}: found ${lastLabel}, expected ${pick.speaker}`);
    const speech = paragraphs[index].slice(paragraphs[index].indexOf(pick.startsWith)).replace(/\[_[^\]]*_\]/g, "");
    samples.push({ text: endOnSentence(speech, pick.maxChars || 300), source: pick.source });
  }
  return { id: picks.sectionId || "works-prose", heading: picks.heading, framing: picks.framing, maxChars: picks.maxChars || 3200, samples };
}

async function buildCircle() {
  const spec = JSON.parse(await readFile(path.join(ROOT, "scripts", "register", `${twinId}-circle-picks.json`), "utf8"));
  const samples = [];
  for (const pick of spec.picks) {
    const source = (await readFile(path.join(ROOT, "characters", twinId, "register-sources", pick.file), "utf8")).replace(/\r\n/g, "\n");
    const at = source.indexOf(pick.startsWith);
    if (at < 0) throw new Error(`phrase not found in ${pick.file}: ${JSON.stringify(pick.startsWith)}`);
    const end = source.indexOf("\n\n", at);
    samples.push({ text: endOnSentence(source.slice(at, end > 0 ? end : at + 2000), pick.maxChars || 260), source: pick.source, donor: pick.donor });
  }
  return { id: spec.sectionId || "circle", heading: spec.heading, framing: spec.framing, maxChars: spec.maxChars || 2800, samples };
}

const section = layer === "works" ? await buildWorks() : layer === "circle" ? await buildCircle() : null;
if (!section) throw new Error(`unknown layer ${layer} (works|circle)`);
register.sections = [...register.sections.filter((s) => s.id !== section.id), section];
register.sections.sort((a, b) => (a.id === "works-prose" ? -1 : b.id === "works-prose" ? 1 : 0));
register.updatedAt = new Date().toISOString();
await writeFile(registerPath, JSON.stringify(register, null, 2) + "\n", "utf8");
const chars = section.samples.reduce((n, s) => n + s.text.length, 0);
console.log(`register.json: section ${section.id} — ${section.samples.length} samples, ${chars} chars (budget ${section.maxChars})`);
for (const s of section.samples) console.log(`  [${s.source}] ${s.text.slice(0, 90)}…`);
