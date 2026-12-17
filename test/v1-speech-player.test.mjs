// The synthetic-voice client and player (src/lib/speech-player.js), driven
// with a stubbed fetch and a stubbed audio element. No server, no sound.
import test from "node:test";
import assert from "node:assert/strict";
import { createSpeechPlayer, fetchSpeechStatus, finalMap, pickAutoplayReply, VOICE_UNAVAILABLE } from "../src/lib/speech-player.js";
import { chunkReply } from "../src/lib/speech-chunks.js";

const ID = "test-figure";
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

const unhandled = [];
process.on("unhandledRejection", (reason) => unhandled.push(reason));

// Long enough for three or more chunks.
const LONG = Array.from({ length: 12 }, (_, i) => `The lamplighter reached post number ${i + 1} and paused to look at the river.`).join(" ");

/** A fake world: fetch answers per chunk, audio "plays" for `playMs`. */
function harness({ status = () => 200, fetchMs = 5, playMs = 5, playError = null } = {}) {
  const log = [];
  const calls = [];
  const live = new Set();
  let urlCount = 0;
  const audio = {
    src: "",
    onended: null,
    onerror: null,
    paused: true,
    play() {
      log.push(`play:${this.src}`);
      if (playError) return Promise.reject(playError);
      this.paused = false;
      const src = this.src;
      setTimeout(() => {
        if (!this.paused && this.src === src && this.onended) {
          this.paused = true;
          log.push(`ended:${src}`);
          this.onended();
        }
      }, playMs);
      return Promise.resolve();
    },
    pause() {
      if (!this.paused) log.push("pause");
      this.paused = true;
    },
    removeAttribute(name) {
      if (name === "src") this.src = "";
    },
    load() {},
  };
  const fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    const index = calls.length;
    calls.push({ url, method: init.method || "GET", text: body?.text, signal: init.signal });
    log.push(`fetch:${index}`);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, fetchMs);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("aborted", "AbortError"));
      });
    });
    const code = status(index);
    if (code === 200) return new Response(new Blob([`wav${index}`], { type: "audio/wav" }), { status: 200, headers: { "X-Thespis-Cache": "miss" } });
    if (code === 204) return new Response(null, { status: 204 });
    return new Response(JSON.stringify({ error: "the voice is resting" }), { status: code, headers: { "Content-Type": "application/json" } });
  };
  const player = createSpeechPlayer({
    fetch,
    createAudio: () => audio,
    createObjectURL: () => {
      const url = `blob:${urlCount++}`;
      live.add(url);
      return url;
    },
    revokeObjectURL: (url) => live.delete(url),
  });
  const phases = [];
  player.subscribe((state) => phases.push(state.phase));
  return { player, audio, log, calls, live, phases };
}

test("chunks are fetched in order with one prefetched ahead, played in sequence, and revoked", async () => {
  const chunks = chunkReply(LONG);
  assert.ok(chunks.length >= 3, "the fixture must make several chunks");
  const h = harness({ fetchMs: 2, playMs: 15 });
  await h.player.speak({ key: "m1", characterId: ID, text: LONG });
  assert.deepEqual(h.calls.map((c) => c.text), chunks, "every chunk, in order");
  assert.ok(h.calls.every((c) => c.method === "POST" && c.url === `/api/characters/${ID}/speech`));
  // One ahead: when chunk k starts playing, chunk k+1 has been requested and k+2 has not.
  for (let k = 0; k < chunks.length; k += 1) {
    const at = h.log.indexOf(`play:blob:${k}`);
    assert.ok(at > 0, `chunk ${k} played`);
    const before = h.log.slice(0, at);
    if (k + 1 < chunks.length) assert.ok(before.includes(`fetch:${k + 1}`), `chunk ${k + 1} prefetched before ${k} plays`);
    if (k + 2 < chunks.length) assert.ok(!before.includes(`fetch:${k + 2}`), `chunk ${k + 2} not fetched yet`);
  }
  const plays = h.log.filter((l) => l.startsWith("play:"));
  assert.deepEqual(plays, chunks.map((_, k) => `play:blob:${k}`));
  assert.equal(h.live.size, 0, "every blob URL revoked");
  assert.equal(h.phases[0], "preparing");
  assert.ok(h.phases.includes("playing"));
  assert.equal(h.player.getState().phase, "idle");
  assert.equal(h.player.getState().note, null);
});

test("a 204 chunk is skipped", async () => {
  const h = harness({ status: (i) => (i === 1 ? 204 : 200) });
  await h.player.speak({ key: "m1", characterId: ID, text: LONG });
  const n = chunkReply(LONG).length;
  const plays = h.log.filter((l) => l.startsWith("play:"));
  assert.equal(plays.length, n - 1);
  assert.equal(h.player.getState().phase, "idle");
  assert.equal(h.player.getState().note, null);
});

test("stop() aborts the fetches and the playback and returns to idle", async () => {
  const h = harness({ fetchMs: 5, playMs: 200 });
  const done = h.player.speak({ key: "m1", characterId: ID, text: LONG });
  await tick(30);
  assert.equal(h.player.getState().phase, "playing");
  assert.equal(h.player.getState().key, "m1");
  h.player.stop();
  await done;
  assert.equal(h.player.getState().phase, "idle");
  assert.equal(h.player.getState().key, null);
  assert.equal(h.player.getState().note, null, "a stop is not an error");
  assert.ok(h.calls.every((c) => c.signal.aborted), "fetch signals aborted");
  assert.ok(h.log.includes("pause"));
  assert.equal(h.live.size, 0, "URLs revoked on stop");
  const fetched = h.calls.length;
  await tick(30);
  assert.equal(h.calls.length, fetched, "no fetches after stop");
  assert.equal(h.log.filter((l) => l.startsWith("play:")).length, 1);
});

test("stop() while the first chunk is still generating", async () => {
  const h = harness({ fetchMs: 100 });
  const done = h.player.speak({ key: "m1", characterId: ID, text: LONG });
  await tick(5);
  assert.equal(h.player.getState().phase, "preparing");
  h.player.stop();
  await done;
  assert.equal(h.player.getState().phase, "idle");
  assert.ok(!h.log.some((l) => l.startsWith("play:")));
});

test("only one reply speaks at a time: starting another stops the first", async () => {
  const h = harness({ fetchMs: 5, playMs: 100 });
  const first = h.player.speak({ key: "m1", characterId: ID, text: LONG });
  await tick(20);
  const firstCalls = h.calls.length;
  const second = h.player.speak({ key: "m2", characterId: ID, text: "A short second reply. It ends here." });
  assert.equal(h.player.getState().key, "m2");
  await first;
  assert.ok(h.calls.slice(0, firstCalls).every((c) => c.signal.aborted), "the first reply's fetches are aborted");
  await second;
  assert.equal(h.player.getState().phase, "idle");
  assert.equal(h.live.size, 0);
});

test("a server error returns to idle with a small note, and speak() resolves", async () => {
  const h = harness({ status: () => 503 });
  await h.player.speak({ key: "m9", characterId: ID, text: LONG });
  const state = h.player.getState();
  assert.equal(state.phase, "idle");
  assert.equal(state.key, null);
  assert.equal(state.note, VOICE_UNAVAILABLE);
  assert.equal(state.noteKey, "m9");
  assert.ok(h.calls.every((c) => c.signal.aborted), "the prefetch is abandoned");
});

test("an error on a later chunk stops the reply cleanly", async () => {
  const h = harness({ status: (i) => (i === 1 ? 504 : 200) });
  await h.player.speak({ key: "m3", characterId: ID, text: LONG });
  assert.equal(h.player.getState().note, VOICE_UNAVAILABLE);
  assert.equal(h.log.filter((l) => l.startsWith("play:")).length, 1);
  assert.equal(h.live.size, 0);
});

test("playback refused by the browser is reported, not thrown", async () => {
  const blocked = new DOMException("no gesture", "NotAllowedError");
  const h = harness({ playError: blocked });
  await h.player.speak({ key: "m4", characterId: ID, text: "One line only." });
  assert.equal(h.player.getState().phase, "idle");
  assert.match(h.player.getState().note, /blocked/i);
});

test("a reply with nothing speakable makes no request", async () => {
  const h = harness();
  await h.player.speak({ key: "m5", characterId: ID, text: "*She shrugs.*" });
  assert.equal(h.calls.length, 0);
  assert.equal(h.player.getState().phase, "idle");
});

test("status: 404, network failure and unavailable mean no voice; available is always labelled synthetic", async () => {
  const answer = (status, body) => async () => new Response(body === undefined ? null : JSON.stringify(body), { status });
  assert.equal((await fetchSpeechStatus(ID, { fetch: answer(404, { error: "Not found" }) })).available, false);
  assert.equal((await fetchSpeechStatus(ID, { fetch: async () => { throw new TypeError("offline"); } })).available, false);
  assert.equal((await fetchSpeechStatus(ID, { fetch: answer(500, { error: "x" }) })).available, false);
  const off = await fetchSpeechStatus(ID, { fetch: answer(200, { available: false, reason: "no-voice", detail: "none configured" }) });
  assert.deepEqual(off, { available: false, reason: "no-voice", detail: "none configured" });
  const on = await fetchSpeechStatus(ID, {
    fetch: answer(200, { available: true, engine: "stub", label: "Something else", notice: "Machine-made voice.", state: "ready", maxChars: 600 }),
  });
  assert.equal(on.available, true);
  assert.equal(on.label, "Synthetic voice");
  assert.equal(on.notice, "Machine-made voice.");
  assert.equal(on.maxChars, 600);
  assert.equal(on.state, "ready");
  let seen = "";
  await fetchSpeechStatus("odd id/1", { fetch: async (url) => { seen = url; return new Response("{}", { status: 200 }); }, warm: true });
  assert.equal(seen, "/api/characters/odd%20id%2F1/speech?warm=1");
});

test("autoplay picks only new final replies, never a loaded transcript", () => {
  const msg = (id, role, final, text = "Some words here.") => ({ id, role, final, text });
  const history = [msg("u1", "user", true), msg("a1", "assistant", true), msg("u2", "user", true), msg("a2", "assistant", true)];
  // First sight: nothing.
  assert.equal(pickAutoplayReply(null, history), null);
  // A loaded session replacing the transcript wholesale: nothing.
  assert.equal(pickAutoplayReply(finalMap([msg("x1", "assistant", true)]), history), null);
  // ...or arriving into an empty transcript all at once: nothing.
  assert.equal(pickAutoplayReply(new Map(), history), null);
  // A streamed reply that just became final: spoken.
  const streaming = [...history, msg("u3", "user", true), msg("a3", "assistant", false, "Half a")];
  const settled = [...history, msg("u3", "user", true), msg("a3", "assistant", true, "Half a sentence, now whole.")];
  assert.equal(pickAutoplayReply(finalMap(streaming), settled)?.id, "a3");
  // Unchanged transcript (or an attribution update): nothing.
  assert.equal(pickAutoplayReply(finalMap(settled), settled.map((m) => ({ ...m }))), null);
  // Still streaming: nothing yet.
  assert.equal(pickAutoplayReply(finalMap(history), streaming), null);
  // A reply that arrives already final alongside the kept transcript: spoken.
  assert.equal(pickAutoplayReply(finalMap(history), [...history, msg("a4", "assistant", true)])?.id, "a4");
  // Several new at once (a director's final cut): the last one.
  const cut = [...history, msg("d1", "system", true), msg("a5", "assistant", true), msg("a6", "assistant", true)];
  assert.equal(pickAutoplayReply(finalMap(history), cut)?.id, "a6");
  // Visitor lines and empty replies are never picked.
  assert.equal(pickAutoplayReply(finalMap(history), [...history, msg("u9", "user", true)]), null);
  assert.equal(pickAutoplayReply(finalMap(history), [...history, msg("a7", "assistant", true, "  ")]), null);
});

test("no unhandled rejections escaped", async () => {
  await tick(50);
  assert.deepEqual(unhandled, []);
});
