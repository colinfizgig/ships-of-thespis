// Where studio output lives, and the header every generated file carries.
// Output goes to data/studio/<game-id>/ (data/ is gitignored), and
// scripts/studio-guard.mjs fails if any of it is ever tracked or leaks into
// a place the designer, the pen, the house or the judge reads from
// (spec Part G).
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const SAFE_ID = /^[a-z0-9-]{1,60}$/;

/** Engine-level backstop: a crafted id must never let a file be written
 * outside data/studio/. */
export function gameDir(root, gameId) {
  if (!SAFE_ID.test(String(gameId))) throw new Error(`unsafe studio id: ${gameId}`);
  return path.join(root, "data", "studio", gameId);
}

/** The provenance header, as an ink block comment so the file still
 * compiles. It names the seats and spec versions, and says in plain words
 * that a machine wrote the text. */
export function provenanceHeader({ gameId, seats = {}, specVersions = {}, note = "" } = {}) {
  const seatLine = Object.entries(seats).map(([seat, model]) => `${seat}: ${model}`).join("; ") || "unrecorded";
  const specLine = Object.entries(specVersions).map(([k, v]) => `${k} ${v}`).join("; ") || "unrecorded";
  return [
    "/* GENERATED TEXT — WRITTEN BY A MACHINE.",
    `   Studio mode game "${gameId}". Seats: ${seatLine}. Specs: ${specLine}.`,
    "   No twin, consultant or living person wrote this, and none of it may",
    "   enter a character package, a designer or pen spec, a house persona,",
    "   or a judge rubric. See docs/experiments/game-designer-studio.md.",
    note ? `   ${note}` : null,
    "*/",
    "",
  ].filter((l) => l !== null).join("\n");
}

/** Write a generated ink file with its provenance header first. */
export async function writeGeneratedInk(root, gameId, relPath, ink, meta = {}) {
  const dir = gameDir(root, gameId);
  const file = path.join(dir, relPath);
  if (!file.startsWith(dir + path.sep)) throw new Error(`path escapes the game directory: ${relPath}`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, provenanceHeader({ gameId, ...meta }) + String(ink).trim() + "\n", "utf8");
  return file;
}
