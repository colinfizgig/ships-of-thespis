// The promise ledger, shared by the live engine and the retroactive script.
//
// Premise drift is the failure this exists for: The Glass Full lost its
// soul-showing mirror, its promised clown, and its pitched climax with no
// gate noticing — and by the time the retroactive reading asked, the play's
// tone had hardened and the dramaturg (coherently) struck all three. The
// clown died at BRIEF time, not at review time: the promise lived in the
// scenario and never entered any scene's brief. So the live engine extracts
// the promises at scenario time, reminds the dramaturg of unlanded ones at
// each act boundary — while the tone is still wet — and audits each banked
// scene so the reminders stay current.
export const EXTRACT_SYSTEM = `You read planning documents for a stage play and list the CONCRETE PROMISES they make about what the finished play will contain. A promise is specific and checkable on stage: a device or wonder that must be SHOWN working (not merely talked about), a named character turn or piece of comic business, a promised scene or climax. General tone, theme, or structure notes are NOT promises. Never invent; only list what the text commits to. Return JSON only.`;

export const AUDIT_SYSTEM = `You are auditing one scene of a play against a list of promises made in its planning. For each promise, decide whether THIS SCENE DRAMATIZES it ON STAGE: the thing happens in action or speech performed before the audience. A promise that is merely reported, remembered, discussed, or foreshadowed in the scene is NOT staged by it. Be strict. Return JSON only: { "staged": [{ "id": "p1", "evidence": "one sentence quoting or citing the moment" }] } — an empty list if nothing on the list is staged here.`;

const SHAPE = { promises: [{ text: "the promise in one sentence, concrete", window: "the act (1-5) by which it should have landed, as a number" }] };

async function askModel({ provider, system, user, maxTokens, deps }) {
  const raw = await deps.providers.chatCompletion({ provider, system, messages: [{ role: "user", content: user }], maxTokens, stream: true, onDelta: () => {} });
  const { parsed } = await deps.parseWithRepair({ raw, provider });
  return parsed;
}

/** Extract the promise list from the pitch and the dramaturg's own vetting +
 * scenario. Sources are those texts only — never the canon, never a scholar. */
export async function extractPromises({ pitch, vetProse = "", scenarioProse = "", deps }) {
  const utility = await deps.providers.resolveActive(deps.settings, "utility");
  const fromOne = async (sourceName, text) => {
    if (!String(text || "").trim()) return [];
    const parsed = await askModel({
      provider: utility,
      system: EXTRACT_SYSTEM,
      user: `List the concrete promises in this ${sourceName}.\n\nReturn exactly this shape:\n${JSON.stringify(SHAPE, null, 2)}\n\n=== THE ${sourceName.toUpperCase()} ===\n${text}`,
      maxTokens: 3000,
      deps,
    });
    return (parsed?.promises || []).filter((p) => p && p.text).map((p) => ({ text: String(p.text), window: Number(p.window) || 5, source: sourceName }));
  };
  const promises = [
    ...(await fromOne("pitch", pitch)),
    ...(await fromOne("scenario", `${vetProse}\n\n${scenarioProse}`)),
  ].map((p, i) => ({ id: `p${i + 1}`, ...p, landedIn: [], evidence: {} }));
  return promises;
}

/** Audit one scene's text against the given promises (usually the unlanded
 * ones); mutates landedIn/evidence on hits and returns the staged ids. */
export async function auditScene({ promises, text, label, judge, deps }) {
  if (!promises.length || !String(text || "").trim()) return [];
  const provider = judge || await deps.providers.resolveActive(deps.settings, "voice");
  const promiseList = promises.map((p) => `${p.id}: ${p.text}`).join("\n");
  const parsed = await askModel({
    provider,
    system: AUDIT_SYSTEM,
    user: `=== THE PROMISES ===\n${promiseList}\n\n=== ${label} ===\n${text}`,
    maxTokens: 3000,
    deps,
  });
  const staged = [];
  for (const hit of parsed?.staged || []) {
    const p = promises.find((x) => x.id === hit.id);
    if (p) { p.landedIn.push(label); p.evidence[label] = String(hit.evidence || ""); staged.push(p.id); }
  }
  return staged;
}

/** The unlanded, unstruck promises of a run's ledger. */
export const unlandedOf = (ledger) => (ledger?.promises || []).filter((p) => !p.landedIn.length && !p.struck);

/** The act-boundary reminder, in the patron's plain register. Returns null
 * when there is nothing to remind of. */
export function actBoundaryNote(ledger, act) {
  const open = unlandedOf(ledger).filter((p) => p.window <= act + 1);
  if (!open.length) return null;
  const list = open.slice(0, 3).map((p) => p.text).join(" Also: ");
  return `Before this act, mark: these promised matters are not yet upon any stage — ${list} If a scene of this act should carry one, place it in your direction; if the play is better without it, say so plainly.`;
}
