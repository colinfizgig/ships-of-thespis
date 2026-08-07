import { useCallback, useEffect, useRef, useState } from "react";
import type {
  RealtimeStatus,
  TranscriptMessage,
  VoiceInputMode,
} from "../types";

interface MessageUpdate {
  id: string;
  role: "user" | "assistant";
  text: string;
  final: boolean;
  append?: boolean;
}

interface UseRealtimeOptions {
  onMessage: (update: MessageUpdate) => void;
  onError: (message: string) => void;
}

interface ServerEvent {
  type?: string;
  item_id?: string;
  response_id?: string;
  delta?: string;
  transcript?: string;
  text?: string;
  error?: { message?: string };
}

export function useRealtime({ onMessage, onError }: UseRealtimeOptions) {
  const [status, setStatus] = useState<RealtimeStatus>("idle");
  const [inputMode, setInputModeState] = useState<VoiceInputMode>("natural");
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const callbacksRef = useRef({ onMessage, onError });

  useEffect(() => {
    callbacksRef.current = { onMessage, onError };
  }, [onMessage, onError]);

  const sendEvent = useCallback((event: Record<string, unknown>) => {
    const channel = channelRef.current;
    if (!channel || channel.readyState !== "open") return false;
    channel.send(JSON.stringify(event));
    return true;
  }, []);

  const disconnect = useCallback(() => {
    channelRef.current?.close();
    peerRef.current?.close();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.srcObject = null;
    }
    channelRef.current = null;
    peerRef.current = null;
    streamRef.current = null;
    audioRef.current = null;
    setStatus("idle");
  }, []);

  useEffect(() => disconnect, [disconnect]);

  const handleServerEvent = useCallback((event: ServerEvent) => {
    const id = event.item_id || event.response_id || crypto.randomUUID();

    switch (event.type) {
      case "conversation.item.input_audio_transcription.completed":
        if (event.transcript?.trim()) {
          callbacksRef.current.onMessage({
            id,
            role: "user",
            text: event.transcript.trim(),
            final: true,
          });
        }
        break;
      case "response.output_audio_transcript.delta":
      case "response.output_text.delta":
        if (event.delta) {
          callbacksRef.current.onMessage({
            id,
            role: "assistant",
            text: event.delta,
            final: false,
            append: true,
          });
        }
        setStatus("speaking");
        break;
      case "response.output_audio_transcript.done":
      case "response.output_text.done":
        if ((event.transcript || event.text)?.trim()) {
          callbacksRef.current.onMessage({
            id,
            role: "assistant",
            text: (event.transcript || event.text || "").trim(),
            final: true,
          });
        }
        break;
      case "input_audio_buffer.speech_started":
        setStatus("hearing");
        break;
      case "input_audio_buffer.speech_stopped":
        setStatus("listening");
        break;
      case "response.created":
        setStatus("speaking");
        break;
      case "response.done":
        setStatus("listening");
        break;
      case "error":
        setStatus("error");
        callbacksRef.current.onError(event.error?.message || "The voice session encountered an error.");
        break;
    }
  }, []);

  const connect = useCallback(
    async (figureId: string, figureName: string, history: TranscriptMessage[]) => {
      disconnect();
      setStatus("connecting");

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Voice conversations require microphone access in a supported browser.");
        }

        const tokenResponse = await fetch(`/api/realtime-token?figure=${encodeURIComponent(figureId)}`);
        const tokenData = await tokenResponse.json();
        if (!tokenResponse.ok || !tokenData.value) {
          throw new Error(tokenData.error || "Voice could not be started.");
        }

        const peer = new RTCPeerConnection();
        const audio = new Audio();
        audio.autoplay = true;
        peer.ontrack = (event) => {
          audio.srcObject = event.streams[0];
          void audio.play().catch(() => undefined);
        };

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        const audioTrack = stream.getAudioTracks()[0];
        peer.addTrack(audioTrack, stream);

        const channel = peer.createDataChannel("oai-events");
        channel.onmessage = (event) => {
          try {
            handleServerEvent(JSON.parse(event.data) as ServerEvent);
          } catch {
            // Ignore malformed diagnostic events while keeping the conversation alive.
          }
        };

        peerRef.current = peer;
        channelRef.current = channel;
        streamRef.current = stream;
        audioRef.current = audio;

        const opened = new Promise<void>((resolve, reject) => {
          channel.onopen = () => resolve();
          channel.onerror = () => reject(new Error("The voice connection could not be opened."));
        });

        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        const sdpResponse = await fetch("https://api.openai.com/v1/realtime/calls", {
          method: "POST",
          body: offer.sdp,
          headers: {
            Authorization: `Bearer ${tokenData.value}`,
            "Content-Type": "application/sdp",
          },
        });
        if (!sdpResponse.ok) throw new Error("The voice connection was declined.");

        await peer.setRemoteDescription({ type: "answer", sdp: await sdpResponse.text() });
        await opened;

        if (history.length) {
          const transcript = history
            .filter((message) => message.final && message.text.trim())
            .map((message) => `${message.role === "assistant" ? figureName : "Visitor"}: ${message.text}`)
            .join("\n\n");
          sendEvent({
            type: "conversation.item.create",
            item: {
              type: "message",
              role: "user",
              content: [
                {
                  type: "input_text",
                  text: `The encounter has already proceeded as follows. Treat this transcript as prior context and wait for the visitor's next contribution.\n\n${transcript}`,
                },
              ],
            },
          });
        } else {
          sendEvent({ type: "response.create" });
        }

        setStatus("listening");
      } catch (error) {
        disconnect();
        setStatus("error");
        const message = error instanceof Error ? error.message : "Voice could not be started.";
        callbacksRef.current.onError(message);
        throw error;
      }
    },
    [disconnect, handleServerEvent, sendEvent],
  );

  const sendText = useCallback(
    (text: string) => {
      const id = crypto.randomUUID();
      callbacksRef.current.onMessage({ id, role: "user", text, final: true });
      sendEvent({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text }],
        },
      });
      sendEvent({ type: "response.create" });
    },
    [sendEvent],
  );

  const setInputMode = useCallback(
    (mode: VoiceInputMode) => {
      setInputModeState(mode);
      const track = streamRef.current?.getAudioTracks()[0];
      if (track) track.enabled = mode === "natural";
      sendEvent({
        type: "session.update",
        session: {
          type: "realtime",
          audio: {
            input: {
              turn_detection:
                mode === "natural"
                  ? {
                      type: "semantic_vad",
                      eagerness: "low",
                      create_response: true,
                      interrupt_response: true,
                    }
                  : null,
            },
          },
        },
      });
      setStatus("listening");
    },
    [sendEvent],
  );

  const beginHold = useCallback(() => {
    if (inputMode !== "hold") return;
    const track = streamRef.current?.getAudioTracks()[0];
    if (track) track.enabled = true;
    setStatus("hearing");
  }, [inputMode]);

  const endHold = useCallback(() => {
    if (inputMode !== "hold") return;
    const track = streamRef.current?.getAudioTracks()[0];
    if (track) track.enabled = false;
    sendEvent({ type: "input_audio_buffer.commit" });
    sendEvent({ type: "response.create" });
    setStatus("listening");
  }, [inputMode, sendEvent]);

  return {
    status,
    inputMode,
    connect,
    disconnect,
    sendText,
    setInputMode,
    beginHold,
    endHold,
  };
}
