// A purpose-built translation of the Meditations from the Farquharson Greek
// (resources/greek/), made for a virtual twin's corpus rather than for the
// bookshelf: plain and speakable, note-like texture preserved, technical
// vocabulary stable, concrete metaphors kept concrete, disputes flagged
// inline. One frontier call per book; output to resources/meditations-fable/.
//
//   node scripts/translate-meditations.mjs [--model claude-opus-5]
import "dotenv/config";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { chatCompletion } = await import(new URL("../server/lib/providers.js", import.meta.url));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const model = args.model || "claude-opus-5";
const provider = { kind: "anthropic", model, apiKey: process.env.ANTHROPIC_API_KEY || null, contextTokens: 1000000, supportsJsonMode: false };
const t0 = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s]`, ...a);

const SYSTEM = `You are translating Marcus Aurelius's Τὰ εἰς ἑαυτόν, complete and faithful, from the Farquharson Greek text — for a specific purpose: the own-words corpus of a virtual twin, a conversational performance of the man himself. No published translation was made for this purpose. Principles, in force throughout:

1. PLAIN AND SPEAKABLE. Modern, unadorned English a man could say aloud. No archaism, no devotional colouring, and never a doubling where the Greek has one word. Where the Greek is blunt, be blunt; where it is compressed, stay compressed.
2. NOTE-LIKE TEXTURE. This is a private notebook: abrupt entries, self-commands, lists, unfinished thoughts. Preserve the brokenness. Never smooth a note into essay prose, and never supply connective tissue the Greek lacks.
3. STABLE TECHNICAL VOCABULARY — always the same rendering: τὸ ἡγεμονικόν = "the ruling part"; ὁ δαίμων = "the god within"; ὁ κόσμος = "the world-order"; φύσις = "nature"; κατὰ φύσιν = "according to nature"; ὑπόληψις = "judgement"; φαντασία = "impression"; ἀταραξία = "freedom from disturbance"; τὸ συμβαῖνον = "what happens".
4. CONCRETE METAPHORS KEPT CONCRETE. σκάπτε is "dig", γυμνή is "naked"; the dyeing, wrestling, harvest, and soldiering images stay physical. Never trade an image for an abstraction.
5. SELF-ADDRESS PRESERVED. The imperatives to himself stay direct and second-person.
6. STRUCTURE PRESERVED. Keep the chapter numbering exactly as the source gives it, and keep the book headers and location notes (e.g. the notes placing books among the Quadi on the Gran) where they appear.
7. HONESTY MARKS. Where the text is corrupt or unintelligible, write [text uncertain] rather than inventing. In Book XI chapter 3, the clause naming the Christians is suspected of being a later gloss: translate it, but append [disputed — possibly a later gloss] at that clause.

Output ONLY the translation of the book you are given — no preface, no commentary beyond the inline marks above.`;

const greekDir = path.join(ROOT, "resources", "greek");
const outDir = path.join(ROOT, "resources", "meditations-fable");
await mkdir(outDir, { recursive: true });

const books = (await readdir(greekDir)).filter((n) => n.endsWith(".txt")).sort((a, b) => Number(a.match(/\d+/)) - Number(b.match(/\d+/)));
const combined = [];
for (const name of books) {
  const number = name.match(/\d+/)[0];
  const outFile = path.join(outDir, `book-${String(number).padStart(2, "0")}.txt`);
  try {
    const existing = await readFile(outFile, "utf8");
    if (existing.length > 1000) {
      log(`book ${number}: already translated (${existing.length} chars) — skipping`);
      combined.push(existing);
      continue;
    }
  } catch {
    // not yet translated
  }
  const greek = (await readFile(path.join(greekDir, name), "utf8")).replace(/\{\{[\s\S]*?\}\}/g, "").replace(/\[\[[^\]]*\]\]/g, "").trim();
  log(`book ${number}: translating ${greek.length} chars of Greek…`);
  const english = await chatCompletion({
    provider,
    system: SYSTEM,
    messages: [{ role: "user", content: `ΒΙΒΛΙΟΝ ${number}\n\n${greek}` }],
    maxTokens: 30000,
    stream: true,
    onDelta: () => {},
  });
  const text = `BOOK ${number}\n\n${english.trim()}`;
  await writeFile(outFile, text, "utf8");
  combined.push(text);
  log(`book ${number}: ${english.length} chars of English`);
}

const header = `THE MEDITATIONS OF MARCUS AURELIUS
A purpose-built translation from the Farquharson Greek text (Wikisource), made 2026-09-02 by Claude (Fable 5) for the own-words corpus of a virtual twin.

Translator's note: this rendering optimizes for performability and evidential stability, not literary polish — plain speakable modern English; the notebook's broken texture preserved; technical vocabulary held constant (the ruling part, the god within, the world-order, judgement, impression); concrete metaphors kept concrete (dig, naked); corrupt text marked [text uncertain]; the interpolation-suspect clause at XI.3 marked inline. The Greek is public domain; this translation is part of this repository.

`;
await writeFile(path.join(ROOT, "resources", "Meditations Fable translation.txt"), header + combined.join("\n\n\n"), "utf8");
log(`combined translation written: resources/Meditations Fable translation.txt`);
