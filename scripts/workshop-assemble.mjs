// Assemble a finished workshop run into its two deliverables:
//   play.md      — the full script, act and scene headers, provenance first
//   apparatus.md — every piece of direction the twin gave, in his own prose:
//                  the scenario, each scene's brief, and his notes on each
// The W3 gate is "a complete script plus a transcript of every direction he
// gave"; this builds both from run.json and writes nothing anywhere else.
//
//   node scripts/workshop-assemble.mjs --twin shakespeare --play the-glass-full
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const t = process.argv[i];
  if (!t.startsWith("--")) continue;
  const next = process.argv[i + 1];
  if (next && !next.startsWith("--")) { args[t.slice(2)] = next; i++; } else args[t.slice(2)] = true;
}
const twinId = args.twin || "shakespeare";
const playId = args.play;
if (!playId) throw new Error("--play <id> is required");

const dir = path.join(ROOT, "data", "workshop", twinId, playId);
const run = JSON.parse(await readFile(path.join(dir, "run.json"), "utf8"));
const banked = run.scenes.filter((s) => s.status === "banked" && s.text);

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];
const title = run.scenario?.title || playId.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const provenance = `<!-- GENERATED TEXT — NOT SHAKESPEARE'S WORDS.
Every scene below was written by ${run.scrivener} to the direction of a
machine performance of the "${run.twinId}" twin (a local model). No line of it
is by William Shakespeare. It must never enter the twin's corpus, register,
witness pile, or dossier, and must never be represented as his work.
Direction and acceptance: the twin, in ${run.scenes.reduce((n, s) => n + s.attempts, 0)} drafts across ${banked.length} scenes.
See docs/experiments/shakespeare-workshop-mode.md. -->`;

// The persons are the prefixes that actually speak in the banked text (the
// scenario's cast is three descriptive phrases, not the play's eight-plus
// parts). Where a scenario description shares a word with a prefix, it rides
// along as the part note.
const speaks = new Set();
for (const scene of banked) {
  for (const m of scene.text.matchAll(/(?:^|\n)([A-Z][A-Z .'’]+)\.(?:\s|$)/g)) speaks.add(m[1].trim());
}
const persons = [...speaks].map((name) => {
  const description = (run.scenario?.cast || []).find((c) => `${c.name} ${c.part}`.toUpperCase().split(/[^A-Z]+/).some((w) => w.length > 2 && name.split(/[^A-Z]+/).includes(w)));
  return `- **${name}**${description ? ` — ${description.part}${description.forPlayer ? ` *(for ${description.forPlayer})*` : ""}` : ""}`;
});

let play = `${provenance}\n\n# ${title}\n\n*A play made in the workshop: the twin as dramaturg, ${run.scrivener} as scrivener. For the ${run.scenario?.house || "Globe"}.*\n\n## The Persons of the Play\n\n${persons.join("\n")}\n`;
let apparatus = `${provenance}\n\n# ${title} — the apparatus\n\nEvery piece of direction the dramaturg gave, in his own words, with his notes on what the scrivener set down.\n\n## The pitch he was brought\n\n${run.pitch}\n\n## His vetting of it\n\n${run.vet?.prose || "(not recorded)"}\n\n## The shape of it, as he told it\n\n${run.scenario?.prose || "(not recorded)"}\n`;

let currentAct = null;
for (const scene of banked) {
  if (scene.jig) {
    // The jig follows the play; it is no scene of any act.
    play += `\n\n---\n\n# THE JIG\n\n${scene.text}\n`;
  } else {
    if (scene.act !== currentAct) {
      currentAct = scene.act;
      play += `\n\n---\n\n# ACT ${ROMAN[currentAct] || currentAct}\n`;
    }
    play += `\n\n## Scene ${scene.scene}\n\n${scene.text}\n`;
  }
  apparatus += `\n\n---\n\n## ${scene.jig ? "The jig" : `Act ${ROMAN[scene.act] || scene.act}, scene ${scene.scene}`} (${scene.attempts} draft${scene.attempts === 1 ? "" : "s"})\n\n### His direction\n\n${scene.brief?.prose || "(not recorded)"}\n\n### His verdict on the fair copy\n\n${scene.review?.prose || scene.review?.verdict || "(not recorded)"}${scene.review?.notes?.length ? `\n\nNotes:\n${scene.review.notes.map((n) => `- ${n}`).join("\n")}` : ""}`;
}

await writeFile(path.join(dir, "play.md"), play + "\n", "utf8");
await writeFile(path.join(dir, "apparatus.md"), apparatus + "\n", "utf8");
const count = (t) => t.split("\n").filter((l) => l.trim()).length;
console.log(`play.md: ${count(play)} lines, ${Math.round(play.length / 1000)}k chars, ${banked.length} scenes in ${new Set(banked.map((s) => s.act)).size} acts`);
console.log(`apparatus.md: ${Math.round(apparatus.length / 1000)}k chars`);
