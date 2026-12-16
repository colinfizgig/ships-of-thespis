// Shape checks on the mcluhan-1969 claims register (spec §7). The register
// lives in a git-ignored folder, so the test skips where it is absent.
// It reads ids, statuses and digits only; it prints no claim text.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, "characters", "mcluhan-1969", "claims.json");
const STATUSES = new Set(["attested", "contested", "false-or-apocryphal"]);
// The two boundary statements the design requires may name the year after the boundary.
const BOUNDARY_ENTRIES = new Set(["temporal-boundary-1969", "benchmark-leakage-rule"]);
// The spec names this id; it is the only other place the digits may appear.
const SPEC_IDS = new Set(["heldout-pre1970"]);
const LATE_YEAR = /(?<!\d)(19[7-9]\d|2\d{3})(?!\d)/;

test("mcluhan-1969 claims register: parses, unique ids, graded statuses, no later year", { skip: !existsSync(FILE) && "register not on this machine" }, () => {
  const register = JSON.parse(readFileSync(FILE, "utf8"));
  assert.ok(Array.isArray(register.claims) && register.claims.length > 0);
  const ids = register.claims.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
  for (const c of register.claims) {
    assert.ok(STATUSES.has(c.status), `${c.id}: status`);
    for (const k of ["id", "claim", "sources", "guidance"]) assert.equal(typeof c[k], "string", `${c.id}: ${k}`);
    if (BOUNDARY_ENTRIES.has(c.id)) continue;
    for (const k of ["claim", "sources", "guidance", "note"]) if (c[k]) assert.ok(!LATE_YEAR.test(c[k]), `${c.id}.${k}: a year after the boundary`);
    if (!SPEC_IDS.has(c.id)) assert.ok(!LATE_YEAR.test(c.id), `${c.id}: id`);
  }
  assert.ok(!LATE_YEAR.test(register.note || ""), "top-level note");
  for (const id of ["temporal-boundary-1969", "benchmark-leakage-rule", "copyright-and-local-only-exception", "later-concepts"]) assert.ok(ids.includes(id), id);
});
