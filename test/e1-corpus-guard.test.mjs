// E1 acceptance for scripts/local-corpus-guard.mjs, end to end: a throwaway
// git repo under os.tmpdir() with the guard and the plagiarism gate copied in
// at their repo paths, hooks installed by the guard's own --install, and real
// `git commit` calls. Every corpus line below is INVENTED for this test.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Invented text. The corpus sentence and the held-out sentence must never be
// printed by the guard.
const CORPUS_LINE = "the lighthouse keeper counted seventeen grey gulls before the copper kettle began to sing at dawn";
const WITNESS_LINE = "a tall visitor in a borrowed overcoat argued about tramlines until the porter dimmed every lamp";
const SOURCE_LINE = "seven brass buttons rolled under the piano while the choir rehearsed a hymn about patient rivers";
const HELDOUT_LINE = "nobody in the orchard remembered whether the blue wheelbarrow had been painted before the harvest fair";
const SNIPPET = CORPUS_LINE.split(" ").slice(3, 12).join(" "); // a 9-word run of the corpus line

let dir;

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { cwd: dir, encoding: "utf8", ...opts });
}
function git(...args) {
  const r = run("git", args);
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}
function write(rel, text) {
  const full = path.join(dir, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text, "utf8");
}
function commit(message) {
  return run("git", ["commit", "-q", "-m", message]);
}
function assertNoCorpusWords(stderr) {
  for (const line of [CORPUS_LINE, WITNESS_LINE, SOURCE_LINE, HELDOUT_LINE]) {
    const words = line.split(" ");
    for (let i = 0; i + 4 <= words.length; i++) {
      assert.ok(!stderr.includes(words.slice(i, i + 4).join(" ")), "guard output must not echo corpus words");
    }
  }
}
function unstageAll() {
  run("git", ["reset", "-q"]);
}

before(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "e1-guard-"));
  git("init", "-q");
  git("config", "user.name", "e1 test");
  git("config", "user.email", "e1-test@example.invalid");
  git("config", "core.autocrlf", "false");
  for (const rel of ["scripts/local-corpus-guard.mjs", "server/lib/workshop/gates/plagiarism.js"]) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    copyFileSync(path.join(REPO, rel), path.join(dir, rel));
  }
  write("package.json", JSON.stringify({ private: true, type: "module" }) + "\n");
  write(".gitignore", ["data/", "characters/mcluhan-1969/", "characters/mcluhan-1979/", "resources/mcluhan-1969/", "resources/mcluhan-1969-heldout/", "resources/mcluhan-1979/", "resources/mcluhan-1979-heldout/", ""].join("\n"));
  git("add", ".");
  git("commit", "-q", "-m", "scaffold");
  const install = run("node", ["scripts/local-corpus-guard.mjs", "--install"]);
  assert.equal(install.status, 0, install.stderr);
});

after(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("installer is idempotent and keeps an existing pre-commit line", () => {
  // Simulate the real repo's existing hook line, then re-install.
  const hook = path.join(dir, ".git", "hooks", "pre-commit");
  const before = readFileSync(hook, "utf8");
  writeFileSync(hook, before.replace("#!/bin/sh\n", "#!/bin/sh\ntrue # stand-in for twin-alias-precommit\n"), "utf8");
  const again = run("node", ["scripts/local-corpus-guard.mjs", "--install"]);
  assert.equal(again.status, 0);
  assert.match(again.stdout, /pre-commit: already installed; commit-msg: already installed/);
  const text = readFileSync(hook, "utf8");
  assert.match(text, /stand-in for twin-alias-precommit/);
  assert.equal(text.split("# local-corpus-guard").length - 1, 1);
  assert.match(readFileSync(path.join(dir, ".git", "hooks", "commit-msg"), "utf8"), /--commit-msg "\$1"/);
});

test("with no corpus present, an unrelated commit passes (and says the check is vacuous)", () => {
  write("docs/notes.md", "An ordinary note about the build, written today.\n");
  git("add", "docs/notes.md");
  const r = commit("Add an ordinary note");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /no local corpus on this machine/);
});

test("a force-added protected path is refused, even with no corpus", () => {
  write("resources/mcluhan-1979-heldout/stub.txt", "placeholder\n");
  git("add", "-f", "resources/mcluhan-1979-heldout/stub.txt");
  const r = commit("Try to commit a held-out stub");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /resources\/mcluhan-1979-heldout\/stub\.txt is under a protected in-copyright folder/);
  unstageAll();
  rmSync(path.join(dir, "resources"), { recursive: true, force: true });
});

test("build the invented local corpus", () => {
  write("characters/mcluhan-1969/journal/entries/e1.json", JSON.stringify({ id: "e1", question: "Interviewer's question (context, not his words): what happened at dawn?", transcript: CORPUS_LINE, tags: ["imported"] }, null, 2));
  write("characters/mcluhan-1969/witness/visitor.md", `# Witness\n\n${WITNESS_LINE}\n`);
  write("resources/mcluhan-1969/sources/piece.txt", `${SOURCE_LINE}\n`);
  write("resources/mcluhan-1969/routing.json", JSON.stringify({ rows: [{ id: "X-001", note: "metadata only" }] }));
  write("resources/mcluhan-1969-heldout/later.txt", `${HELDOUT_LINE}\n`);
  assert.equal(git("status", "--porcelain").trim(), "", "corpus folders must be ignored");
});

test("a staged file containing a corpus 8-gram is refused, with path and line only", () => {
  write("docs/essay.md", `Line one is fine.\nLine two is fine too.\nHere it is: ${SNIPPET}.\n`);
  git("add", "docs/essay.md");
  const r = commit("Add an essay");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /staged docs\/essay\.md shares 2 8-grams with the local in-copyright corpus at\s+lines? 3\b/);
  assertNoCorpusWords(r.stderr);
  unstageAll();
});

test("witness and staged-source text are corpus too; the source match spans a line break", () => {
  const w = WITNESS_LINE.split(" ").slice(0, 8).join(" ");
  const s = SOURCE_LINE.split(" ");
  write("docs/two.md", `${w}\n${s.slice(0, 4).join(" ")}\n${s.slice(4, 9).join(" ")}\n`);
  git("add", "docs/two.md");
  const r = commit("Add two");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /docs\/two\.md shares \d+ 8-grams? .* lines 1, 2\b/);
  assertNoCorpusWords(r.stderr);
  unstageAll();
});

test("a commit message containing a corpus 8-gram is refused", () => {
  write("docs/ok.md", "Nothing borrowed here at all.\n");
  git("add", "docs/ok.md");
  const r = commit(`Fix wording\n\nAs he put it, ${SNIPPET}.`);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /the commit message shares \d+ 8-grams? .* message line 3\b/);
  assertNoCorpusWords(r.stderr);
});

test("an unrelated commit passes with a corpus present (seven shared words are not eight)", () => {
  const seven = CORPUS_LINE.split(" ").slice(0, 7).join(" ");
  write("docs/ok.md", `Nothing borrowed here at all.\nOnly seven: ${seven} and then something else entirely.\n`);
  git("add", "docs/ok.md");
  const r = commit("Add an unrelated note");
  assert.equal(r.status, 0, r.stderr);
});

test("held-out files are never read into the index; metadata files are skipped", () => {
  write("docs/held.md", `${HELDOUT_LINE}\nX-001 metadata only, by id.\n`);
  git("add", "docs/held.md");
  const r = commit("Held-out text is not in the index");
  assert.equal(r.status, 0, r.stderr);
});

test("the index is cached under data/ and invalidated when a corpus file changes", () => {
  assert.ok(readFileSync(path.join(dir, "data", "local-corpus-guard", "index.key"), "utf8").trim().length === 64);
  const fresh = "an invented sentence about walnut shelves and a lantern that hummed whenever the radio played";
  write("characters/mcluhan-1969/witness/visitor.md", `# Witness\n\n${WITNESS_LINE}\n${fresh}\n`);
  write("docs/fresh.md", `${fresh}\n`);
  git("add", "docs/fresh.md");
  const r = commit("Should be refused after the corpus grew");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /docs\/fresh\.md shares/);
  unstageAll();
});
