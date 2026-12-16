// The voice and utility seats a measurement run spoke through, for its
// summary header. Resolved with the server's own rule (providers.js
// describeSeats → resolveProviders), not guessed from settings.local.model,
// which is wrong whenever the voice is a cloud provider.
//
// Summary fields written (added beside the old ones; `voiceModel` keeps its
// name and stays a plain model id so scripts/witness-replay-diff.mjs and old
// summary files read the same way):
//   voiceModel           the voice seat's model id (or null if unresolved)
//   voice                { kind, model, contextTokens, effort?, maxTokens? }
//   utility              the same for the utility seat
//   utilityFollowsVoice  true when utility routing is off (the voice does everything)
//   seatsError           why the seats could not be resolved, when they could not

/** Summary fields from a describeSeats() result. Pure. */
export function seatFields(seats) {
  const voice = seats?.voice || null;
  const out = {
    voiceModel: voice?.model || null,
    voice,
    utility: seats?.utility || null,
    utilityFollowsVoice: seats?.utilityFollowsVoice ?? null,
  };
  if (seats?.error) out.seatsError = seats.error;
  return out;
}

/** One line for a log: "voice anthropic/claude-sonnet-5-5 (effort low, max_tokens 12000) · utility ollama/gemma4:26b". */
export function describeSeatLine(fields) {
  const one = (seat) => {
    if (!seat) return "?";
    const extra = seat.kind === "anthropic" ? ` (effort ${seat.effort ?? "default"}, max_tokens ${seat.maxTokens ?? "?"})` : "";
    return `${seat.kind}/${seat.model}${extra}`;
  };
  if (fields.seatsError) return `seats unresolved: ${fields.seatsError}`;
  return `voice ${one(fields.voice)} · utility ${fields.utilityFollowsVoice ? "(follows voice)" : one(fields.utility)}`;
}

/** The distinct Ollama models among the seats: what a warm-up should load. Pure. */
export function warmTargets(fields) {
  const models = [];
  for (const seat of [fields.voice, fields.utility]) {
    if (seat?.kind === "ollama" && seat.model && !models.includes(seat.model)) models.push(seat.model);
  }
  return models;
}

/** Resolve the seats as the server would. */
export async function resolveRunSeats(settings) {
  const { describeSeats } = await import(new URL("../../server/lib/providers.js", import.meta.url));
  return seatFields(await describeSeats(settings));
}

/**
 * Warm each local Ollama seat (CLAUDE.md rule 24): the reload outlives the
 * first request. A cloud seat needs no warming.
 */
export async function warmSeats(fields, settings, log = () => {}) {
  const baseUrl = (settings?.local?.baseUrl || "http://localhost:11434").replace(/\/v1\/?$/, "").replace(/\/$/, "");
  for (const model of warmTargets(fields)) {
    log(`warming ${model} …`);
    const started = Date.now();
    try {
      await fetch(`${baseUrl}/api/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model, prompt: "warm", stream: false, keep_alive: "45m", options: { num_predict: 1 } }) });
      log(`  warm in ${Math.round((Date.now() - started) / 1000)}s`);
    } catch (error) {
      log(`  warm failed: ${String(error?.message || error).slice(0, 120)}`);
    }
  }
}
