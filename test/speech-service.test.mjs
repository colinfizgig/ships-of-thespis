// Speech: the service lifecycle and the HTTP routes, against a FAKE speech
// service — a small Node script written into a temp dir that speaks the same
// /health and /speak protocol as scripts/voice/f5_service.py. No model, no GPU,
// no real voice data; every network call goes to 127.0.0.1.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, existsSync } from "node:fs";
import { createServer } from "node:net";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = new URL(String(url));
  if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost") throw new Error(`network refused in tests: ${url}`);
  return realFetch(url, init);
};

const T = await import("../server/lib/tts.js");
const { handleSpeak, handleSpeechStatus } = await import("../server/routes/speech.js");
const express = (await import("express")).default;

// The fake service. Behaviour comes from service.stub in its voice.json:
//   loadMs   how long /health says "loading"
//   mode     "ok" | "fail-load" | "crash" | "never-ready"
// It counts /speak calls in /health (speaks) so tests can see cache hits.
const STUB = String.raw`
import http from "node:http";
import { readFileSync } from "node:fs";
const args = process.argv.slice(2);
const arg = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const service = JSON.parse(readFileSync(arg("--config"), "utf8")).service;
const stub = service.stub || {};
if (stub.mode === "crash") process.exit(5);
const started = Date.now();
let speaks = 0;
let last = Date.now();
const idleMs = service.idleMinutes * 60000;
function state() {
  if (stub.mode === "fail-load") return "failed";
  if (stub.mode === "never-ready") return "loading";
  return Date.now() - started >= (stub.loadMs || 0) ? "ready" : "loading";
}
function wav(notice, samples) {
  const info = Buffer.concat([Buffer.from("INFO"), Buffer.from("ICMT"), Buffer.from([notice.length + 1, 0, 0, 0]), Buffer.from(notice + "\0")]);
  const pcm = Buffer.alloc(samples * 2);
  const fmt = Buffer.alloc(16); fmt.writeUInt16LE(1, 0); fmt.writeUInt16LE(1, 2); fmt.writeUInt32LE(24000, 4); fmt.writeUInt32LE(48000, 8); fmt.writeUInt16LE(2, 12); fmt.writeUInt16LE(16, 14);
  const parts = [Buffer.from("fmt "), u32(16), fmt, Buffer.from("LIST"), u32(info.length), info, Buffer.from("data"), u32(pcm.length), pcm];
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from("RIFF"), u32(body.length + 4), Buffer.from("WAVE"), body]);
}
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n, 0); return b; }
const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    const s = state();
    const out = { ok: s !== "failed", state: s, engine: service.engine, tag: arg("--tag"), speaks, pid: process.pid, parent: Number(arg("--parent-pid")) };
    if (s === "failed") out.error = "stub failed to load";
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(out));
    return;
  }
  if (req.method === "POST" && req.url === "/speak") {
    last = Date.now();
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { text } = JSON.parse(body);
      speaks += 1;
      last = Date.now();
      res.writeHead(200, { "Content-Type": "audio/wav" }).end(wav(service.notice, text.length));
    });
    return;
  }
  res.writeHead(404).end();
});
server.listen(Number(service.port), "127.0.0.1");
setInterval(() => { if (Date.now() - last > idleMs) process.exit(0); }, 50);
const parent = Number(arg("--parent-pid"));
if (parent) setInterval(() => { try { process.kill(parent, 0); } catch { process.exit(0); } }, 200);
`;

let root;
const ports = {};

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function writeVoice(id, service) {
  const dir = path.join(root, "data", "voice", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "voice.json"), JSON.stringify({ service }, null, 2));
}
function service(port, overrides = {}) {
  return {
    engine: "stub-tts",
    python: process.execPath,
    script: "stub/service.mjs",
    port,
    idleMinutes: 1,
    seed: 7,
    notice: "Synthetic voice. Test fixture.",
    reference: { clip: "fixture/ref.wav", textFile: "fixture/ref.json", textPath: ["text"] },
    settings: { speed: 0.9 },
    ...overrides,
  };
}

async function health(port) {
  try {
    const r = await realFetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) });
    return await r.json();
  } catch {
    return null;
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(50);
  }
  return false;
}

let app;
let appServer;
let base;

before(async () => {
  root = mkdtempSync(path.join(tmpdir(), "speech-service-"));
  mkdirSync(path.join(root, "stub"), { recursive: true });
  mkdirSync(path.join(root, "fixture"), { recursive: true });
  writeFileSync(path.join(root, "stub", "service.mjs"), STUB);
  writeFileSync(path.join(root, "fixture", "ref.wav"), Buffer.from("RIFF-fixture-bytes"));
  writeFileSync(path.join(root, "fixture", "ref.json"), JSON.stringify({ text: "An invented reference line." }));
  for (const name of ["main", "idle", "fail", "crash", "slow", "reuse", "taken", "route", "wedged"]) ports[name] = await freePort();
  writeVoice("test-voice", service(ports.main, { stub: { loadMs: 300 } }));
  writeVoice("idle-voice", service(ports.idle, { idleMinutes: 0.01, stub: { loadMs: 0 } })); // ~0.6 s idle
  writeVoice("fail-voice", service(ports.fail, { stub: { mode: "fail-load" } }));
  writeVoice("crash-voice", service(ports.crash, { stub: { mode: "crash" } }));
  writeVoice("slow-voice", service(ports.slow, { stub: { mode: "never-ready" } }));
  writeVoice("reuse-voice", service(ports.reuse));
  writeVoice("taken-voice", service(ports.taken));
  writeVoice("wedged-voice", service(ports.wedged));
  writeVoice("route-voice", service(ports.route, { stub: { loadMs: 100 } }));
  T.configureTts({ root, startTimeoutMs: 8000, healthPollMs: 50 });

  app = express();
  app.use(express.json());
  app.get("/api/characters/:id/speech", handleSpeechStatus);
  app.post("/api/characters/:id/speech", handleSpeak);
  await new Promise((resolve) => {
    appServer = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${appServer.address().port}`;
});

after(async () => {
  await T.shutdownTts();
  await new Promise((r) => appServer.close(r));
  T.configureTts();
  delete process.env.THESPIS_HOSTED;
  rmSync(root, { recursive: true, force: true });
});

test("the service is not started until asked; warm starts it without waiting", async () => {
  assert.equal(await health(ports.main), null, "nothing on the port before first use");
  const st = await T.voiceStatus("test-voice");
  assert.equal(st.available, true);
  assert.equal(st.state, "stopped");
  assert.equal(st.label, "Synthetic voice");
  assert.equal(st.maxChars, 600);
  assert.equal(await T.warm("test-voice"), "starting");
  assert.equal((await T.voiceStatus("test-voice")).state, "starting");
  assert.ok(await until(async () => (await T.voiceStatus("test-voice")).state === "ready"), "becomes ready");
});

test("speak: miss, then hit from the disk cache with no second synthesis", async () => {
  const first = await T.speak("test-voice", "*smiles* The kettle is on the stove.");
  assert.equal(first.cache, "miss");
  assert.equal(first.audio.toString("ascii", 0, 4), "RIFF");
  assert.match(first.file, /^SYNTHETIC_stub-tts_[0-9a-f]{32}\.wav$/);
  const spoken = path.join(root, "data", "voice", "test-voice", "spoken");
  assert.deepEqual(readdirSync(spoken), [first.file], "only the SYNTHETIC_ clip, no temp files left");
  const second = await T.speak("test-voice", "The kettle is on the stove.");
  assert.equal(second.cache, "hit");
  assert.deepEqual(second.audio, first.audio);
  assert.equal((await health(ports.main)).speaks, 1);
});

test("concurrent identical requests share one synthesis", async () => {
  const text = "Two people ask for the same sentence at once.";
  const [a, b] = await Promise.all([T.speak("test-voice", text), T.speak("test-voice", text)]);
  assert.deepEqual(a.audio, b.audio);
  assert.equal((await health(ports.main)).speaks, 2);
});

test("the service idles out and is started again on the next request", async () => {
  const one = await T.speak("idle-voice", "First words before the pause.");
  assert.equal(one.cache, "miss");
  const pid = (await health(ports.idle))?.pid;
  assert.ok(pid);
  assert.ok(await until(async () => (await health(ports.idle)) === null, 5000), "exits when idle");
  assert.equal((await T.voiceStatus("idle-voice")).state, "stopped");
  const two = await T.speak("idle-voice", "Second words after the pause.");
  assert.equal(two.cache, "miss");
  const h = await health(ports.idle);
  assert.ok(h && h.pid !== pid, "a new process");
  // A request the instant the port closes (before the exit event) still succeeds.
  assert.ok(await until(async () => (await health(ports.idle)) === null, 5000), "exits when idle again");
  const three = await T.speak("idle-voice", "Third words straight after the exit.");
  assert.equal(three.cache, "miss");
});

test("a model that fails to load is a 503 and status says failed", async () => {
  await assert.rejects(T.speak("fail-voice", "Anything at all."), (e) => e.statusCode === 503 && /failed to load/.test(e.message));
  assert.equal((await T.voiceStatus("fail-voice")).state, "failed");
  assert.ok(await until(async () => (await health(ports.fail)) === null), "the failed child is stopped");
});

test("a service that exits at start is a 503", async () => {
  await assert.rejects(T.speak("crash-voice", "Anything at all."), (e) => e.statusCode === 503);
  assert.equal((await T.voiceStatus("crash-voice")).state, "failed");
});

test("a service that never becomes ready is a 504 and is stopped", async () => {
  T.configureTts({ root, startTimeoutMs: 600, healthPollMs: 50 });
  try {
    await assert.rejects(T.speak("slow-voice", "Anything at all."), (e) => e.statusCode === 504);
  } finally {
    T.configureTts({ root, startTimeoutMs: 8000, healthPollMs: 50 });
  }
  assert.ok(await until(async () => (await health(ports.slow)) === null), "the slow child is stopped");
});

test("a service already answering with the same engine is reused, not spawned", async () => {
  let speaks = 0;
  const external = http.createServer((req, res) => {
    if (req.url === "/health") return res.writeHead(200).end(JSON.stringify({ ok: true, state: "ready", engine: "stub-tts" }));
    speaks += 1;
    req.resume();
    req.on("end", () => res.writeHead(200, { "Content-Type": "audio/wav" }).end(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), Buffer.alloc(40)])));
  });
  await new Promise((r) => external.listen(ports.reuse, "127.0.0.1", r));
  try {
    assert.equal((await T.voiceStatus("reuse-voice")).state, "ready");
    const out = await T.speak("reuse-voice", "Spoken by a service someone else started.");
    assert.equal(out.cache, "miss");
    assert.equal(speaks, 1);
  } finally {
    await new Promise((r) => external.close(r));
  }
});

test("a port held by a different program is a 503, not a reuse", async () => {
  const other = http.createServer((req, res) => res.writeHead(200).end(JSON.stringify({ ok: true, state: "ready", engine: "something-else" })));
  await new Promise((r) => other.listen(ports.taken, "127.0.0.1", r));
  try {
    await assert.rejects(T.speak("taken-voice", "Anything at all."), (e) => e.statusCode === 503 && e.reason === "port-in-use");
  } finally {
    await new Promise((r) => other.close(r));
  }
});

test("a port that accepts but never answers is a 503 and nothing is spawned onto it", async () => {
  const sockets = [];
  const wedged = createServer((s) => sockets.push(s)); // accepts, never replies
  await new Promise((r) => wedged.listen(ports.wedged, "127.0.0.1", r));
  try {
    await assert.rejects(T.speak("wedged-voice", "Anything at all."), (e) => e.statusCode === 503 && e.reason === "port-in-use");
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise((r) => wedged.close(r));
  }
});

test("the service is told to watch this process (parent pid)", async () => {
  const h = await health(ports.main);
  assert.ok(h, "main service running");
  assert.equal(h.parent, process.pid);
});

test("shutdown stops the child it started", async () => {
  assert.ok(await health(ports.main), "running before");
  await T.shutdownTts();
  assert.ok(await until(async () => (await health(ports.main)) === null), "gone after");
});

// ---------------------------------------------------------------- routes
test("GET speech: no voice, bad id, and a voice that is stopped then warmed", async () => {
  let r = await realFetch(`${base}/api/characters/nobody-here/speech`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { available: false, reason: "no-voice" });
  assert.equal(r.headers.get("cache-control"), "no-store");
  r = await realFetch(`${base}/api/characters/..%2Fetc/speech`);
  assert.equal(r.status, 400);
  r = await realFetch(`${base}/api/characters/BAD_ID/speech`);
  assert.equal(r.status, 400);
  r = await realFetch(`${base}/api/characters/route-voice/speech`);
  const st = await r.json();
  assert.deepEqual(
    { available: st.available, engine: st.engine, label: st.label, notice: st.notice, state: st.state, maxChars: st.maxChars },
    { available: true, engine: "stub-tts", label: "Synthetic voice", notice: "Synthetic voice. Test fixture.", state: "stopped", maxChars: 600 },
  );
  r = await realFetch(`${base}/api/characters/route-voice/speech?warm=1`);
  assert.equal((await r.json()).state, "starting");
  assert.ok(await until(async () => (await (await realFetch(`${base}/api/characters/route-voice/speech`)).json()).state === "ready"));
});

test("POST speech: audio with headers, cache hit, 204, 400s and 404", async () => {
  const post = (id, body) =>
    realFetch(`${base}/api/characters/${id}/speech`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let r = await post("route-voice", { text: "A short line for the route test." });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "audio/wav");
  assert.equal(r.headers.get("x-thespis-synthetic"), "1");
  assert.equal(r.headers.get("x-thespis-cache"), "miss");
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(Buffer.from(await r.arrayBuffer()).toString("ascii", 8, 12), "WAVE");
  r = await post("route-voice", { text: "A short line for the route test." });
  assert.equal(r.headers.get("x-thespis-cache"), "hit");
  await r.arrayBuffer();
  r = await post("route-voice", { text: "*nods*" });
  assert.equal(r.status, 204);
  r = await post("route-voice", { text: "   " });
  assert.equal(r.status, 400);
  assert.ok((await r.json()).error);
  r = await post("route-voice", {});
  assert.equal(r.status, 400);
  r = await post("route-voice", { text: "word ".repeat(130) });
  assert.equal(r.status, 400);
  r = await post("route-voice", { text: "x".repeat(4001) });
  assert.equal(r.status, 400);
  r = await post("nobody-here", { text: "Hello there." });
  assert.equal(r.status, 404);
  assert.ok((await r.json()).error);
  r = await post("BAD_ID", { text: "Hello there." });
  assert.equal(r.status, 400);
});

test("hosted mode: unavailable, 409, and nothing is spawned", async () => {
  await T.shutdownTts();
  assert.ok(await until(async () => (await health(ports.route)) === null));
  process.env.THESPIS_HOSTED = "1";
  try {
    let r = await realFetch(`${base}/api/characters/route-voice/speech?warm=1`);
    assert.deepEqual(await r.json(), { available: false, reason: "hosted" });
    r = await realFetch(`${base}/api/characters/route-voice/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "A line that must not be spoken." }),
    });
    assert.equal(r.status, 409);
    await sleep(300);
    assert.equal(await health(ports.route), null, "no service started");
  } finally {
    delete process.env.THESPIS_HOSTED;
  }
});

test("misconfigured voice: status says so, POST is a 503", async () => {
  writeVoice("half-voice", service(ports.route, { python: "no/such/interpreter" }));
  const st = await T.voiceStatus("half-voice");
  assert.equal(st.available, false);
  assert.equal(st.reason, "misconfigured");
  assert.ok(st.detail);
  const r = await realFetch(`${base}/api/characters/half-voice/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Anything at all." }),
  });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).reason, "misconfigured");
  assert.ok(!existsSync(path.join(root, "data", "voice", "half-voice", "spoken")));
});
