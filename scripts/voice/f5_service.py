"""Local speech service for one F5-TTS voice (standard library HTTP only).

Started by server/lib/tts.js with the interpreter named in the voice's
voice.json (service.python). Everything machine- or voice-specific comes from
that file; nothing here names a voice, a path or a transcript.

    python f5_service.py --config <voice.json> [--root <dir>] [--port N]
                         [--idle-minutes M] [--parent-pid P] [--tag T]

  GET  /health  -> {"ok", "state": "loading"|"ready"|"failed", "engine", "tag"?, "error"?}
  POST /speak   {"text": "..."} -> audio/wav (PCM 16-bit), tagged with the
                 voice's notice in the INFO title and comment fields.

Binds 127.0.0.1 only. Makes no network calls: the config's env block sets the
Hugging Face hub offline before any model library is imported, and the
checkpoint, vocabulary and vocoder are read from local caches. Exits on its own
after idleMinutes without a /speak request, and (with --parent-pid) when the
parent process goes away. Request text is never logged.
"""
import argparse
import contextlib
import io
import json
import os
import struct
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_TEXT = 2000  # the app sends <= 600 cleaned characters; this is a backstop

# Settings names in voice.json -> F5TTS.infer keyword names. Names that already
# match an infer parameter pass through unchanged; anything else is refused at
# load time rather than silently ignored.
SETTING_ALIASES = {
    "sway": "sway_sampling_coef",
    "cross_fade": "cross_fade_duration",
}
RESERVED = {"self", "ref_file", "ref_text", "gen_text", "show_info", "progress", "file_wave", "file_spec", "seed",
            "remove_silence"}


def parse_args():
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--config", required=True)
    p.add_argument("--root", default=None, help="directory that relative paths in the config are resolved against")
    p.add_argument("--port", type=int, default=None)
    p.add_argument("--idle-minutes", type=float, default=None)
    p.add_argument("--parent-pid", type=int, default=None, help="exit when this process is gone")
    p.add_argument("--tag", default=None, help="opaque value echoed by /health so the parent can recognise its service")
    return p.parse_args()


def process_alive(pid):
    """True while process `pid` exists. (No stdin watching: on Windows a thread
    blocked reading a pipe stalls the whole interpreter during imports.)"""
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.OpenProcess.restype = wintypes.HANDLE
        k32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        k32.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
        k32.CloseHandle.argtypes = (wintypes.HANDLE,)
        handle = k32.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
        if not handle:
            return False
        try:
            return k32.WaitForSingleObject(handle, 0) == 0x00000102  # WAIT_TIMEOUT: still running
        finally:
            k32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def die(code=0):
    try:
        sys.stderr.flush()
    except Exception:
        pass
    os._exit(code)


class Voice:
    def __init__(self, service, root):
        self.service = service
        self.root = root
        self.engine = str(service.get("engine") or "f5-tts")
        self.notice = str(service.get("notice") or "Synthetic voice.")
        self.seed = int(service.get("seed", 1234))
        self.state = "loading"
        self.error = None
        self.model = None
        self.kwargs = {}
        self.ref_clip = None
        self.ref_text = None
        self.lock = threading.Lock()

    def path(self, value):
        value = str(value)
        return value if os.path.isabs(value) else os.path.join(self.root, value)

    def read_reference_text(self):
        ref = self.service.get("reference") or {}
        with open(self.path(ref["textFile"]), encoding="utf-8") as f:
            node = json.load(f)
        for key in ref.get("textPath") or []:
            node = node[key]
        if not isinstance(node, str) or not node.strip():
            raise ValueError("reference text is empty or not a string")
        return node

    def load(self):
        try:
            ref = self.service.get("reference") or {}
            self.ref_clip = self.path(ref["clip"])
            if not os.path.isfile(self.ref_clip):
                raise FileNotFoundError("reference clip not found")
            self.ref_text = self.read_reference_text()
            weights = self.service.get("weights") or {}
            ckpt = self.path(weights["checkpoint"])
            vocab = self.path(weights["vocab"])
            for f in (ckpt, vocab):
                if not os.path.isfile(f):
                    raise FileNotFoundError("model weights not found: " + os.path.basename(f))

            import inspect
            from f5_tts.api import F5TTS

            accepted = set(inspect.signature(F5TTS.infer).parameters) - RESERVED
            kwargs = {}
            for name, value in (self.service.get("settings") or {}).items():
                key = SETTING_ALIASES.get(name, name)
                if key not in accepted:
                    raise ValueError(f"setting '{name}' is not accepted by F5TTS.infer")
                kwargs[key] = value
            self.kwargs = kwargs

            with contextlib.redirect_stdout(io.StringIO()):
                self.model = F5TTS(model=str(weights.get("model") or "F5TTS_v1_Base"), ckpt_file=ckpt,
                                   vocab_file=vocab, hf_cache_dir=self.path(weights["hfCache"]) if weights.get("hfCache") else None)
            self.state = "ready"
        except Exception as e:  # reported through /health; the parent decides what to do
            self.error = f"{type(e).__name__}: {e}"[:400]
            self.state = "failed"
            print("speech service failed to load:", self.error, file=sys.stderr, flush=True)

    def synthesise(self, text):
        import numpy as np
        with self.lock:
            # infer_process prints the text it is given; swallow stdout so no
            # request text reaches any log.
            with contextlib.redirect_stdout(io.StringIO()):
                wav, sr, _ = self.model.infer(ref_file=self.ref_clip, ref_text=self.ref_text, gen_text=text,
                                              seed=self.seed, show_info=lambda *a, **k: None, progress=None,
                                              **self.kwargs)
        x = np.asarray(wav, dtype=np.float32).reshape(-1)
        peak = float(np.abs(x).max()) if len(x) else 0.0
        if peak > 1.0:
            x = x / peak * 0.99
        pcm = (np.clip(x, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()
        return wav_bytes(pcm, int(sr), self.notice)


def info_chunk(notice):
    """RIFF LIST/INFO chunk with INAM (title) and ICMT (comment) = notice."""
    body = b"INFO"
    raw = notice.encode("utf-8") + b"\x00"
    for fourcc in (b"INAM", b"ICMT"):
        sub = fourcc + struct.pack("<I", len(raw)) + raw
        if len(raw) % 2:
            sub += b"\x00"
        body += sub
    return b"LIST" + struct.pack("<I", len(body)) + body


def wav_bytes(pcm, sr, notice):
    fmt = struct.pack("<HHIIHH", 1, 1, sr, sr * 2, 2, 16)
    chunks = b"fmt " + struct.pack("<I", len(fmt)) + fmt
    chunks += info_chunk(notice)
    chunks += b"data" + struct.pack("<I", len(pcm)) + pcm
    if len(pcm) % 2:
        chunks += b"\x00"
    return b"RIFF" + struct.pack("<I", 4 + len(chunks)) + b"WAVE" + chunks


def main():
    args = parse_args()
    with open(args.config, encoding="utf-8") as f:
        config = json.load(f)
    service = config.get("service") or {}
    root = os.path.abspath(args.root or os.getcwd())

    # Offline and cache locations before any model library is imported.
    for k, v in (service.get("env") or {}).items():
        os.environ[str(k)] = str(v)
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

    port = args.port or int(service["port"])
    idle_s = 60.0 * float(args.idle_minutes if args.idle_minutes is not None else service.get("idleMinutes", 20))
    voice = Voice(service, root)
    last_used = [time.monotonic()]

    class Handler(BaseHTTPRequestHandler):
        server_version = "thespis-voice"
        sys_version = ""

        def log_message(self, *a):  # no access log: nothing about requests is recorded
            pass

        def send_json(self, status, obj):
            body = json.dumps(obj).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path.split("?")[0] != "/health":
                return self.send_json(404, {"error": "not found"})
            out = {"ok": voice.state != "failed", "state": voice.state, "engine": voice.engine}
            if args.tag:
                out["tag"] = args.tag
            if voice.error:
                out["error"] = voice.error
            self.send_json(200, out)

        def do_POST(self):
            if self.path.split("?")[0] != "/speak":
                return self.send_json(404, {"error": "not found"})
            last_used[0] = time.monotonic()
            if voice.state != "ready":
                return self.send_json(503, {"error": f"model {voice.state}"})
            try:
                n = int(self.headers.get("Content-Length") or 0)
                if n <= 0 or n > 64 * 1024:
                    return self.send_json(400, {"error": "bad body"})
                body = json.loads(self.rfile.read(n).decode("utf-8"))
                text = body.get("text") if isinstance(body, dict) else None
                if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT:
                    return self.send_json(400, {"error": "send text (1-2000 characters)"})
            except Exception:
                return self.send_json(400, {"error": "bad json"})
            try:
                t0 = time.monotonic()
                data = voice.synthesise(text.strip())
                gen_s = time.monotonic() - t0
            except Exception as e:
                print("synthesis failed:", type(e).__name__, file=sys.stderr, flush=True)
                return self.send_json(500, {"error": "synthesis failed: " + type(e).__name__})
            finally:
                last_used[0] = time.monotonic()
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Thespis-Synthetic", "1")
            self.send_header("X-Generation-Seconds", f"{gen_s:.3f}")
            self.end_headers()
            self.wfile.write(data)

    try:
        httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    except OSError as e:
        print("speech service cannot bind port", port, "-", e, file=sys.stderr, flush=True)
        die(3)
    httpd.daemon_threads = True

    def idle_watch():
        while True:
            time.sleep(min(5.0, max(0.2, idle_s / 4)))
            if voice.state == "loading":  # the idle clock starts once the model is ready
                last_used[0] = time.monotonic()
                continue
            if not voice.lock.locked() and time.monotonic() - last_used[0] > idle_s:
                print("speech service idle; exiting", file=sys.stderr, flush=True)
                die(0)

    def parent_watch(pid):
        while True:
            time.sleep(2.0)
            if not process_alive(pid):
                print("speech service parent exited; exiting", file=sys.stderr, flush=True)
                die(0)

    threading.Thread(target=idle_watch, daemon=True).start()
    if args.parent_pid:
        threading.Thread(target=parent_watch, args=(args.parent_pid,), daemon=True).start()
    threading.Thread(target=voice.load, daemon=True).start()
    print("speech service listening on 127.0.0.1:%d" % port, file=sys.stderr, flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    die(0)


if __name__ == "__main__":
    main()
