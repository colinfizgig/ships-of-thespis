// The per-twin WORKSHOP PROFILE: everything about the workshop that is a
// property of the AUTHOR rather than of the machinery — canon and lexicon
// paths, band files, and the idioms the harness speaks to the dramaturg in.
//
// Why: the workshop was built hardcoded to Shakespeare; a second subject
// (an O'Neill twin is the candidate) needs the same machinery with a
// different manner. The extraction discipline is as-you-touch: whenever a
// change lands in a component, its author constants move here. The file is
// HAND-AUTHORED config beside the twin's spec (characters/<id>/
// workshop-profile.json) — never generated text, so corpus purity is
// untouched; absence of the file means the Shakespeare defaults below, so
// existing runs behave identically.
import { readFile } from "node:fs/promises";
import path from "node:path";

const DEFAULTS = {
  // Gate sources (the author's canon + the period lexicon feeds)
  canonPath: "resources/Complete works of Shakespeare.txt",
  donorDir: null, // defaults to characters/<id>/register-sources
  kjvPath: "resources/kjv.txt",
  metreBandsPath: "resources/metre-bands.json",
  arcBandsPath: "resources/arc-bands.json",
  // The idioms the harness speaks to the dramaturg in — HIS professional
  // vocabulary, not the machinery's (the harness-induced-anachronism
  // finding). {min}/{max} are filled from the arc band.
  idiom: {
    sceneLengthNote:
      "and mark, a scene of this house commonly runs {min} to {max} lines in the playing — let each scene carry its full weight of matter and people, not a sketch of it",
    castNote:
      "And remember the house is used to a full stage across an afternoon — a score of speaking parts and more, small people about the great ones: servants, officers, neighbours, musicians.",
    sourceOffer:
      "Your patron leaves the tale itself with the company in a written copy, for the scrivener to draw the matter from.",
  },
};

/** Load a twin's workshop profile, merged over the defaults, with the arc
 * band (if derivable) attached as profile.arc. Missing file = defaults. */
export async function loadProfile(root, twinId) {
  let overrides = {};
  try {
    overrides = JSON.parse(await readFile(path.join(root, "characters", twinId, "workshop-profile.json"), "utf8"));
  } catch { /* no profile: the Shakespeare defaults */ }
  const profile = { ...DEFAULTS, ...overrides, idiom: { ...DEFAULTS.idiom, ...(overrides.idiom || {}) }, twinId };
  profile.paths = {
    canonPath: path.join(root, profile.canonPath),
    donorDir: profile.donorDir ? path.join(root, profile.donorDir) : path.join(root, "characters", twinId, "register-sources"),
    kjvPath: path.join(root, profile.kjvPath),
    bandsPath: path.join(root, profile.metreBandsPath),
  };
  try {
    const bands = JSON.parse(await readFile(path.join(root, profile.arcBandsPath), "utf8"));
    profile.arc = bands.band || null;
  } catch { profile.arc = null; }
  return profile;
}

/** The gate options every driver used to hardcode. */
export const gateOptsFrom = (profile) => ({ ...profile.paths });

/** The scene-length reminder in the author's idiom, or null without a band. */
export function sceneLengthNote(profile) {
  const band = profile.arc?.medianSceneLines;
  if (!band) return null;
  return profile.idiom.sceneLengthNote.replace("{min}", band.min).replace("{max}", band.max);
}
