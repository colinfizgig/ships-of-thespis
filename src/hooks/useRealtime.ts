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
  previousId?: string | null;
}

interface UseRealtimeOptions {
  onMessage: (update: MessageUpdate) => void;
  onError: (message: string) => void;
}

interface ServerEvent {
  type?: string;
  event_id?: string;
  item_id?: string;
  previous_item_id?: string | null;
  response_id?: string;
  delta?: string;
  transcript?: string;
  text?: string;
  error?: { code?: string; message?: string; type?: string };
  item?: {
    id?: string;
    role?: "user" | "assistant" | "system";
    type?: string;
  };
  response?: {
    id?: string;
    status?: "completed" | "cancelled" | "incomplete" | "failed" | "in_progress";
    status_details?: {
      reason?: "turn_detected" | "client_cancelled" | "max_output_tokens" | "content_filter" | string;
      error?: { message?: string };
    } | null;
  };
}

export function useRealtime({ onMessage, onError }: UseRealtimeOptions) {
  const [status, setStatus] = useState<RealtimeStatus>("idle");
  const [inputMode, setInputModeState] = useState<VoiceInputMode>("natural");
  const [inputModeReady, setInputModeReady] = useState(true);
  const [voicePresentationActive, setVoicePresentationActive] = useState(false);
  const [voicePresentationMessageId, setVoicePresentationMessageId] = useState<string | null>(null);
  const [revealedVoiceMessageId, setRevealedVoiceMessageId] = useState<string | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const inputModeRef = useRef<VoiceInputMode>("natural");
  const inputModeReadyRef = useRef(true);
  const pendingInputModeRef = useRef<VoiceInputMode | null>(null);
  const modeUpdateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdingRef = useRef(false);
  const responsePendingRef = useRef(false);
  const responseInProgressRef = useRef(false);
  const audioPlayingRef = useRef(false);
  const intentionalCancelRef = useRef(false);
  const voicePresentationMessageIdRef = useRef<string | null>(null);
  const latestConversationItemIdRef = useRef<string | null>(null);
  const previousItemIdRef = useRef(new Map<string, string | null>());
  const responsePreviousItemIdRef = useRef(new Map<string, string | null>());
  const completedAssistantResponseIdsRef = useRef(new Set<string>());
  const ignoredInputItemIdsRef = useRef(new Set<string>());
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

  const setMicrophoneEnabled = useCallback((enabled: boolean) => {
    const track = streamRef.current?.getAudioTracks()[0];
    if (track) track.enabled = enabled;
  }, []);

  const clearModeUpdateTimer = useCallback(() => {
    if (modeUpdateTimerRef.current) clearTimeout(modeUpdateTimerRef.current);
    modeUpdateTimerRef.current = null;
  }, []);

  const startVoicePresentation = useCallback(() => {
    voicePresentationMessageIdRef.current = null;
    setVoicePresentationMessageId(null);
    setRevealedVoiceMessageId(null);
    setVoicePresentationActive(true);
  }, []);

  const captureVoicePresentationMessage = useCallback((id: string) => {
    voicePresentationMessageIdRef.current = id;
    setVoicePresentationMessageId(id);
    setVoicePresentationActive(true);
  }, []);

  const completeVoicePresentation = useCallback(() => {
    const completedMessageId = voicePresentationMessageIdRef.current;
    voicePresentationMessageIdRef.current = null;
    setVoicePresentationMessageId(null);
    setVoicePresentationActive(false);
    if (completedMessageId) setRevealedVoiceMessageId(completedMessageId);
  }, []);

  const finishTurn = useCallback(() => {
    if (
      responsePendingRef.current ||
      responseInProgressRef.current ||
      audioPlayingRef.current
    ) {
      setMicrophoneEnabled(false);
      setStatus("speaking");
      return;
    }
    const canListen =
      inputModeRef.current === "natural" &&
      inputModeReadyRef.current &&
      !holdingRef.current;
    setMicrophoneEnabled(canListen);
    if (!holdingRef.current) setStatus("listening");
  }, [setMicrophoneEnabled]);

  const disconnect = useCallback(() => {
    clearModeUpdateTimer();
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
    inputModeRef.current = "natural";
    inputModeReadyRef.current = true;
    pendingInputModeRef.current = null;
    holdingRef.current = false;
    responsePendingRef.current = false;
    responseInProgressRef.current = false;
    audioPlayingRef.current = false;
    intentionalCancelRef.current = false;
    voicePresentationMessageIdRef.current = null;
    latestConversationItemIdRef.current = null;
    previousItemIdRef.current.clear();
    responsePreviousItemIdRef.current.clear();
    completedAssistantResponseIdsRef.current.clear();
    ignoredInputItemIdsRef.current.clear();
    setInputModeState("natural");
    setInputModeReady(true);
    setVoicePresentationActive(false);
    setVoicePresentationMessageId(null);
    setRevealedVoiceMessageId(null);
    setStatus("idle");
  }, [clearModeUpdateTimer]);

  useEffect(() => disconnect, [disconnect]);

  const rememberConversationItem = useCallback(
    (itemId: string | undefined, previousItemId?: string | null) => {
      if (!itemId) return;
      const previous = previousItemId === undefined
        ? latestConversationItemIdRef.current
        : previousItemId;
      previousItemIdRef.current.set(itemId, previous);
      latestConversationItemIdRef.current = itemId;
    },
    [],
  );

  const previousIdFor = useCallback((itemId: string, responseId?: string) => {
    if (previousItemIdRef.current.has(itemId)) {
      return previousItemIdRef.current.get(itemId) ?? null;
    }
    if (responseId && responsePreviousItemIdRef.current.has(responseId)) {
      return responsePreviousItemIdRef.current.get(responseId) ?? null;
    }
    return null;
  }, []);

  const isBenignConcurrentResponseError = useCallback((event: ServerEvent) => {
    const code = event.error?.code || "";
    const message = event.error?.message || "";
    return /active[_ ]response|response[_ ]in[_ ]progress|conversation_already_has_active_response/i.test(code) ||
      /response.{0,40}(already active|in progress|finish|finishes)|processed after.{0,40}(finish|finishes)/i.test(message);
  }, []);

  const handleServerEvent = useCallback((event: ServerEvent) => {
    const id = event.item_id || event.response_id || crypto.randomUUID();

    switch (event.type) {
      case "conversation.item.created":
        rememberConversationItem(event.item?.id || event.item_id, event.previous_item_id);
        break;
      case "input_audio_buffer.committed":
        rememberConversationItem(event.item_id, event.previous_item_id);
        if (inputModeRef.current !== "natural") break;
        if (
          responsePendingRef.current ||
          responseInProgressRef.current ||
          audioPlayingRef.current
        ) {
          if (event.item_id) {
            ignoredInputItemIdsRef.current.add(event.item_id);
            sendEvent({ type: "conversation.item.delete", item_id: event.item_id });
          }
          break;
        }
        responsePendingRef.current = true;
        startVoicePresentation();
        setMicrophoneEnabled(false);
        setStatus("speaking");
        if (!sendEvent({ type: "response.create" })) {
          responsePendingRef.current = false;
          completeVoicePresentation();
          finishTurn();
          callbacksRef.current.onError("The spoken reply could not be requested.");
        }
        break;
      case "conversation.item.input_audio_transcription.completed":
        if (ignoredInputItemIdsRef.current.delete(id)) break;
        if (event.transcript?.trim()) {
          callbacksRef.current.onMessage({
            id,
            role: "user",
            text: event.transcript.trim(),
            final: true,
            previousId: previousIdFor(id),
          });
        }
        break;
      case "response.output_audio_transcript.delta":
        if (event.delta) {
          captureVoicePresentationMessage(id);
        }
        setStatus("speaking");
        break;
      case "response.output_audio_transcript.done":
        if (event.response_id && completedAssistantResponseIdsRef.current.has(event.response_id)) break;
        if ((event.transcript || event.text)?.trim()) {
          if (event.response_id) completedAssistantResponseIdsRef.current.add(event.response_id);
          captureVoicePresentationMessage(id);
          callbacksRef.current.onMessage({
            id,
            role: "assistant",
            text: (event.transcript || event.text || "").trim(),
            final: true,
            previousId: previousIdFor(id, event.response_id),
          });
        }
        break;
      case "session.updated": {
        const nextMode = pendingInputModeRef.current;
        if (!nextMode) break;
        clearModeUpdateTimer();
        pendingInputModeRef.current = null;
        inputModeRef.current = nextMode;
        inputModeReadyRef.current = true;
        setInputModeState(nextMode);
        setInputModeReady(true);
        if (!responseInProgressRef.current && !audioPlayingRef.current) finishTurn();
        break;
      }
      case "input_audio_buffer.speech_started":
        if (!responseInProgressRef.current && !audioPlayingRef.current) setStatus("hearing");
        break;
      case "input_audio_buffer.speech_stopped":
        if (!responseInProgressRef.current && !audioPlayingRef.current) setStatus("listening");
        break;
      case "response.created":
        responsePendingRef.current = false;
        responseInProgressRef.current = true;
        if (event.response?.id) {
          responsePreviousItemIdRef.current.set(
            event.response.id,
            latestConversationItemIdRef.current,
          );
        }
        startVoicePresentation();
        setMicrophoneEnabled(false);
        setStatus("speaking");
        break;
      case "output_audio_buffer.started":
        audioPlayingRef.current = true;
        setMicrophoneEnabled(false);
        setStatus("speaking");
        break;
      case "output_audio_buffer.stopped":
        audioPlayingRef.current = false;
        completeVoicePresentation();
        if (!responseInProgressRef.current) finishTurn();
        break;
      case "output_audio_buffer.cleared":
        audioPlayingRef.current = false;
        completeVoicePresentation();
        if (!responseInProgressRef.current && !holdingRef.current) finishTurn();
        break;
      case "response.done": {
        responsePendingRef.current = false;
        responseInProgressRef.current = false;
        const responseStatus = event.response?.status;
        const reason = event.response?.status_details?.reason;

        if (responseStatus === "incomplete") {
          if (reason === "max_output_tokens") {
            callbacksRef.current.onError(
              "The spoken reply reached its length limit and ended early. Please ask the figure to continue.",
            );
          } else if (reason === "content_filter") {
            callbacksRef.current.onError("The spoken reply was stopped by a safety check.");
          } else {
            callbacksRef.current.onError("The spoken reply ended before it was complete.");
          }
        } else if (responseStatus === "cancelled") {
          intentionalCancelRef.current = false;
        } else if (responseStatus === "failed") {
          completeVoicePresentation();
          setStatus("error");
          callbacksRef.current.onError(
            event.response?.status_details?.error?.message || "The spoken reply could not be completed.",
          );
          break;
        }

        if (!audioPlayingRef.current) completeVoicePresentation();
        if (!audioPlayingRef.current && !holdingRef.current) finishTurn();
        break;
      }
      case "error":
        if (isBenignConcurrentResponseError(event)) break;
        responsePendingRef.current = false;
        responseInProgressRef.current = false;
        completeVoicePresentation();
        setStatus("error");
        callbacksRef.current.onError(event.error?.message || "The voice session encountered an error.");
        break;
    }
  }, [
    captureVoicePresentationMessage,
    clearModeUpdateTimer,
    completeVoicePresentation,
    finishTurn,
    isBenignConcurrentResponseError,
    previousIdFor,
    rememberConversationItem,
    sendEvent,
    setMicrophoneEnabled,
    startVoicePresentation,
  ]);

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
          finishTurn();
        } else {
          responsePendingRef.current = true;
          startVoicePresentation();
          setMicrophoneEnabled(false);
          setStatus("speaking");
          if (!sendEvent({ type: "response.create" })) {
            responsePendingRef.current = false;
            throw new Error("The opening reply could not be requested.");
          }
        }
      } catch (error) {
        disconnect();
        setStatus("error");
        const message = error instanceof Error ? error.message : "Voice could not be started.";
        callbacksRef.current.onError(message);
        throw error;
      }
    },
    [disconnect, finishTurn, handleServerEvent, sendEvent, setMicrophoneEnabled, startVoicePresentation],
  );

  const sendText = useCallback(
    (text: string) => {
      if (responsePendingRef.current || responseInProgressRef.current || audioPlayingRef.current) {
        return false;
      }
      const id = crypto.randomUUID();
      const previousId = latestConversationItemIdRef.current;
      rememberConversationItem(id, previousId);
      callbacksRef.current.onMessage({ id, role: "user", text, final: true, previousId });
      sendEvent({
        type: "conversation.item.create",
        item: {
          id,
          type: "message",
          role: "user",
          content: [{ type: "input_text", text }],
        },
      });
      responsePendingRef.current = true;
      startVoicePresentation();
      setMicrophoneEnabled(false);
      setStatus("speaking");
      if (!sendEvent({ type: "response.create" })) {
        responsePendingRef.current = false;
        completeVoicePresentation();
        finishTurn();
        callbacksRef.current.onError("The spoken reply could not be requested.");
        return false;
      }
      return true;
    },
    [completeVoicePresentation, finishTurn, rememberConversationItem, sendEvent, setMicrophoneEnabled, startVoicePresentation],
  );

  const setInputMode = useCallback(
    (mode: VoiceInputMode) => {
      if (mode === inputModeRef.current || pendingInputModeRef.current) return;

      holdingRef.current = false;
      setMicrophoneEnabled(false);
      pendingInputModeRef.current = mode;
      inputModeReadyRef.current = false;
      setInputModeReady(false);

      const sent = sendEvent({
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
                      create_response: false,
                      interrupt_response: false,
                    }
                  : null,
            },
          },
        },
      });

      if (!sent) {
        pendingInputModeRef.current = null;
        inputModeReadyRef.current = true;
        setInputModeReady(true);
        finishTurn();
        callbacksRef.current.onError("The voice input mode could not be changed.");
        return;
      }

      clearModeUpdateTimer();
      modeUpdateTimerRef.current = setTimeout(() => {
        if (!pendingInputModeRef.current) return;
        pendingInputModeRef.current = null;
        inputModeReadyRef.current = true;
        setInputModeReady(true);
        finishTurn();
        callbacksRef.current.onError("The voice input mode change timed out. Please try again.");
      }, 3000);
    },
    [clearModeUpdateTimer, finishTurn, sendEvent, setMicrophoneEnabled],
  );

  const beginHold = useCallback(() => {
    if (
      inputModeRef.current !== "hold" ||
      !inputModeReadyRef.current ||
      holdingRef.current ||
      responsePendingRef.current
    ) return;

    holdingRef.current = true;
    sendEvent({ type: "input_audio_buffer.clear" });

    if (responseInProgressRef.current) {
      intentionalCancelRef.current = true;
      sendEvent({ type: "response.cancel" });
    }
    if (audioPlayingRef.current) {
      sendEvent({ type: "output_audio_buffer.clear" });
    }

    setMicrophoneEnabled(true);
    setStatus("hearing");
  }, [sendEvent, setMicrophoneEnabled]);

  const endHold = useCallback(() => {
    if (
      inputModeRef.current !== "hold" ||
      !inputModeReadyRef.current ||
      !holdingRef.current
    ) return;

    holdingRef.current = false;
    setMicrophoneEnabled(false);
    const committed = sendEvent({ type: "input_audio_buffer.commit" });
    if (!committed) {
      callbacksRef.current.onError("The recorded message could not be sent.");
      setStatus("listening");
      return;
    }

    responsePendingRef.current = true;
    startVoicePresentation();
    setStatus("speaking");
    if (!sendEvent({ type: "response.create" })) {
      responsePendingRef.current = false;
      completeVoicePresentation();
      callbacksRef.current.onError("The spoken reply could not be requested.");
      setStatus("listening");
    }
  }, [completeVoicePresentation, sendEvent, setMicrophoneEnabled, startVoicePresentation]);

  return {
    status,
    inputMode,
    inputModeReady,
    voicePresentationActive,
    voicePresentationMessageId,
    revealedVoiceMessageId,
    connect,
    disconnect,
    sendText,
    setInputMode,
    beginHold,
    endHold,
  };
}
