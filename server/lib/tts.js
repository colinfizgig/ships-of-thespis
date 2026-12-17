// Local synthetic speech for a character's replies.
//
// A character has a voice when data/voice/<id>/voice.json carries a `service`
// block. The block names a local speech service (a Python script run by a
// given interpreter, on a loopback port) that this module starts lazily as a
// child process — never at server start — and stops with the Node process.
// The service exits by itself after its idle time; the next request starts it
// again. Clips are cached on disk as data/voice/<id>/spoken/SYNTHETIC_*.wav.
//
// Nothing here logs request text, and nothing leaves the machine: the only
// network calls are to 127.0.0.1.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const MAX_CHARS = 600;
export const VOICE_LABEL = "Synthetic voice";
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ENGINE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const CACHE_VERSION = 1;

const defaults = {
  root: null, // directory holding data/voice and the base for relative paths; null = process.cwd()
  startTimeoutMs: 150_000,
  speakTimeoutMs: 180_000,
  healthPollMs: 500,
};
let options = { ...defaults };

/** Tests and scripts: override the data root and timeouts. Call with no argument to reset. */
export function configureTts(next = {}) {
  options = { ...defaults, ...next };
}

const root = () => options.root || process.cwd();
const voiceDir = (id) => path.join(root(), "data", "voice", id);

function err(message, statusCode, reason) {
  return Object.assign(new Error(message), { statusCode, ...(reason ? { reason } : {}) });
}

export function assertVoiceId(id) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) throw err("Invalid character id", 400);
  return id;
}

// ---------------------------------------------------------------- cleaning

/**
 * Text as it should be spoken. Drops *asterisked action beats* (the same
 * single-asterisk rule the chat view renders as stage directions), strips
 * markdown, and normalises characters the speech model reads badly. Returns
 * "" when nothing speakable is left.
 */
export function cleanForSpeech(input) {
  if (typeof input !== "string") return "";
  let t = input.replace(/\r\n?/g, "\n");
  // Code blocks and inline code are not speech.
  t = t.replace(/```[\s\S]*?```/g, " ");
  t = t.replace(/`([^`\n]*)`/g, "$1");
  // Markdown strong/strike (double markers) keep their words...
  t = t.replace(/\*\*([^*\n]+)\*\*/g, "$1");
  t = t.replace(/__([^_\n]+)__/g, "$1");
  t = t.replace(/~~([^~\n]+)~~/g, "$1");
  // ...single-asterisk spans are action beats and are not spoken.
  t = t.replace(/\*[^*\n]+\*/g, " ");
  // Images, links, bare URLs.
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  t = t.replace(/\b(?:https?:\/\/|www\.)\S+/gi, " ");
  t = t.replace(/<[^>\n]+>/g, " ");
  // Line-level markdown: headings, quotes, bullets, rules, numbered items.
  t = t
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, "")
        .replace(/^\s*>+\s?/, "")
        .replace(/^\s*(?:[-*+•]\s+)/, "")
        .replace(/^\s*\d{1,3}[.)]\s+/, "")
        .replace(/^\s*(?:[-*_]\s*){3,}$/, "")
        .trim(),
    )
    .filter(Boolean)
    // A line that ends without punctuation would run on into the next one.
    .map((line) => (/[.!?;:,…]["'”’)\]]*$/.test(line) ? line : `${line}.`))
    .join(" ");
  // Emphasis with single underscores around words.
  t = t.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, "$1$2");
  // Typography the model reads badly.
  t = t
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″«»]/g, '"')
    .replace(/…/g, "...")
    .replace(/\s*[—–―]\s*/g, ", ")
    .replace(/\s+--+\s+/g, ", ")
    .replace(/[  -​  　]/g, " ")
    .replace(/&/g, " and ")
    .replace(/%/g, " percent")
    .replace(/[/\\|]/g, " ");
  // Anything that is not a letter, digit, mark or ordinary punctuation goes.
  t = t.replace(/[^\p{L}\p{M}\p{N}\s.,;:!?'"()\-]/gu, " ");
  t = t.replace(/\(\s*\)/g, " ");
  t = t.replace(/\s+/g, " ");
  t = t.replace(/\s+([.,;:!?])/g, "$1");
  t = t.replace(/([,;:])(?:\s*[,;:])+/g, "$1");
  t = t.replace(/^[\s.,;:!?-]+/, "");
  t = t.trim();
  return /[\p{L}\p{N}]/u.test(t) ? t : "";
}

// ---------------------------------------------------------------- config

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** voice.json for a character: {ok:true, voice} or {ok:false, reason, detail?}. */
export function loadVoice(id) {
  assertVoiceId(id);
  const dir = voiceDir(id);
  const file = path.join(dir, "voice.json");
  if (!existsSync(file)) return { ok: false, reason: "no-voice" };
  let config;
  try {
    config = readJson(file);
  } catch {
    return { ok: false, reason: "misconfigured", detail: "voice.json is not valid JSON" };
  }
  const s = config && typeof config.service === "object" ? config.service : null;
  if (!s) return { ok: false, reason: "no-voice" };
  const problem = (detail) => ({ ok: false, reason: "misconfigured", detail });
  if (typeof s.engine !== "string" || !ENGINE_PATTERN.test(s.engine)) return problem("service.engine is missing or invalid");
  if (typeof s.python !== "string" || !s.python) return problem("service.python is missing");
  if (typeof s.script !== "string" || !s.script) return problem("service.script is missing");
  if (!Number.isInteger(s.port) || s.port < 1024 || s.port > 65535) return problem("service.port must be 1024-65535");
  if (typeof s.notice !== "string" || !s.notice.trim()) return problem("service.notice is missing");
  const ref = s.reference && typeof s.reference === "object" ? s.reference : null;
  if (!ref || typeof ref.clip !== "string" || typeof ref.textFile !== "string" || !Array.isArray(ref.textPath)) {
    return problem("service.reference needs clip, textFile and textPath");
  }
  if (s.settings !== undefined && (typeof s.settings !== "object" || s.settings === null || Array.isArray(s.settings))) {
    return problem("service.settings must be an object");
  }
  const resolve = (p) => (path.isAbsolute(p) ? p : path.join(root(), p));
  const paths = {
    config: file,
    python: resolve(s.python),
    script: resolve(s.script),
    clip: resolve(ref.clip),
    textFile: resolve(ref.textFile),
    spoken: path.join(dir, "spoken"),
  };
  if (!existsSync(paths.python)) return problem("the speech interpreter (service.python) was not found");
  if (!existsSync(paths.script)) return problem("the speech service script (service.script) was not found");
  if (!existsSync(paths.clip)) return problem("the reference clip was not found");
  if (!existsSync(paths.textFile)) return problem("the reference transcript file was not found");
  const idleMinutes = Number.isFinite(s.idleMinutes) && s.idleMinutes > 0 ? s.idleMinutes : 20;
  const env = {};
  if (s.env && typeof s.env === "object") for (const [k, v] of Object.entries(s.env)) env[k] = String(v);
  return {
    ok: true,
    voice: {
      id,
      engine: s.engine,
      port: s.port,
      notice: s.notice.trim(),
      seed: Number.isInteger(s.seed) ? s.seed : 1234,
      idleMinutes,
      settings: s.settings || {},
      weights: s.weights || {},
      refTextPath: ref.textPath,
      env,
      paths,
    },
  };
}

// Content hashes of the reference clip and transcript, keyed by path + mtime +
// size, so the cache key changes when either file does. The transcript itself
// is read only to hash it; it is never logged or returned.
const fileHashes = new Map();
function fileHash(file, pick) {
  const st = statSync(file);
  const key = `${file}|${st.mtimeMs}|${st.size}|${pick ? JSON.stringify(pick) : ""}`;
  if (fileHashes.has(key)) return fileHashes.get(key);
  let bytes = readFileSync(file);
  if (pick) {
    let node = JSON.parse(bytes.toString("utf8"));
    for (const k of pick) node = node?.[k];
    bytes = Buffer.from(typeof node === "string" ? node : "", "utf8");
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  fileHashes.set(key, digest);
  return digest;
}

/** Everything that changes the audio for a given cleaned text. */
export function clipKey(voice, cleaned) {
  const material = {
    v: CACHE_VERSION,
    engine: voice.engine,
    text: cleaned,
    seed: voice.seed,
    settings: Object.fromEntries(Object.entries(voice.settings).sort(([a], [b]) => a.localeCompare(b))),
    checkpoint: voice.weights.checkpoint ? path.basename(String(voice.weights.checkpoint)) : null,
    model: voice.weights.model || null,
    clip: fileHash(voice.paths.clip),
    refText: fileHash(voice.paths.textFile, voice.refTextPath),
    notice: voice.notice,
  };
  return createHash("sha256").update(JSON.stringify(material)).digest("hex").slice(0, 32);
}

export function clipFileName(voice, cleaned) {
  return `SYNTHETIC_${voice.engine}_${clipKey(voice, cleaned)}.wav`;
}

// ---------------------------------------------------------------- the service

// One managed service per port: { child, state, error, startPromise, tag, engine }.
const services = new Map();
let exitHookInstalled = false;

function installExitHook() {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  // The service also watches this process's pid (--parent-pid) and exits when
  // it is gone, which covers crashes and signals that skip this hook.
  process.on("exit", () => {
    for (const svc of services.values()) killTree(svc.child);
  });
}

/**
 * Kill a child and everything it started. On Windows a virtual environment's
 * python.exe is a launcher that runs the real interpreter as its own child, so
 * killing the launcher alone can leave the interpreter (and its GPU memory)
 * behind; taskkill /T takes the whole tree.
 */
function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32" && child.pid) {
    try {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 5000 });
    } catch {
      // fall through to kill()
    }
  }
  try {
    child.kill();
  } catch {
    // already gone
  }
}

function serviceTag(voice) {
  return createHash("sha256").update(`${voice.id}|${voice.paths.config}|${voice.engine}`).digest("hex").slice(0, 16);
}

async function probeHealth(port, timeoutMs = 1500) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { reachable: true, health: null };
    return { reachable: true, health: await res.json() };
  } catch (e) {
    // A timeout means something accepted the connection but did not answer:
    // the port is taken (or a service is wedged), so a new one could not bind.
    return { reachable: e?.name === "TimeoutError", health: null };
  }
}

/** A health reply belongs to this voice: same engine, and the same tag if it reports one. */
function isOurs(health, voice) {
  if (!health || health.engine !== voice.engine) return false;
  return health.tag === undefined || health.tag === serviceTag(voice);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The environment the speech service inherits: this process's, minus anything
 * that looks like a credential. The service is local and calls no API, so it
 * has no use for keys the server may hold (a cloud provider's, for example).
 */
export function serviceBaseEnv(source = process.env) {
  const env = {};
  for (const [name, value] of Object.entries(source)) {
    if (/(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS?)$/i.test(name)) continue;
    env[name] = value;
  }
  return env;
}

function spawnService(voice, svc) {
  const args = [
    voice.paths.script,
    "--config",
    voice.paths.config,
    "--root",
    root(),
    "--parent-pid",
    String(process.pid),
    "--tag",
    serviceTag(voice),
  ];
  const child = spawn(voice.paths.python, args, {
    cwd: root(),
    env: { ...serviceBaseEnv(), ...voice.env },
    // No stdin pipe: a Python thread blocked reading a pipe stalls the
    // interpreter on Windows. Stdout is ignored (model libraries print there).
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });
  svc.child = child;
  svc.stderrTail = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (!line.trim()) continue;
      svc.stderrTail.push(line.slice(0, 300));
      if (svc.stderrTail.length > 12) svc.stderrTail.shift();
    }
  });
  child.on("error", (e) => {
    // A spawn failure (ENOENT and the like) may never emit "exit".
    svc.spawnError = e;
    if (svc.child === child) svc.child = null;
  });
  child.on("exit", (code) => {
    if (svc.child === child) {
      svc.child = null;
      svc.exitCode = code;
      // An idle exit is normal: the next request starts the service again.
      if (svc.state !== "failed") svc.state = "stopped";
    }
  });
  installExitHook();
  return child;
}

async function startAndWait(voice, svc) {
  // Something already answering on the port?
  const first = await probeHealth(voice.port);
  const ownChild = Boolean(svc.child);
  if (ownChild) {
    // Our child is still running (busy, or not bound yet): wait on it.
    svc.external = false;
  } else if (first.reachable) {
    if (!isOurs(first.health, voice)) {
      throw err(`The speech port ${voice.port} is in use by another program, or a service there is not answering`, 503, "port-in-use");
    }
    svc.external = true;
  } else {
    svc.external = false;
    svc.spawnError = null;
    spawnService(voice, svc);
  }
  const deadline = Date.now() + options.startTimeoutMs;
  while (Date.now() < deadline) {
    if (!svc.external && !svc.child) {
      const why = svc.spawnError ? svc.spawnError.message : `exited with code ${svc.exitCode}`;
      throw err(`The speech service could not start (${why})`, 503, "service-failed");
    }
    const { health } = await probeHealth(voice.port);
    if (health && isOurs(health, voice)) {
      if (health.state === "ready") return;
      if (health.state === "failed") {
        throw err(`The speech model failed to load: ${String(health.error || "unknown error").slice(0, 200)}`, 503, "service-failed");
      }
    } else if (health && !isOurs(health, voice)) {
      throw err(`The speech port ${voice.port} is in use by another program`, 503, "port-in-use");
    }
    await sleep(options.healthPollMs);
  }
  throw err("The speech service did not become ready in time", 504, "start-timeout");
}

function stopChild(svc) {
  const child = svc.child;
  svc.child = null;
  killTree(child);
}

/** Start (or reuse) the service; resolves when it is ready. Concurrent callers share one start. */
function ensureReady(voice) {
  let svc = services.get(voice.port);
  if (!svc) {
    svc = { state: "stopped", child: null };
    services.set(voice.port, svc);
  }
  if (svc.startPromise) return svc.startPromise;
  // Our own child, already ready and still running: no probe needed (a probe
  // can be slow while it is synthesising for another request).
  if (svc.child && svc.state === "ready") return Promise.resolve();
  svc.state = "starting";
  svc.error = null;
  svc.startPromise = startAndWait(voice, svc)
    .then(() => {
      svc.state = "ready";
    })
    .catch((e) => {
      svc.state = "failed";
      svc.error = e.message;
      stopChild(svc);
      if (svc.stderrTail?.length) console.error("Speech service output (last lines):\n" + svc.stderrTail.slice(-4).join("\n"));
      throw e;
    })
    .finally(() => {
      svc.startPromise = null;
    });
  return svc.startPromise;
}

async function currentState(voice) {
  const svc = services.get(voice.port);
  if (svc?.startPromise) return { state: "starting" };
  const { reachable, health } = await probeHealth(voice.port, 800);
  // A ready child whose port refuses connections is exiting (idle-out); its
  // exit event may not have arrived yet.
  if (!reachable && svc?.child && svc.state === "ready") return { state: "stopped" };
  if (health && isOurs(health, voice)) {
    if (health.state === "ready") return { state: "ready" };
    if (health.state === "loading") return { state: "starting" };
    if (health.state === "failed") return { state: "failed", detail: String(health.error || "").slice(0, 200) || undefined };
  }
  if (svc?.state === "failed") return { state: "failed", detail: svc.error || undefined };
  if (svc?.child) return { state: "starting" };
  return { state: "stopped" };
}

// ---------------------------------------------------------------- public API

/** Status for the speech route. `hosted` deployments never have speech. */
export async function voiceStatus(id, { hosted = false } = {}) {
  assertVoiceId(id);
  if (hosted) return { available: false, reason: "hosted" };
  const loaded = loadVoice(id);
  if (!loaded.ok) return { available: false, reason: loaded.reason, ...(loaded.detail ? { detail: loaded.detail } : {}) };
  const { voice } = loaded;
  const { state, detail } = await currentState(voice);
  return {
    available: true,
    engine: voice.engine,
    label: VOICE_LABEL,
    notice: voice.notice,
    state,
    maxChars: MAX_CHARS,
    ...(detail ? { detail } : {}),
  };
}

function requireVoice(id, hosted) {
  assertVoiceId(id);
  if (hosted) throw err("Speech is not available on a hosted deployment", 409, "hosted");
  const loaded = loadVoice(id);
  if (!loaded.ok) {
    if (loaded.reason === "no-voice") throw err("This character has no voice", 404);
    throw err(`The voice is misconfigured: ${loaded.detail}`, 503, "misconfigured");
  }
  return loaded.voice;
}

/** Start the service without waiting. Returns the state it is in. */
export async function warm(id, { hosted = false } = {}) {
  const voice = requireVoice(id, hosted);
  const { state } = await currentState(voice);
  if (state === "ready") return "ready";
  ensureReady(voice).catch(() => {}); // the failure is reported by the next status call
  return "starting";
}

const inflight = new Map();

/**
 * Speak one chunk. Resolves to {empty:true} when nothing speakable remains,
 * otherwise {audio: Buffer, cache: "hit"|"miss", file, engine, notice}.
 */
export async function speak(id, text, { hosted = false } = {}) {
  const voice = requireVoice(id, hosted);
  const cleaned = cleanForSpeech(text);
  if (!cleaned) return { empty: true };
  if (cleaned.length > MAX_CHARS) throw err(`Send at most ${MAX_CHARS} speakable characters per request`, 400);
  const file = clipFileName(voice, cleaned);
  const full = path.join(voice.paths.spoken, file);
  const meta = { file, engine: voice.engine, notice: voice.notice };
  if (existsSync(full)) return { audio: await readFile(full), cache: "hit", ...meta };
  if (inflight.has(full)) {
    const audio = await inflight.get(full);
    return { audio, cache: "hit", ...meta };
  }
  const job = (async () => {
    let res;
    for (let attempt = 0; ; attempt += 1) {
      await ensureReady(voice);
      try {
        res = await fetch(`http://127.0.0.1:${voice.port}/speak`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: cleaned }),
          signal: AbortSignal.timeout(options.speakTimeoutMs),
        });
        break;
      } catch (e) {
        if (e?.name === "TimeoutError") throw err("The speech service timed out", 504, "speak-timeout");
        if (attempt > 0) throw err("The speech service stopped answering", 503, "service-failed");
        // Refused: most likely the service idled out just now. Let it finish
        // exiting, then start it again once.
        const svc = services.get(voice.port);
        if (svc) {
          await waitForExit(svc.child, 5000);
          if (svc.child) stopChild(svc);
          svc.state = "stopped";
        }
      }
    }
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        message = (await res.json()).error || message;
      } catch {
        // not JSON
      }
      throw err(`The speech service could not speak this: ${String(message).slice(0, 200)}`, 503, "service-failed");
    }
    const audio = Buffer.from(await res.arrayBuffer());
    if (audio.length < 44 || audio.toString("ascii", 0, 4) !== "RIFF" || audio.toString("ascii", 8, 12) !== "WAVE") {
      throw err("The speech service returned something that is not a WAV file", 503, "service-failed");
    }
    await mkdir(voice.paths.spoken, { recursive: true });
    const tmp = `${full}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, audio);
    await rename(tmp, full);
    return audio;
  })();
  inflight.set(full, job);
  try {
    return { audio: await job, cache: "miss", ...meta };
  } finally {
    inflight.delete(full);
  }
}

function waitForExit(child, ms) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    child.once("exit", () => {
      clearTimeout(t);
      resolve();
    });
  });
}

/** Stop every service this process started (tests; the exit hook does the same). */
export async function shutdownTts() {
  for (const svc of services.values()) {
    const child = svc.child;
    stopChild(svc);
    await waitForExit(child, 3000);
  }
  services.clear();
}
