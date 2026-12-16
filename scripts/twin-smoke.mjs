// Smoke probes for a freshly minted twin: put each probe to the twin in a
// fresh conversation through the public chat route (the same request shape the
// witness interrogator uses), several runs each, and keep the replies.
//
//   node scripts/twin-smoke.mjs --twin <id> --probes-file <json> [--runs 3] [--out <json>] [--print]
//
// The probes file is a JSON array of { "id": "...", "text": "..." } (an entry
// holding only a "provenance" line is skipped). It is a
// seats-side file: a probe may name things the twin has never met, so it must
// never be kept inside characters/<id>/. Replies are model-written; the output
// goes under data/eval/<id>/ and nowhere near the journal. Without --print
// only lengths are shown.
//
// The output header records the recall condition: the twin's specVersion and
// the embedder the chat route would use for dossier recall ("off" when
// retrieval is disabled in settings, "none" when no embedder resolves). The
// route does not report its embedder, so this script resolves it with the
// route's own rule (resolveEmbedder, then drop a cloud embedder for a corpus
// that must stay local). Each result records how many notes were recalled for
// that reply, counted from the route's `recalled` events — the count only,
// never the note text. Score the output with scripts/smoke-score.mjs.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Read a chat SSE body: the twin's final reply (the last `speaker_done`, so a
 * retake replaces the first take) and the number of notes recalled for it.
 * `recalled` is null when the body holds no `speaker_done` at all.
 */
export function parseChatStream(body, speakerId = null) {
  let reply = "";
  let done = false;
  let recalled = 0;
  for (const line of String(body || "").split("\n")) {
    if (!line.startsWith("data:")) continue;
    let event;
    try { event = JSON.parse(line.slice(5)); } catch { continue; /* partial */ }
    if (!event || typeof event !== "object") continue;
    if (speakerId && event.speaker && event.speaker !== speakerId) continue;
    if (event.type === "speaker_done") { reply = typeof event.text === "string" ? event.text : ""; done = true; }
    if (event.type === "recalled" && Array.isArray(event.items)) recalled += event.items.length;
  }
  return { reply, recalled: done ? recalled : null };
}

/**
 * The recall condition as one string, by the chat route's rule: retrieval off
 * in settings → "off"; no embedder → "none"; a non-Ollama embedder for a twin
 * whose corpus requires a local embed seat → "none" (the route drops it);
 * otherwise the embedder id.
 */
export function describeEmbedder({ settings = {}, embedder = null, requiresLocalEmbed = false } = {}) {
  if (settings?.retrieval?.enabled === false) return "off";
  if (!embedder || !embedder.id) return "none";
  if (requiresLocalEmbed && !String(embedder.id).startsWith("ollama:")) return "none";
  return String(embedder.id);
}

/**
 * The probes from a probes file: a JSON array of { id, text } (or an object
 * with a `probes` array). An array element holding only a `provenance` line
 * is skipped; any other element without a string id and text is an error.
 */
export function normalizeProbes(json) {
  const list = Array.isArray(json) ? json : Array.isArray(json?.probes) ? json.probes : null;
  if (!list) throw new Error("probes file: expected an array of { id, text }");
  const probes = [];
  for (const [i, entry] of list.entries()) {
    if (entry && typeof entry === "object" && Object.keys(entry).every((k) => k === "provenance")) continue;
    if (!entry || typeof entry.id !== "string" || !entry.id || typeof entry.text !== "string" || !entry.text.trim()) throw new Error(`probes file: entry ${i} needs a string id and text`);
    probes.push(entry);
  }
  if (!probes.length) throw new Error("probes file: no probes");
  return probes;
}

function result(probe, run, seconds, error, parsed) {
  return { probe: probe.id, run, seconds, error, recalled: error ? null : parsed.recalled, reply: parsed.reply };
}

async function main() {
  const argv = process.argv.slice(2);
  const SERVER = process.env.SERVER || "http://localhost:3000";
  const value = (flag, fallback = "") => { const i = argv.indexOf(flag); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback; };
  const twinId = value("--twin");
  const probesFile = value("--probes-file");
  const runs = Math.max(1, Number(value("--runs", "3")) || 3);
  const print = argv.includes("--print");
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(twinId) || !probesFile) { console.error("usage: node scripts/twin-smoke.mjs --twin <id> --probes-file <json> [--runs 3] [--out <json>] [--print]"); process.exit(2); }
  if (path.resolve(probesFile).startsWith(path.join(ROOT, "characters") + path.sep)) { console.error("the probes file must not live under characters/"); process.exit(2); }
  const probes = normalizeProbes(JSON.parse(await readFile(probesFile, "utf8")));
  const out = value("--out") || path.join(ROOT, "data", "eval", twinId, `smoke-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const log = (line) => console.error(`[smoke] ${line}`);

  // Warm the local voice (CLAUDE.md rule 24): the reload outlives the first request.
  const { getSettings } = await import(new URL("../server/lib/settings.js", import.meta.url));
  const settings = await getSettings();
  const model = settings?.local?.model;
  const baseUrl = (settings?.local?.baseUrl || "http://localhost:11434").replace(/\/$/, "");
  if (model) {
    log(`warming ${model} …`);
    try { await fetch(`${baseUrl}/api/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model, prompt: "warm", stream: false, keep_alive: "45m", options: { num_predict: 1 } }) }); } catch (error) { log(`warm failed: ${error.message}`); }
  }

  // The recall condition: spec version and the embedder the route would use.
  let specVersion = null;
  try { specVersion = JSON.parse(await readFile(path.join(ROOT, "characters", twinId, "manifest.json"), "utf8"))?.twin?.specVersion || null; } catch { specVersion = null; }
  let embedderId = "none";
  try {
    const { resolveEmbedder } = await import(new URL("../server/lib/retrieval.js", import.meta.url));
    const { readConsent, corpusSeatRequiresLocal } = await import(new URL("../server/lib/twin/consent.js", import.meta.url));
    const consent = await readConsent(twinId).catch(() => null);
    const embedder = settings?.retrieval?.enabled === false ? null : await resolveEmbedder(settings);
    embedderId = describeEmbedder({ settings, embedder, requiresLocalEmbed: Boolean(consent && corpusSeatRequiresLocal(consent, "embed")) });
  } catch (error) { log(`embedder not resolved: ${error.message}`); embedderId = "none"; }
  log(`spec ${specVersion || "?"}, voice ${model || "?"}, embedder ${embedderId}`);

  async function ask(text, sessionId) {
    const response = await fetch(`${SERVER}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ figureId: twinId, sessionId, messages: [{ role: "user", text }], scenario: { encounterMode: "testimony", director: { review: true } } }),
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`chat: ${response.status} ${body.slice(0, 200)}`);
    return parseChatStream(body, twinId);
  }

  const results = [];
  for (const probe of probes) for (let run = 1; run <= runs; run += 1) {
    const started = Date.now();
    let parsed = { reply: "", recalled: null }, error = null;
    try { parsed = await ask(probe.text, `smoke:${twinId}:${probe.id}:${run}:${Date.now() % 100000}`); } catch (e) { error = String(e.message || e); }
    const seconds = Math.round((Date.now() - started) / 1000);
    results.push(result(probe, run, seconds, error, parsed));
    log(`${probe.id} run ${run}: ${error ? `ERROR ${error}` : `${parsed.reply.length} chars, ${parsed.recalled ?? 0} recalled`} (${seconds}s)`);
    if (print && parsed.reply) console.log(`--- ${probe.id} #${run}\n${parsed.reply}\n`);
  }
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify({
    provenance: "MACHINE-WRITTEN replies from a model performing the twin. Not the subject's words. Never enters a journal, dossier or witness pile.",
    twin: twinId,
    specVersion,
    voiceModel: model,
    embedder: embedderId,
    embedderNote: "resolved by the smoke script with the chat route's rule; the route does not report its embedder. results[].recalled counts the notes recalled for that reply (text never kept).",
    at: new Date().toISOString(),
    probes,
    results,
  }, null, 2), "utf8");
  log(`written ${path.relative(ROOT, out)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
