// Pluggable local transcription for the twin journal. v1 runs Whisper in the
// browser via transformers.js — WebGPU when the machine has it (large-v3-turbo),
// WASM otherwise (base.en). Audio never leaves the machine: the model executes
// in the page and its weights are cached by the browser after the first
// download. A server-side pass (faster-whisper) can implement this same
// interface later without touching any UI.

export interface TranscribeProgress {
  phase: "loading" | "transcribing";
  detail: string;
}

export interface Transcriber {
  model: string;
  transcribe(blob: Blob, onProgress?: (p: TranscribeProgress) => void): Promise<string>;
}

const WEBGPU_MODEL = "onnx-community/whisper-large-v3-turbo";
const WASM_MODEL = "onnx-community/whisper-base.en";

let singleton: Promise<Transcriber> | null = null;

/** Lazily create (and cache) the in-browser Whisper transcriber. */
export function getTranscriber(onProgress?: (p: TranscribeProgress) => void): Promise<Transcriber> {
  if (!singleton) {
    singleton = createWhisper(onProgress).catch((error) => {
      singleton = null;
      throw error;
    });
  }
  return singleton;
}

async function createWhisper(onProgress?: (p: TranscribeProgress) => void): Promise<Transcriber> {
  const { pipeline } = await import("@huggingface/transformers");
  const hasWebGPU = typeof navigator !== "undefined" && "gpu" in navigator;
  const model = hasWebGPU ? WEBGPU_MODEL : WASM_MODEL;

  const seen = new Map<string, number>();
  const asr = await pipeline("automatic-speech-recognition", model, {
    device: hasWebGPU ? "webgpu" : "wasm",
    // fp16 encoder + q4 decoder is the recommended budget for turbo on WebGPU;
    // the wasm fallback quantizes everything.
    dtype: hasWebGPU ? { encoder_model: "fp16", decoder_model_merged: "q4" } : "q8",
    progress_callback: (p: { status?: string; file?: string; progress?: number }) => {
      if (p.status !== "progress" || !p.file) return;
      seen.set(p.file, p.progress ?? 0);
      const values = [...seen.values()];
      const pct = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
      onProgress?.({ phase: "loading", detail: `downloading model (once): ${pct}%` });
    },
  });

  return {
    model,
    async transcribe(blob, onTranscribeProgress) {
      onTranscribeProgress?.({ phase: "transcribing", detail: "decoding audio" });
      const audio = await decodeMono16k(blob);
      onTranscribeProgress?.({ phase: "transcribing", detail: "transcribing" });
      // Chunking handles answers longer than Whisper's 30-second window.
      const out = (await asr(audio, { chunk_length_s: 30, stride_length_s: 5 })) as
        | { text: string }
        | { text: string }[];
      const text = Array.isArray(out) ? out.map((o) => o.text).join(" ") : out.text;
      return text.replace(/\s+/g, " ").trim();
    },
  };
}

/** Decode any recorded blob to the mono 16 kHz Float32Array Whisper expects. */
async function decodeMono16k(blob: Blob): Promise<Float32Array> {
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    if (decoded.numberOfChannels === 1) return Float32Array.from(decoded.getChannelData(0));
    const mono = new Float32Array(decoded.length);
    for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
      const data = decoded.getChannelData(channel);
      for (let i = 0; i < decoded.length; i++) mono[i] += data[i] / decoded.numberOfChannels;
    }
    return mono;
  } finally {
    void ctx.close();
  }
}
