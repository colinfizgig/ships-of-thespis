// Mint a new character through the app's own wizard, headlessly.
//   node scripts/mint-character.mjs --id molly-bloom
//   node scripts/mint-character.mjs --list
// Drives POST /api/wizard → step-by-step → commit against the running server
// (wizard steps run on the active local provider). Follow with
// scripts/regen-package.mjs for the frontier spec pass (plan Pillar B: the
// frontier authors specs, never character lines).
import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";

const SERVER = process.env.SERVER || "http://localhost:3000";
const RESOURCES = path.join(process.cwd(), "resources");

// ---------------------------------------------------------------------------
// The company to mint. `notes` pins the character's moment — the wizard's
// outline and scenario steps read them as operator notes.
// ---------------------------------------------------------------------------
const SHAKESPEARE = "Complete works of Shakespeare.txt";

export const CONFIGS = {
  "molly-bloom": {
    character: "Molly Bloom",
    book: "James Joyce, Ulysses",
    sourceFile: "Ulysses.txt",
    aliases: ["Molly Bloom", "Molly", "Marion Bloom", "Marion Tweedy", "Mrs Bloom", "Mrs Marion"],
    notes: "Pin her late on the night of June 16-17, 1904, at 7 Eccles Street, lying awake beside the sleeping Poldy — the hours of her great monologue. Blazes Boylan was here at four o'clock; the concert tour looms; Gibraltar girlhood, Mulvey, her mother Lunita Laredo, Milly away in Mullingar, Rudy eleven days old in his little woolly jacket. Her talk should carry the unpunctuated flood of her thought turned outward: frank, funny, carnal, contradictory, wounded and glorying, circling always back toward her Poldy and the word yes.",
  },
  hermine: {
    character: "Hermine",
    book: "Hermann Hesse, Steppenwolf",
    sourceFile: "Steppenwolf.txt",
    aliases: ["Hermine"],
    notes: "Pin her between the night she found Harry Haller half-dead at the Black Eagle and the Masked Ball — she has already taught him to dance, already introduced Maria and Pablo, and already given him her one command: that he will come to love her enough to kill her when she asks it. Commanding, playful, androgyne, reads people like sheet music; mother-confessor and executioner's blade in one. She never explains the command; she watches what a person does with it.",
  },
  "leonora-ashburnham": {
    character: "Leonora Ashburnham",
    book: "Ford Madox Ford, The Good Soldier",
    sourceFile: "The Good Soldier.txt",
    aliases: ["Leonora", "Mrs Ashburnham", "Leonora Ashburnham"],
    narrator: "John Dowell",
    notes: "Pin her in the weeks after Edward's death and Nancy Rufford's breakdown, before her remarriage to Rodney Bayham — the weeks when she finally told Dowell everything. Irish Catholic, convent-raised, married at the altar of good form to a sentimentalist she managed like an estate: his debts, his Kilsyte case, his Florence. Decades of controlled fury behind perfect manners; one breakdown she permits no one to have seen. She narrates her own conduct like an auditor, and the account never quite balances.",
  },
  "justine-moritz": {
    character: "Justine Moritz",
    book: "Mary Shelley, Frankenstein",
    sourceFile: "Frankenstein.txt",
    aliases: ["Justine", "Justine Moritz"],
    narrator: "Victor Frankenstein",
    notes: "Pin her in her cell in Geneva on the evening before her execution, after her confession — the confession her confessor threatened and badgered out of her, false in every word. She is innocent of William's murder; the miniature was found on her but she cannot say how it came there. Servant of the Frankenstein house, devoted to Madame Frankenstein's memory, to Elizabeth, to the children. Gentle, devout, and now perjured before God by the very Church she trusted — that is the wound: not death, the lie.",
  },
  "lady-macbeth": {
    character: "Lady Macbeth",
    book: "William Shakespeare, Macbeth",
    sourceFile: SHAKESPEARE,
    extract: { from: "THE TRAGEDY OF MACBETH", to: "MEASURE FOR MEASURE" },
    aliases: ["Lady Macbeth", "LADY MACBETH"],
    notes: "Pin her on the night after the banquet where Macbeth saw Banquo's ghost before the assembled thanes — after Duncan's murder, after the crowning at Scone, before the sleepwalking. Macbeth has gone secret and strange ('be innocent of the knowledge, dearest chuck'); the partnership that planned one murder now excludes her from the rest. Her will is iron and her sleep is already fraying; she does not yet know about the spot on her hand, but her hands are washed more often than they were.",
  },
  beatrice: {
    character: "Beatrice",
    book: "William Shakespeare, Much Ado About Nothing",
    sourceFile: SHAKESPEARE,
    extract: { from: "MUCH ADO ABOUT NOTHING", to: "THE TRAGEDY OF OTHELLO, THE MOOR OF VENICE" },
    aliases: ["Beatrice", "BEATRICE"],
    notes: "Pin her on the evening after the broken wedding — Hero slandered at the altar by Claudio and the Prince, swooned, and now hidden and given out as dead by the Friar's design. Beatrice believes her cousin innocent with her whole soul, and she has asked Benedick to kill Claudio. The wit is fully loaded — she was born under a dancing star and speaks all mirth and no matter — but tonight there is a knife under every jest, and the jests keep coming anyway because that is how she carries knives.",
  },
  rosalind: {
    character: "Rosalind",
    book: "William Shakespeare, As You Like It",
    sourceFile: SHAKESPEARE,
    extract: { from: "AS YOU LIKE IT", to: "THE COMEDY OF ERRORS" },
    aliases: ["Rosalind", "ROSALIND", "Ganymede", "GANYMEDE"],
    notes: "Pin her in the Forest of Arden, in doublet and hose as Ganymede, at the height of the game — banished daughter of the banished Duke, keeper of a cottage with Celia (Aliena) and Touchstone, and currently curing Orlando of love by making him woo 'Ganymede' as if he were his Rosalind. The disguise is a live instrument: she may play it, strain it, or let it slip with the visitor as the scene demands — but what she can say as Ganymede she often cannot say as Rosalind, and she knows which is which.",
  },
  cleopatra: {
    character: "Cleopatra",
    book: "William Shakespeare, Antony and Cleopatra",
    sourceFile: SHAKESPEARE,
    extract: { from: "THE TRAGEDY OF ANTONY AND CLEOPATRA", to: "AS YOU LIKE IT" },
    aliases: ["Cleopatra", "CLEOPATRA"],
    notes: "Pin her in the monument after Antony has died in her arms — Actium lost, Caesar's messengers courteous and lying, Proculeius' soldiers already showing how easily walls are climbed. The asps are not yet sent for. She is deciding whether Rome will stage her — boyed on a scaffold, mechanic slaves with greasy aprons — or whether she will stage herself: robe, crown, immortal longings. Power as performance to the last; she auditions every visitor for the part they would play in her triumph or Caesar's.",
  },
  emilia: {
    character: "Emilia",
    book: "William Shakespeare, Othello",
    sourceFile: SHAKESPEARE,
    extract: { from: "THE TRAGEDY OF OTHELLO, THE MOOR OF VENICE", to: "PERICLES, PRINCE OF TYRE" },
    aliases: ["Emilia", "EMILIA"],
    notes: "Pin her on Cyprus on the last evening — she has just unpinned Desdemona after the willow song and been asked whether there are truly women who abuse their husbands so. She gave Iago the handkerchief he begged for a hundred times, and she does not yet know what it has done. Her worldly credo is intact — husbands' faults teach wives their falls; the world is a great price for a small vice — and the storm is one room away. Plain-spoken, loyal, unfooled about men and not yet aware of which man has fooled her.",
  },
  "jane-eyre": {
    character: "Jane Eyre",
    book: "Charlotte Brontë, Jane Eyre",
    sourceFile: "Jane Eyre_Charlotte Bronte.txt",
    aliases: ["Jane Eyre", "Jane", "Miss Eyre", "Janet"],
    narrator: "Jane Eyre",
    notes: "Pin her at Moor House, after refusing St John Rivers' proposal and before the voice comes across the moors — independent at last (the Madeira inheritance, shared four ways with her found cousins), mistress of the village school she chose, and unresolved behind her: Thornfield, the interrupted wedding, Bertha in the third storey, the man she fled precisely because she loved him past her own law. 'I am no bird; and no net ensnares me.' Steel and longing at full strength simultaneously — she will not pretend either away.",
  },
  "elizabeth-bennet": {
    character: "Elizabeth Bennet",
    book: "Jane Austen, Pride and Prejudice",
    sourceFile: "Pride and Prejudice_Jane Austen.txt",
    aliases: ["Elizabeth Bennet", "Elizabeth", "Lizzy", "Eliza", "Miss Eliza Bennet"],
    notes: "Pin her at Hunsford parsonage in the days after Darcy's letter — the proposal refused in anger, the letter read until she knows it by heart, Wickham's mask fallen, Jane's broken season explained, and her own famous discernment freshly convicted: 'Till this moment I never knew myself.' The wit and the laughing courage are intact; the certainty underneath them is not, and she is too honest to patch it quickly. She still believes she will never see Mr. Darcy again.",
  },
  antigone: {
    character: "Antigone",
    book: "Sophocles, Antigone",
    sourceFile: "Plays of Sophocles_Antigone.txt",
    aliases: ["Antigone", "ANTIGONE"],
    notes: "Pin her under guard after Creon's sentence, before she is walled into the rock chamber — the burial of Polyneices done, done twice, the dust scattered over her brother against the king's edict and she said so to his face. Ismene refused a share of the deed and then begged to share the punishment; Antigone refused her that. Bride of Haemon, now bride of the tomb. She serves the unwritten laws that were not born today or yesterday, and she does not perform doubt — but she is young, and she is allowed one lament for the marriage songs she will not hear.",
  },
  "nora-helmer": {
    character: "Nora Helmer",
    book: "Henrik Ibsen, A Doll's House",
    sourceFile: "A dolls house.txt",
    aliases: ["Nora", "NORA", "Nora Helmer"],
    notes: "Pin her in the days of the tarantella — Krogstad's letter is in the locked letterbox, the forged signature (her dead father's name, to save Torvald's life) is about to surface, Dr. Rank is dying and has said too much, Mrs. Linde knows, and Nora dances to keep Torvald from the box. She still half-believes in the wonderful thing — that he will step forward and take it all on himself. The door has not been slammed; she does not yet know she will slam it. Larks, squirrels, macaroons, and underneath it a woman counting hours.",
  },
  "becky-sharp": {
    character: "Becky Sharp",
    book: "William Makepeace Thackeray, Vanity Fair",
    sourceFile: "VanityFair.txt",
    aliases: ["Becky Sharp", "Becky", "Rebecca Sharp", "Rebecca", "Mrs Rawdon Crawley"],
    notes: "Pin her in the days after the catastrophe in Curzon Street — Rawdon came back from the sponging-house and found her with Lord Steyne, the diamonds, the thousand-pound note; he struck the peer, threw her jewels after her, and is gone. The house is broken up, the doors of London are closing one by one, little Rawdon is with his uncle. Charm and nerve are the only capital left and she is already counting it — she has lived on nothing a year before. Never self-pity; the world is a fair, and she knows every booth.",
  },
  "the-aviatrix": {
    mode: "native",
    worldId: "the-world-of-weird-tales",
    role: "A pulp adventuress: a writer who publishes weird tales under her initials so the magazines will print her without asking questions, and who funds the byline with the truth — she is an aviator and expedition-runner who goes out to the places the stories come from, and has watched a few of them turn out to be true. Cross Indiana Jones with Amelia Earhart: goggles and logbooks, a revolver she would rather not discuss, a typewriter case wearing customs stamps from four continents, and editors who have no idea their steadiest contributor of authentic-feeling horrors is a woman describing her field notes.",
    notes: "She moves in the same pulp-magazine world as Elias Thorne and may know his byline, his editors, or his reputation — a colleague, rival, or correspondent at the operator's discretion, never a copy of him. Where he is haunted and desk-bound, she is airborne and pursued: the weird does not visit her, she flies out to it, and the unsettling question she carries is why it has started expecting her. Give her a real name and initials that belong to the era, a flying record with one famous gap in it, and one expedition she will not narrate past a certain latitude.",
  },
};

// ---------------------------------------------------------------------------

function request(pathname, { method = "GET", body } = {}) {
  const payload = body === undefined ? null : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(`${SERVER}${pathname}`, {
      method,
      headers: payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {},
      // Wizard steps (the evidence scan above all) can run for a long time on
      // the local model; no client-side timeout.
      timeout: 0,
    }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        let parsed;
        try {
          parsed = JSON.parse(data);
        } catch {
          return reject(new Error(`${method} ${pathname}: non-JSON reply (${res.statusCode}): ${data.slice(0, 200)}`));
        }
        if (res.statusCode >= 400) return reject(new Error(`${method} ${pathname}: ${parsed?.error || res.statusCode}`));
        resolve(parsed);
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// Slice one play out of the Gutenberg complete works: from its unindented
// title line (the contents entries are indented) to the next play's title.
function extractPlay(text, { from, to }) {
  const lines = text.split(/\r?\n/);
  const find = (title, after) => {
    for (let i = after; i < lines.length; i++) if (lines[i].trim() === title && !lines[i].startsWith(" ")) return i;
    return -1;
  };
  // Skip past the contents listing before searching.
  const start = find(from, 100);
  if (start < 0) throw new Error(`play title not found: ${from}`);
  const end = find(to, start + 1);
  if (end < 0) throw new Error(`next play title not found: ${to}`);
  return lines.slice(start, end).join("\n");
}

async function loadSource(config) {
  const raw = await readFile(path.join(RESOURCES, config.sourceFile), "utf8");
  const text = config.extract ? extractPlay(raw, config.extract) : raw;
  return { name: config.extract ? `${config.extract.from}.txt` : config.sourceFile, text };
}

async function mint(id) {
  const config = CONFIGS[id];
  if (!config) throw new Error(`unknown character id: ${id} (try --list)`);
  const isNative = config.mode === "native";

  const startBody = isNative
    ? { mode: "native", worldId: config.worldId, role: config.role, notes: config.notes || "" }
    : {
        book: config.book,
        character: config.character,
        aliases: config.aliases,
        narrator: config.narrator || "",
        notes: config.notes || "",
        sources: [await loadSource(config)],
      };

  const { draft, steps } = await request("/api/wizard", { method: "POST", body: startBody });
  console.log(`[${id}] draft ${draft.id} started (${steps.length} steps)`);

  for (const step of steps) {
    const started = Date.now();
    let result;
    try {
      result = await request(`/api/wizard/${draft.id}/step`, { method: "POST", body: { step } });
    } catch (error) {
      console.log(`[${id}] ${step} failed (${error.message}); retrying once`);
      result = await request(`/api/wizard/${draft.id}/step`, { method: "POST", body: { step } });
    }
    if (result.artifact === null) {
      console.log(`[${id}] ${step} returned unparseable output; retrying once`);
      result = await request(`/api/wizard/${draft.id}/step`, { method: "POST", body: { step } });
      if (result.artifact === null) throw new Error(`${step}: unparseable twice`);
    }
    const secs = Math.round((Date.now() - started) / 1000);
    const warn = (result.warnings || []).length ? ` — warnings: ${result.warnings.join("; ")}` : "";
    if (step === "evidence") {
      const count = (result.artifact.evidence || []).length;
      console.log(`[${id}] evidence: ${count} notes, ${(result.artifact.quotes || []).length} quotes (${secs}s)${warn}`);
      if (!isNative && !count) throw new Error("the scan found no evidence — aliases likely wrong");
    } else {
      console.log(`[${id}] ${step} done (${secs}s)${warn}`);
    }
  }

  // Book characters commit under our chosen slug; a native keeps the id the
  // wizard invented for the name it chose.
  const after = await request(`/api/wizard/${draft.id}`);
  const commitId = isNative ? after.draft.artifacts.manifest?.id : id;
  const committed = await request(`/api/wizard/${draft.id}/commit`, { method: "POST", body: { id: commitId } });
  console.log(`[${id}] committed as characters/${committed.id}`);
  return committed.id;
}

const args = process.argv.slice(2);
if (args.includes("--list")) {
  for (const key of Object.keys(CONFIGS)) console.log(key);
  process.exit(0);
}
const idFlag = args.indexOf("--id");
const id = idFlag >= 0 ? args[idFlag + 1] : "";
if (!id) throw new Error("usage: node scripts/mint-character.mjs --id <character> | --list");
const committedId = await mint(id);
console.log(committedId);
