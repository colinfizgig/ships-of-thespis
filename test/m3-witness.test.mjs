// Witness installer and seat view (McLuhan spec §6), on invented fixtures only.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { transformWitness, resolveCandidate, splitWitness, acceptHeader, sha256 } from "../scripts/install-witness.mjs";
import { seatView, perSourceFor } from "../scripts/witness-seat-view.mjs";

const CAVEAT = "An invented caveat: the writer met the subject twice (X-001, 1901); stance mixed.";
const header = (eol) =>
  [
    "# Witness source: Invented Author, *Invented Piece* (Nowhere Gazette, 1901) — COMPLETE",
    "",
    "SOURCE: X-001. Vault: raw/witness/invented.md.",
    "",
    "[CAVEAT — DRAFT — for the project lead to edit]",
    CAVEAT,
    "[END OF CAVEAT — invented closing wording, kept as written]",
    "",
  ].join(eol);
const BODY = "=== [X-001.01 Invented Author, Invented Piece] ===\r\n\r\nLorem [ipsum] dolor — DRAFT in the body stays.\r\nA second line, with “curly” quotes and é.\r\n";
const fixture = (eol = "\r\n", bom = true) => Buffer.concat([bom ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0), Buffer.from(header(eol) + BODY, "utf8")]);

test("body bytes are unchanged and the record proves it", () => {
  for (const [eol, bom] of [["\r\n", true], ["\n", false]]) {
    const src = fixture(eol, bom);
    const { out, record } = transformWitness(src, "2026-12-15");
    const before = splitWitness(src).body;
    assert.ok(out.subarray(out.length - before.length).equals(before));
    assert.equal(record.bodySha256Before, sha256(before));
    assert.equal(record.bodySha256After, record.bodySha256Before);
    assert.equal(record.bodyEqual, true);
    assert.equal(record.bom, bom);
    assert.equal(record.installedSha256, sha256(out));
    // a BOM, if any, is kept
    assert.equal(out[0] === 0xef, bom);
  }
});

test("DRAFT marker and brackets go, the caveat wording stays, the note is added", () => {
  const { out } = transformWitness(fixture(), "2026-12-15");
  const text = out.toString("utf8");
  const head = text.slice(0, text.indexOf("=== [X-001.01"));
  assert.ok(!head.includes("DRAFT"));
  assert.ok(!head.includes("for the project lead to edit"));
  assert.ok(head.includes("\r\nCAVEAT — caveat accepted by the owner 2026-12-15\r\n"));
  assert.ok(head.includes(`\r\n${CAVEAT}\r\n`));
  assert.ok(head.includes("\r\nEND OF CAVEAT — invented closing wording, kept as written\r\n"));
  assert.ok(!/^\[/m.test(head), "no bracketed header line remains");
  // the title, provenance and everything else in the header are unchanged
  const src = fixture().toString("utf8");
  const srcLines = src.split("\r\n");
  const outLines = text.split("\r\n");
  assert.equal(outLines.length, srcLines.length);
  const changed = srcLines.map((l, i) => (l === outLines[i] ? null : i)).filter((i) => i !== null);
  assert.deepEqual(changed, [4, 6]);
  // body text that happens to say DRAFT is not touched
  assert.ok(text.includes("DRAFT in the body stays."));
});

test("refuses a header without exactly one DRAFT caveat or end line", () => {
  assert.throws(() => acceptHeader("# t\n\nno caveat here\n", "2026-12-15"), /exactly one DRAFT/);
  const twoEnds = Buffer.from(header("\n") + "[END OF CAVEAT — again]\n" + "body\n", "utf8");
  assert.throws(() => transformWitness(twoEnds, "2026-12-15"), /exactly one end-of-caveat/);
  const noEnd = Buffer.from("# t\n\n[CAVEAT — DRAFT — for the project lead to edit]\ncaveat\n\nbody\n", "utf8");
  assert.throws(() => transformWitness(noEnd, "2026-12-15"), /exactly one end-of-caveat/);
});

test("refuses a file not in the candidate folder", () => {
  const base = mkdtempSync(path.join(tmpdir(), "m3-witness-"));
  const candidates = path.join(base, "witness");
  const other = path.join(base, "elsewhere");
  mkdirSync(candidates);
  mkdirSync(other);
  writeFileSync(path.join(candidates, "good.md"), fixture());
  writeFileSync(path.join(other, "outside.md"), fixture());
  writeFileSync(path.join(candidates, "notes.txt"), "x");
  assert.equal(path.basename(resolveCandidate(candidates, "good.md")), "good.md");
  assert.throws(() => resolveCandidate(candidates, "outside.md"), /not in the candidate folder/);
  assert.throws(() => resolveCandidate(candidates, "../elsewhere/outside.md"), /not a plain \.md file name/);
  assert.throws(() => resolveCandidate(candidates, path.join(other, "outside.md")), /not a plain \.md file name/);
  assert.throws(() => resolveCandidate(candidates, "notes.txt"), /not a plain \.md file name/);
  assert.throws(() => resolveCandidate(candidates, "missing.md"), /not in the candidate folder/);
  // a link inside the folder that points out of it is refused too (where links can be made)
  try {
    symlinkSync(path.join(other, "outside.md"), path.join(candidates, "link.md"));
    assert.throws(() => resolveCandidate(candidates, "link.md"), /outside the candidate folder/);
  } catch (error) {
    if (!/EPERM|EACCES/.test(String(error?.code))) throw error;
  }
});

test("seat-view arithmetic: one budget split evenly, cut from each head, no redistribution", () => {
  const files = [
    { name: "c.md", text: "z".repeat(50) },
    { name: "a.md", text: "x".repeat(10) },
    { name: "b.md", text: `${"h".repeat(5)}\n=== [X-001.01] ===\n${"p".repeat(20)}\n=== [X-001.02] ===\n${"q".repeat(20)}` },
  ];
  assert.equal(perSourceFor(100, 3), 33);
  assert.equal(perSourceFor(100, 0), 100);
  const v = seatView(files, 100);
  assert.equal(v.perSource, 33);
  assert.deepEqual(v.rows.map((r) => r.file), ["a.md", "b.md", "c.md"]);
  const [a, b, c] = v.rows;
  assert.deepEqual([a.chars, a.read, a.cut, a.unused], [10, 10, false, 23]);
  assert.equal(b.chars, 6 + 19 + 21 + 19 + 20);
  assert.deepEqual([b.read, b.cut, b.cutAt], [33, true, 33]);
  assert.equal(b.cutPct, Math.round((1000 * 33) / b.chars) / 10);
  assert.deepEqual(b.pieces.map((p) => [p.id, p.start, p.chars, p.read]), [["X-001.01", 6, 40, 27], ["X-001.02", 46, 39, 0]]);
  assert.deepEqual([c.read, c.cutAt, c.cutPct], [33, 33, 66]);
  assert.equal(v.readTotal, 10 + 33 + 33);
  assert.equal(v.unusedTotal, 23);
  // the spec's case: five files at 400,000 → 80,000 each; at 30,000 → 6,000 each
  assert.equal(perSourceFor(400000, 5), 80000);
  assert.equal(perSourceFor(30000, 5), 6000);
  assert.equal(perSourceFor(400000, 6), 66666);
  // a BOM counts as one character, as readFile(…, "utf8") leaves it
  assert.equal(seatView([{ name: "x.md", text: "﻿ab" }], 10).rows[0].chars, 3);
});
