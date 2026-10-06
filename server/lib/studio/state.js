// State utilisation (spec D5, the state ledger, measured whole-game): every
// variable should be written by some choice the player can reach AND read by
// something later. Written-never-read is a promise the game breaks silently
// (a choice that claims to matter and doesn't). Read-never-written gates
// content no player can ever see, or is a constant dressed as a variable.
//
// "Written" is DYNAMIC: the walker saw the value differ from its starting
// value in some reachable state. "Read" is STATIC: the source mentions the
// variable anywhere other than its declaration or the left side of an
// assignment (conditions, inline prints, expressions, choice guards).

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function stripComments(source) {
  return String(source || "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Count read sites for each variable in the source. */
export function variableReads(source, variables) {
  const lines = stripComments(source).split("\n");
  const reads = Object.fromEntries(variables.map((v) => [v, 0]));
  for (const raw of lines) {
    let line = raw;
    for (const v of variables) {
      const name = escapeRe(v);
      // Declaration: VAR x = ... / CONST x = ... — the initialiser can read
      // other variables, so only the declared name is removed.
      line = line.replace(new RegExp(`^\\s*(VAR|CONST)\\s+${name}\\s*=`), " = ");
      // Assignment targets: ~ x = / ~ x += / ~ x -= / ~ x++ / ~ x--
      line = line.replace(new RegExp(`(~\\s*)${name}\\s*(\\+\\+|--|[+\\-*/]?=(?!=))`), "$1 $2");
    }
    for (const v of variables) {
      const hits = line.match(new RegExp(`(^|[^\\w.])${escapeRe(v)}(?![\\w])`, "g"));
      if (hits) reads[v] += hits.length;
    }
  }
  return reads;
}

/**
 * @param {string} source     the ink source
 * @param {{ variables: string[], varValues: Record<string, unknown[]> }} walk  exploreExhaustive output
 */
export function stateUtilisation(source, walk) {
  const reads = variableReads(source, walk.variables);
  const rows = walk.variables.map((v) => {
    const values = walk.varValues[v] || [];
    const changed = new Set(values.map((x) => JSON.stringify(x))).size > 1;
    return { variable: v, changed, reads: reads[v], values: values.slice(0, 8) };
  });
  const used = rows.filter((r) => r.changed && r.reads > 0).length;
  return {
    variables: rows.length,
    utilisation: rows.length ? +(used / rows.length).toFixed(3) : null,
    writtenNeverRead: rows.filter((r) => r.changed && r.reads === 0).map((r) => r.variable),
    readNeverWritten: rows.filter((r) => !r.changed && r.reads > 0).map((r) => r.variable),
    inert: rows.filter((r) => !r.changed && r.reads === 0).map((r) => r.variable),
    rows,
  };
}
