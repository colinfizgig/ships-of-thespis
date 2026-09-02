import { useEffect, useRef, useState } from "react";
import { getTranscriber } from "../lib/transcribe";

// Record-and-transcribe button for the twin journal: MediaRecorder capture,
// then local in-browser Whisper. Hands back the editable transcript, the raw
// audio blob (stored server-side, gitignored), and the model that heard it.

interface Props {
  onTranscript: (text: string, audio: Blob, asrModel: string) => void;
  disabled?: boolean;
}

function pickMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  for (const type of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

export function Recorder({ onTranscript, disabled }: Props) {
  const [state, setState] = useState<"idle" | "recording" | "transcribing">("idle");
  const [status, setStatus] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    // Unmount: stop the mic and the clock.
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    recorderRef.current?.stream.getTracks().forEach((t) => t.stop());
  }, []);

  const start = async () => {
    setStatus(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      const mimeType = pickMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        void transcribe(new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" }));
      };
      recorderRef.current = recorder;
      recorder.start();
      setSeconds(0);
      timerRef.current = window.setInterval(() => setSeconds((s) => s + 1), 1000);
      setState("recording");
    } catch (error) {
      setStatus(error instanceof DOMException && error.name === "NotAllowedError"
        ? "Microphone access was denied — allow it in the browser and try again."
        : error instanceof Error ? error.message : "Unable to start recording");
      setState("idle");
    }
  };

  const stop = () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    recorderRef.current?.stop();
  };

  const transcribe = async (blob: Blob) => {
    setState("transcribing");
    setStatus("loading the transcriber…");
    try {
      const transcriber = await getTranscriber((p) => setStatus(p.detail));
      const text = await transcriber.transcribe(blob, (p) => setStatus(p.detail));
      if (!text) {
        setStatus("Heard nothing — try again a little closer to the mic.");
      } else {
        setStatus(null);
        onTranscript(text, blob, transcriber.model);
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Transcription failed");
    } finally {
      setState("idle");
    }
  };

  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <span className="twin-recorder">
      {state === "recording" ? (
        <button className="text-button twin-record-button recording" onClick={stop}>■ Stop ({clock})</button>
      ) : (
        <button className="text-button twin-record-button" disabled={disabled || state === "transcribing"} onClick={() => void start()}>
          {state === "transcribing" ? "Transcribing…" : "🎙 Record"}
        </button>
      )}
      {status && <span className="twin-recorder-status">{status}</span>}
    </span>
  );
}
