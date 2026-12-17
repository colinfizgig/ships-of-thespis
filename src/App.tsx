import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SandboxPanel } from "./components/SandboxPanel";
import { AttributedReply, AttributionProvider, SourcesToggle } from "./components/Attribution";
import { textHash, type Attribution } from "./lib/attribution";
import { SpeakButton, SpeakRepliesToggle, SpeechAutoplay } from "./components/Speech";
import { DemoBar } from "./components/DemoBar";
import { StatusBadge } from "./components/StatusBadge";
import { ThemeToggle } from "./components/ThemeToggle";
import { figureFallbacks } from "./data/figures";
import { CassExperience } from "./experiences/cass/CassExperience";
import { useRealtime } from "./hooks/useRealtime";
import { useSandbox } from "./hooks/useSandbox";
import { briefIsEmpty, streamChat } from "./hooks/useStreamingChat";
import { SourceScan } from "./screens/SourceScan";
import { Evaluate } from "./screens/Evaluate";
import { Wizard } from "./screens/Wizard";
import { Workshop } from "./screens/Workshop";
import { TwinStudio } from "./screens/TwinStudio";
import { Worlds } from "./screens/Worlds";
import type {
  ConversationMode,
  FigureManifest,
  ProviderStatus,
  RealityVariable,
  RealtimeStatus,
  SessionSummary,
  TranscriptMessage,
} from "./types";

// Render *asterisked* spans as action beats (italic) inside message text.
function renderWithActions(text: string) {
  const parts = text.split(/(\*[^*\n]+\*)/g);
  if (parts.length === 1) return text;
  return parts.map((part, index) =>
    part.startsWith("*") && part.endsWith("*") && part.length > 2
      ? <em key={index} className="action-beat">{part.slice(1, -1)}</em>
      : <span key={index}>{part}</span>,
  );
}

function stageNoteFor(variable: RealityVariable, value: unknown): string {
  switch (variable.type) {
    case "enum":
    case "era": {
      const option = variable.options?.find((entry) => entry.value === value);
      return `(${variable.label}: ${option ? option.label : String(value)}.)`;
    }
    case "toggle":
      return `(${variable.label}: ${value ? "now so" : "no longer"}.)`;
    case "slider":
      return `(${variable.label} shifts.)`;
    case "text": {
      const text = typeof value === "string" ? value.trim() : "";
      return text ? `(${variable.label}: ${text}.)` : `(${variable.label} changes.)`;
    }
    default:
      return "(The scene shifts.)";
  }
}

function statusCopy(status: RealtimeStatus, name: string) {
  const copy: Record<RealtimeStatus, string> = {
    idle: "Voice off",
    connecting: "Opening the channel…",
    listening: `${name} is listening`,
    hearing: `${name} can hear you`,
    speaking: `${name} is speaking`,
    error: "Voice unavailable",
  };
  return copy[status];
}

function App() {
  const [figures, setFigures] = useState<FigureManifest[]>(figureFallbacks);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sessionStarted, setSessionStarted] = useState(false);
  const [mode, setMode] = useState<ConversationMode | null>(null);
  const [messages, setMessages] = useState<TranscriptMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  // Someone is speaking right now (deltas are arriving) — the visitor may cut in.
  const [speaking, setSpeaking] = useState(false);
  const cutInRef = useRef<AbortController | null>(null);
  const roundRef = useRef<Promise<TranscriptMessage[]> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  const [sandboxOpen, setSandboxOpen] = useState(false);
  // Director notes in the transcript can pull you out of the scene; hide them.
  const [notesHidden, setNotesHidden] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("off-book-notes") === "hidden";
    } catch {
      return false;
    }
  });
  const toggleNotes = () =>
    setNotesHidden((current) => {
      const next = !current;
      try {
        window.localStorage.setItem("off-book-notes", next ? "hidden" : "shown");
      } catch {
        // ignore
      }
      return next;
    });
  const [wizardOpen, setWizardOpen] = useState(false);
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [evalOpen, setEvalOpen] = useState(false);
  const [worldsOpen, setWorldsOpen] = useState(false);
  const [twinOpen, setTwinOpen] = useState(false);
  const [worldCount, setWorldCount] = useState(0);
  useEffect(() => {
    if (worldsOpen) return;
    fetch("/api/worlds").then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.worlds) setWorldCount(d.worlds.length); }).catch(() => undefined);
  }, [worldsOpen]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const pendingResumeRef = useRef<{ characterId: string; scenarioSnapshot: { values?: Record<string, unknown>; sceneNote?: string; openingBeat?: string } } | null>(null);
  const sandbox = useSandbox(selectedId);

  const reloadSessions = useCallback(() => {
    fetch("/api/sessions")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { sessions?: SessionSummary[] } | null) => {
        if (data?.sessions) setSessions(data.sessions);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    reloadSessions();
  }, [reloadSessions]);

  // Apply a resumed session's scenario snapshot after the sandbox has reset
  // for the newly selected figure.
  useEffect(() => {
    const pending = pendingResumeRef.current;
    if (pending && selectedId === pending.characterId) {
      sandbox.hydrate(pending.scenarioSnapshot || {});
      pendingResumeRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const reloadFigures = useCallback(() => {
    fetch("/api/figures")
      .then(async (response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then((data: { figures?: FigureManifest[] }) => {
        if (data.figures?.length) {
          const liveIds = new Set(data.figures.map((figure) => figure.id));
          setFigures([
            ...data.figures,
            ...(import.meta.env.VITE_DEMO === "1" ? [] : figureFallbacks.filter((figure) => !liveIds.has(figure.id))),
          ]);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadStatus = () => {
      fetch("/api/status")
        .then((response) => (response.ok ? response.json() : null))
        .then((data: ProviderStatus | null) => {
          if (data && !cancelled) setProviderStatus(data);
        })
        .catch(() => undefined);
    };
    loadStatus();
    const timer = window.setInterval(loadStatus, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    reloadFigures();
  }, [reloadFigures]);

  const selectedFigure = useMemo(
    () => figures.find((figure) => figure.id === selectedId) || null,
    [figures, selectedId],
  );

  const handleRealtimeMessage = useCallback(
    (update: { id: string; role: "user" | "assistant"; text: string; final: boolean; append?: boolean; previousId?: string | null }) => {
      setMessages((current) => {
        const index = current.findIndex((message) => message.id === update.id);
        if (index === -1) {
          const { previousId, append: _append, ...message } = update;
          if (!previousId) return [...current, message];
          const previousIndex = current.findIndex((entry) => entry.id === previousId);
          if (previousIndex === -1) return [...current, message];
          const next = [...current];
          next.splice(previousIndex + 1, 0, message);
          return next;
        }
        const next = [...current];
        const existing = next[index];
        next[index] = {
          ...existing,
          text: update.append ? `${existing.text}${update.text}` : update.text,
          final: update.final,
        };
        return next;
      });
    },
    [],
  );

  const realtime = useRealtime({
    onMessage: handleRealtimeMessage,
    onError: setNotice,
  });

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading, realtime.voicePresentationActive, realtime.revealedVoiceMessageId]);

  const requestTextReply = useCallback(
    async (history: TranscriptMessage[], options: { beat?: boolean } = {}): Promise<TranscriptMessage[]> => {
      if (!selectedFigure) return history;
      setLoading(true);
      setNotice(null);
      // Everything appended this round, in order — returned so callers that
      // chain rounds (beats) can build the next history without waiting on state.
      const appended: TranscriptMessage[] = [];
      // One transcript entry per speaker this round; ids allocated as speakers begin.
      const replyIds = new Map<string, string>();
      const turnKey = (speaker: string, turn?: number) => `${speaker}#${turn ?? 0}`;
      const idFor = (speaker: string, turn?: number) => {
        const key = turnKey(speaker, turn);
        let id = replyIds.get(key);
        if (!id) {
          id = crypto.randomUUID();
          replyIds.set(key, id);
        }
        return id;
      };
      // What each streaming entry holds so far — kept for a cut-in.
      const partial = new Map<string, { speaker: string; name: string; text: string }>();
      const controller = new AbortController();
      cutInRef.current = controller;
      const visitorLabel = sandbox.playAs
        ? figures.find((figure) => figure.id === sandbox.playAs)?.shortName || "the visitor"
        : sandbox.visitor.name.trim() || "the visitor";
      const nameFor = (speaker: string, fallback?: string) =>
        figures.find((figure) => figure.id === speaker)?.shortName || fallback || speaker;
      const speakerErrors: string[] = [];
      // Speakers whose take was just retracted: the retake note that follows
      // belongs BEFORE the entry it produced, not after.
      const retracted = new Set<string>();
      try {
        await streamChat({
          figureId: selectedFigure.id,
          sessionId: sessionId || undefined,
          scenario: { ...sandbox.scenario, beat: options.beat === true },
          signal: controller.signal,
          messages: history
            .filter((message) => message.final && message.kind !== "director")
            .map(({ role, text, speaker, kind, interrupted, cutBy }) => ({ role, text, speaker, kind, interrupted, cutBy })),
          onStage: (text) => {
            const entry: TranscriptMessage = { id: crypto.randomUUID(), role: "system", kind: "stage", text, final: true };
            appended.push(entry);
            setMessages((current) => [...current, entry]);
          },
          onFinalCut: (why, lines) => {
            // Replace this round's spoken lines with the director's cut.
            const ids = new Set(replyIds.values());
            const cut: TranscriptMessage[] = lines.map((line) =>
              line.role === "system"
                ? { id: crypto.randomUUID(), role: "system", kind: "stage", text: line.text, final: true }
                : { id: crypto.randomUUID(), role: "assistant", text: line.text, final: true, speaker: line.speaker, speakerName: nameFor(line.speaker || "", line.name), ...(line.interrupted ? { interrupted: true, cutBy: line.cutBy } : {}) },
            );
            const note: TranscriptMessage = { id: crypto.randomUUID(), role: "system", kind: "director", text: `Final cut${why ? ` — ${why}` : ""}`, final: true };
            const kept = appended.filter((message) => !ids.has(message.id));
            appended.splice(0, appended.length, ...kept, note, ...cut);
            setMessages((current) => [...current.filter((message) => !ids.has(message.id)), note, ...cut]);
          },
          onLedger: (ledger) => sandbox.setSceneLedger(ledger),
          onInner: (states) => sandbox.setInner(states),
          onRecalled: sandbox.noteRecalled,
          // Source marks for a settled line: attach to the entry whose text it was computed on.
          onAttribution: (speaker, hash, attribution) => {
            setMessages((current) => {
              const at = current.findIndex((message) => message.role === "assistant" && (message.speaker || selectedFigure.id) === speaker && textHash(message.text) === hash);
              if (at < 0) return current;
              const next = [...current];
              next[at] = { ...next[at], attribution };
              return next;
            });
          },
          onSpeakerStart: (speaker, name, turn) => {
            const id = idFor(speaker, turn);
            setLoading(false);
            setSpeaking(true);
            partial.set(id, { speaker, name: nameFor(speaker, name), text: "" });
            setMessages((current) =>
              current.some((message) => message.id === id)
                ? current
                : [...current, { id, role: "assistant", text: "", final: false, speaker, speakerName: nameFor(speaker, name) }],
            );
          },
          onDelta: (delta, speaker, turn) => {
            const id = idFor(speaker, turn);
            const held = partial.get(id) || { speaker, name: nameFor(speaker), text: "" };
            partial.set(id, { ...held, text: held.text + delta });
            setMessages((current) => {
              if (!current.some((message) => message.id === id)) {
                setLoading(false);
                return [...current, { id, role: "assistant", text: delta, final: false, speaker, speakerName: nameFor(speaker) }];
              }
              return current.map((message) => (message.id === id ? { ...message, text: message.text + delta } : message));
            });
          },
          onSpeakerDone: ({ speaker, name, text, turn, interrupted, cutBy }) => {
            const id = idFor(speaker, turn);
            partial.delete(id);
            setSpeaking(false);
            const flags = interrupted ? { interrupted: true, cutBy } : {};
            appended.push({ id, role: "assistant", text, final: true, speaker, speakerName: nameFor(speaker, name), ...flags });
            setMessages((current) =>
              current.some((message) => message.id === id)
                ? current.map((message) => (message.id === id ? { ...message, text, final: true, ...flags } : message))
                : [...current, { id, role: "assistant", text, final: true, speaker, speakerName: nameFor(speaker, name), ...flags }],
            );
          },
          onSilence: (why) => {
            const note = { id: crypto.randomUUID(), role: "system" as const, kind: "director" as const, text: `A beat passes. No one speaks.${why ? ` (${why})` : ""}`, final: true };
            appended.push(note);
            setMessages((current) => [...current, note]);
          },
          onSpeakerError: (_speaker, error) => speakerErrors.push(error),
          onDirector: (speaker, name, note, turn) => {
            const entry: TranscriptMessage = { id: crypto.randomUUID(), role: "system", kind: "director", text: note, speaker, speakerName: nameFor(speaker, name), final: true };
            const takeId = speaker && retracted.has(speaker) ? idFor(speaker, turn) : null;
            if (takeId) retracted.delete(speaker as string);
            const insertBefore = (list: TranscriptMessage[]) => {
              const at = takeId ? list.findIndex((message) => message.id === takeId) : -1;
              return at >= 0 ? [...list.slice(0, at), entry, ...list.slice(at)] : [...list, entry];
            };
            appended.splice(0, appended.length, ...insertBefore(appended));
            setMessages((current) => insertBefore(current));
          },
          onSpeakerRetract: (speaker, _reason, turn) => {
            // Wipe the retracted take; the retake streams into the same entry.
            const id = idFor(speaker, turn);
            partial.set(id, { speaker, name: nameFor(speaker), text: "" });
            if (speaker) retracted.add(speaker);
            setMessages((current) => current.map((message) => (message.id === id ? { ...message, text: "", final: false } : message)));
          },
        });
        // Finalize any straggler placeholders; drop empties.
        setMessages((current) =>
          current
            .filter((message) => !replyIds.has(message.speaker || "") || message.text.trim() || !Array.from(replyIds.values()).includes(message.id))
            .map((message) => (Array.from(replyIds.values()).includes(message.id) ? { ...message, final: true } : message)),
        );
        if (speakerErrors.length) setNotice(speakerErrors.join(" · "));
      } catch (error) {
        const ids = new Set(replyIds.values());
        if (controller.signal.aborted) {
          // The visitor cut in: keep what was said, ending on a dash.
          const cuts = new Map<string, TranscriptMessage>();
          for (const [id, held] of partial) {
            const spoken = held.text.replace(/\s+\S*$/, "").replace(/[\s,;:—–-]+$/, "");
            if (!spoken.trim()) continue;
            const openBeat = (spoken.match(/\*/g) || []).length % 2 === 1;
            cuts.set(id, { id, role: "assistant", text: `${spoken}${openBeat ? "—*" : "—"}`, final: true, speaker: held.speaker, speakerName: held.name, interrupted: true, cutBy: visitorLabel });
          }
          appended.push(...cuts.values());
          setMessages((current) =>
            current
              .map((message) => (cuts.has(message.id) ? cuts.get(message.id)! : message))
              .filter((message) => !ids.has(message.id) || message.text.trim()),
          );
        } else {
          setMessages((current) =>
            current
              .filter((message) => !ids.has(message.id) || message.text.trim())
              .map((message) => (ids.has(message.id) ? { ...message, final: true } : message)),
          );
          setNotice(error instanceof Error ? error.message : "The figure could not answer just now.");
        }
      } finally {
        setLoading(false);
        setSpeaking(false);
        if (cutInRef.current === controller) cutInRef.current = null;
      }
      return [...history, ...appended];
    },
    [selectedFigure, figures, sandbox.scenario, sandbox.playAs, sandbox.visitor, sandbox.setSceneLedger, sandbox.setInner, sandbox.noteRecalled],
  );

  // Source marks fetched later (old sessions, voice replies): stored on the
  // message so the autosave keeps them, only if the text is unchanged.
  const attachAttribution = useCallback((messageId: string, attribution: Attribution) => {
    setMessages((current) =>
      current.map((message) => (message.id === messageId && textHash(message.text) === attribution.textHash ? { ...message, attribution } : message)),
    );
  }, []);

  // Track the in-flight round so a cut-in can wait for its partial history.
  const runRound = useCallback(
    (history: TranscriptMessage[], options: { beat?: boolean } = {}) => {
      const promise = requestTextReply(history, options);
      roundRef.current = promise;
      return promise;
    },
    [requestTextReply],
  );

  // Cut in: stop whoever is speaking mid-sentence. Returns the history with
  // the cut line in it, so the visitor's next line lands as an interruption.
  const cutIn = useCallback(async (): Promise<TranscriptMessage[] | null> => {
    if (!cutInRef.current) return null;
    cutInRef.current.abort();
    try {
      return (await roundRef.current) || null;
    } catch {
      return null;
    }
  }, []);

  // A silent beat: the characters may act on what they want without you.
  // "Let them talk" runs a few in a row, stopping when nobody moves.
  const passBeat = async (count = 1) => {
    if (!selectedFigure || loading || sandbox.encounterMode !== "scene" || mode !== "text") return;
    let history = messages;
    for (let i = 0; i < count; i++) {
      const before = history.length;
      history = await runRound(history, { beat: true });
      const spoke = history.slice(before).some((message) => message.role === "assistant");
      if (!spoke) break;
    }
  };

  // Open a scene according to the brief: a character speaks first, the scene
  // opens on a stage note, or the visitor speaks first.
  const openScene = async () => {
    const brief = sandbox.brief;
    if (sandbox.encounterMode === "scene" && brief && !briefIsEmpty(brief)) {
      if (brief.opening.kind === "stage" && brief.opening.text.trim()) {
        const stage: TranscriptMessage = { id: crypto.randomUUID(), role: "system", text: brief.opening.text.trim(), final: true };
        setMessages([stage]);
        await requestTextReply([stage]);
        return;
      }
      if (brief.opening.kind === "visitor") {
        setNotice(`The scene is set${brief.moment ? ` — ${brief.moment}` : ""}. You speak or act first.`);
        return;
      }
    }
    await requestTextReply([]);
  };

  const chooseFigure = (figure: FigureManifest) => {
    if (figure.availability !== "available") return;
    setSelectedId(figure.id);
    setSessionStarted(false);
    setMode(null);
    setMessages([]);
    setNotice(null);
    setSandboxOpen(false);
  };

  const demoMode = import.meta.env.VITE_DEMO === "1";
  const voiceAvailable = !demoMode && (providerStatus?.cloud?.available ?? true);

  const contextWarning =
    selectedFigure?.minContextTokens &&
    providerStatus?.active &&
    providerStatus.active.kind !== "openai" &&
    providerStatus.active.kind !== "anthropic" &&
    providerStatus.active.contextTokens < selectedFigure.minContextTokens
      ? `${selectedFigure.shortName} performs best with a context window of at least ${selectedFigure.minContextTokens.toLocaleString()} tokens; the current model is set to ${providerStatus.active.contextTokens.toLocaleString()}. Parts of the character's memory may be omitted.`
      : null;

  const startConversation = async (nextMode: ConversationMode) => {
    if (!selectedFigure) return;
    if (nextMode === "voice" && !voiceAvailable) {
      setNotice("Voice needs an OpenAI API key. Starting in text instead.");
      nextMode = "text";
    } else {
      setNotice(null);
    }
    setSessionStarted(true);
    setMode(nextMode);
    setSessionId(crypto.randomUUID());
    if (nextMode === "voice") {
      await realtime.connect(selectedFigure.id, selectedFigure.shortName, messages, sandbox.scenario).catch(() => undefined);
    } else if (!messages.length) {
      await openScene();
    }
  };

  // Autosave the session to disk shortly after each completed exchange.
  useEffect(() => {
    if (!sessionStarted || !sessionId || !selectedFigure) return;
    const finalMessages = messages.filter((message) => message.final);
    if (!finalMessages.length) return;
    const timer = window.setTimeout(() => {
      fetch(`/api/sessions/${sessionId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: selectedFigure.id,
          messages: finalMessages.map(({ role, text, speaker, speakerName, kind, interrupted, cutBy, attribution }) => ({ role, text, speaker, speakerName, kind, interrupted, cutBy, ...(role === "assistant" && attribution ? { attribution } : {}) })),
          scenarioSnapshot: sandbox.scenario,
          provider: providerStatus?.active || null,
        }),
      }).catch(() => undefined);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [messages, sessionStarted, sessionId, selectedFigure, sandbox.scenario, providerStatus]);

  const resumeSession = async (summary: SessionSummary) => {
    try {
      const response = await fetch(`/api/sessions/${summary.id}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load the session");
      const session = data.session;
      pendingResumeRef.current = { characterId: session.characterId, scenarioSnapshot: session.scenarioSnapshot };
      setSelectedId(session.characterId);
      setSessionStarted(true);
      setMode("text");
      setMessages(
        (session.messages || []).map((message: { role: TranscriptMessage["role"]; text: string; speaker?: string; speakerName?: string; kind?: "director"; attribution?: Attribution }) => ({
          id: crypto.randomUUID(),
          role: message.role,
          text: message.text,
          final: true,
          speaker: message.speaker,
          speakerName: message.speakerName,
          kind: message.kind,
          ...(message.role === "assistant" && message.attribution ? { attribution: message.attribution } : {}),
        })),
      );
      setSessionId(session.id);
      setNotice(null);
      setSandboxOpen(false);
    } catch (resumeError) {
      setNotice(resumeError instanceof Error ? resumeError.message : "Unable to load the session");
    }
  };

  const deleteFigure = async (figure: FigureManifest) => {
    const ok = window.confirm(
      `Delete ${figure.displayName}?

The character's folder is moved to data/trash (not erased), so it can be restored by hand. Saved sessions stay but will no longer open.`,
    );
    if (!ok) return;
    try {
      const response = await fetch(`/api/characters/${figure.id}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to delete");
      setNotice(`${figure.displayName} moved to ${data.trashedTo}.`);
      reloadFigures();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Unable to delete the character.");
    }
  };

  const deleteSession = async (id: string) => {
    if (!window.confirm("Delete this saved session? This removes its file from data/sessions and cannot be undone.")) return;
    await fetch(`/api/sessions/${id}`, { method: "DELETE" }).catch(() => undefined);
    reloadSessions();
  };

  const deleteAllSessions = async () => {
    if (!sessions.length) return;
    if (!window.confirm(`Delete all ${sessions.length} saved sessions? This removes their files from data/sessions and cannot be undone.`)) return;
    await Promise.all(sessions.map((session) => fetch(`/api/sessions/${session.id}`, { method: "DELETE" }).catch(() => undefined)));
    reloadSessions();
  };

  const handleVariableChange = (id: string, value: unknown) => {
    const variable = sandbox.variables.find((entry) => entry.id === id);
    sandbox.setValue(id, value);
    // A live change mid-conversation becomes a diegetic stage note: visible in
    // the transcript and an explicit in-fiction hook for the next reply.
    if (variable && variable.mutability === "live" && sessionStarted && messages.length) {
      setMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), role: "system", text: stageNoteFor(variable, value), final: true },
      ]);
    }
  };

  const restartWithReality = async () => {
    realtime.disconnect();
    setMessages([]);
    setNotice(null);
    setSandboxOpen(false);
    setSessionId(crypto.randomUUID());
    if (mode === "voice") {
      await realtime.connect(selectedFigure!.id, selectedFigure!.shortName, [], sandbox.scenario).catch(() => undefined);
    } else {
      await openScene();
    }
  };

  const switchMode = async (nextMode: ConversationMode) => {
    if (!selectedFigure || nextMode === mode) return;
    if (nextMode === "voice" && !voiceAvailable) {
      setNotice("Voice needs an OpenAI API key.");
      return;
    }
    setNotice(null);
    if (nextMode === "text") {
      realtime.disconnect();
      setMode("text");
      return;
    }
    setMode("voice");
    await realtime.connect(selectedFigure.id, selectedFigure.shortName, messages, sandbox.scenario).catch(() => undefined);
  };

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !mode) return;
    if ((loading || speaking) && !(speaking && mode === "text" && sandbox.encounterMode === "scene")) return;

    if (mode === "voice") {
      if (realtime.sendText(text)) setDraft("");
      return;
    }

    setDraft("");
    // Typing over a character who is still speaking cuts them off.
    let base = messages;
    if (speaking) {
      const cut = await cutIn();
      if (cut) base = cut;
    }
    const playedName = sandbox.playAs
      ? figures.find((figure) => figure.id === sandbox.playAs)?.shortName
      : sandbox.visitor.name.trim() || undefined;
    const userMessage: TranscriptMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text,
      final: true,
      speaker: sandbox.playAs || undefined,
      speakerName: playedName,
    };
    const history = [...base, userMessage];
    setMessages(history);
    await runRound(history);
  };

  const leaveConversation = () => {
    realtime.disconnect();
    // Let the characters form memories of this visit (best-effort, fire and
    // forget). The server no-ops for any character whose memory is off.
    if (messages.some((message) => message.role === "user")) {
      const transcript = messages
        .filter((message) => message.final && message.kind !== "director")
        .map(({ role, text, speakerName }) => ({ role, text, speakerName }));
      void sandbox.rememberSession(sessionId, transcript);
      for (const castId of sandbox.cast) {
        if (castId === sandbox.playAs) continue;
        void fetch(`/api/characters/${castId}/memories/distill`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, messages: transcript, ledger: sandbox.sceneLedger, inner: sandbox.inner }),
        }).catch(() => undefined);
      }
    }
    setSelectedId(null);
    setSessionStarted(false);
    setMode(null);
    setMessages([]);
    setNotice(null);
    setSessionId(null);
    reloadSessions();
  };

  const handleEncounterModeChange = (nextMode: "testimony" | "scene") => {
    if (nextMode === sandbox.encounterMode) return;
    sandbox.setEncounterMode(nextMode);
    if (sessionStarted && messages.length) {
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "system",
          text: nextMode === "scene"
            ? "(The scene opens: you are here, in the room, and what you do is real.)"
            : "(The scene closes to testimony: the account resumes.)",
          final: true,
        },
      ]);
    }
  };

  const exportTranscript = () => {
    if (!selectedFigure || !messages.length) return;
    const lines = [
      `THE SHIPS OF THESPIS — ${selectedFigure.displayName}`,
      selectedFigure.source,
      new Date().toLocaleString(),
      "",
      ...messages.filter((message) => message.final).flatMap((message) => [
        message.role === "system"
          ? "— Stage note —"
          : message.role === "assistant"
            ? message.speakerName || selectedFigure.shortName
            : message.speakerName || "Visitor",
        message.text,
        "",
      ]),
      "This transcript was generated during an AI literary performance.",
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `thespis-${selectedFigure.id}-${new Date().toISOString().slice(0, 10)}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (selectedFigure && evalOpen) {
    return <Evaluate figure={selectedFigure} values={sandbox.values} onClose={() => setEvalOpen(false)} />;
  }

  if (selectedFigure && workshopOpen) {
    return <Workshop figure={selectedFigure} onClose={() => setWorkshopOpen(false)} />;
  }

  if (selectedFigure && scanOpen) {
    return (
      <SourceScan
        figure={selectedFigure}
        onClose={() => setScanOpen(false)}
        onSaved={() => {
          setScanOpen(false);
          setNotice(`${selectedFigure.shortName}'s psyche now comes from the text.`);
        }}
      />
    );
  }

  if (selectedFigure) {
    const encounterProps = {
      figure: selectedFigure,
      figureNumber: String(figures.findIndex((figure) => figure.id === selectedFigure.id) + 1).padStart(2, "0"),
      sessionStarted,
      mode,
      messages,
      draft,
      loading,
      notice,
      voiceAvailable,
      realtimeStatus: realtime.status,
      inputMode: realtime.inputMode,
      inputModeReady: realtime.inputModeReady,
      voicePresentationActive: realtime.voicePresentationActive,
      voicePresentationMessageId: realtime.voicePresentationMessageId,
      revealedVoiceMessageId: realtime.revealedVoiceMessageId,
      transcriptEndRef,
      onDraftChange: setDraft,
      onStart: startConversation,
      onSwitchMode: switchMode,
      onSubmit: sendMessage,
      onLeave: leaveConversation,
      onExport: exportTranscript,
      onInputModeChange: realtime.setInputMode,
      onHoldStart: realtime.beginHold,
      onHoldEnd: realtime.endHold,
      sandboxAvailable: true,
      divergenceCount: sandbox.divergenceCount + (sandbox.encounterMode === "scene" ? 1 : 0),
      onToggleSandbox: () => setSandboxOpen((current) => !current),
      contextWarning,
      encounterMode: sandbox.encounterMode,
      onScanSources: () => setScanOpen(true),
      onEvaluate: () => setEvalOpen(true),
      onWorkshop: () => setWorkshopOpen(true),
      demoMode,
      onBeat: () => void passBeat(1),
      onLetThemTalk: () => void passBeat(3),
      speaking,
      onCutIn: () => void cutIn(),
      notesHidden,
      onToggleNotes: toggleNotes,
    };

    const shell = selectedFigure.experienceType === "narrative"
      ? <CassExperience {...encounterProps} />
      : <AttributionProvider><Encounter {...encounterProps} onAttribution={attachAttribution} /></AttributionProvider>;

    return (
      <>
        {shell}
        {sandboxOpen && (
          <SandboxPanel
            figureName={selectedFigure.shortName}
            variables={sandbox.variables}
            values={sandbox.values}
            sceneNote={sandbox.sceneNote}
            divergenceCount={sandbox.divergenceCount}
            sessionStarted={sessionStarted}
            scenarios={sandbox.scenarios}
            activeScenarioId={sandbox.activeScenarioId}
            onChange={handleVariableChange}
            onSceneNoteChange={sandbox.setSceneNote}
            onReset={sandbox.resetToCanon}
            onLoadScenario={sandbox.loadScenario}
            onSaveScenario={async (name) => {
              await sandbox.saveScenario(name);
            }}
            onDeleteScenario={(id) => void sandbox.deleteScenario(id)}
            onRestart={() => void restartWithReality()}
            onClose={() => setSandboxOpen(false)}
            encounterMode={sandbox.encounterMode}
            onEncounterModeChange={handleEncounterModeChange}
            sceneLedger={sandbox.sceneLedger}
            memoriesEnabled={sandbox.memoriesEnabled}
            onMemoriesEnabledChange={(enabled) => void sandbox.setMemoriesEnabled(enabled)}
            memories={sandbox.memories}
            onForgetMemory={(id) => void sandbox.forgetMemory(id)}
            figureId={selectedFigure.id}
            allFigures={figures}
            cast={sandbox.cast}
            onToggleCastMember={sandbox.toggleCastMember}
            playAs={sandbox.playAs}
            onPlayAsChange={sandbox.setPlayAs}
            director={sandbox.director}
            onDirectorChange={sandbox.setDirector}
            visitor={sandbox.visitor}
            onVisitorChange={sandbox.setVisitor}
            inner={sandbox.inner}
            innerEnabled={sandbox.innerEnabled}
            onInnerEnabledChange={sandbox.setInnerEnabled}
            narrator={sandbox.narrator}
            onNarratorChange={sandbox.setNarrator}
            onInnerAxisChange={sandbox.setInnerAxis}
            onResetInner={sandbox.resetInner}
            growth={sandbox.growth}
            onGrowthEnabledChange={(enabled) => void sandbox.setGrowthEnabled(enabled)}
            onRevertGrowth={(id) => void sandbox.revertGrowth(id)}
            recalled={sandbox.recalled}
            brief={sandbox.brief}
            onBriefChange={sandbox.setBrief}
            onDraftBrief={async (premise) => {
              try {
                await sandbox.draftBrief(premise);
              } catch (error) {
                setNotice(error instanceof Error ? error.message : "Unable to draft the scene");
              }
            }}
            briefDrafting={sandbox.briefDrafting}
          />
        )}
      </>
    );
  }

  if (worldsOpen) {
    return <Worlds providerStatus={providerStatus} onClose={() => setWorldsOpen(false)} />;
  }

  if (twinOpen) {
    return (
      <TwinStudio
        providerStatus={providerStatus}
        onClose={() => setTwinOpen(false)}
        onMinted={(id) => {
          setTwinOpen(false);
          reloadFigures();
          setSelectedId(id);
          setSessionStarted(false);
          setMode(null);
          setMessages([]);
        }}
      />
    );
  }

  if (wizardOpen) {
    return (
      <Wizard
        providerStatus={providerStatus}
        onClose={() => setWizardOpen(false)}
        onCreated={(id) => {
          setWizardOpen(false);
          reloadFigures();
          setSelectedId(id);
          setSessionStarted(false);
          setMode(null);
          setMessages([]);
        }}
      />
    );
  }

  return (
    <Library
      figures={figures}
      onChoose={chooseFigure}
      onNewCharacter={() => setWizardOpen(true)}
      onNewTwin={() => setTwinOpen(true)}
      onOpenWorlds={() => setWorldsOpen(true)}
      worldCount={worldCount}
      demoMode={demoMode}
      providerStatus={providerStatus}
      onStatusChange={setProviderStatus}
      sessions={sessions}
      onResumeSession={(summary) => void resumeSession(summary)}
      onDeleteSession={(id) => void deleteSession(id)}
      onDeleteAllSessions={() => void deleteAllSessions()}
      onDeleteFigure={(figure) => void deleteFigure(figure)}
    />
  );
}

export const APP_NAME = "The Ships of Thespis";
export const APP_BYLINE = "Literary characters rebuilt part by part.";

// The headline is a line from Shakespeare about a figure made to live. Swap
// freely: each is a one-line change here.
export const HERO_LINES = {
  wintersTale: { line: ["Be stone", "no more."], source: "The Winter's Tale · V.iii", quote: "If this be magic, let it be an art lawful as eating.", copy: "Set the scene, step in, and meet the characters who remember, feel, want and change." },
  hamlet: { line: ["In a fiction,", "in a dream of passion."], source: "Hamlet · II.ii", quote: "What's Hecuba to him, or he to Hecuba, that he should weep for her?", copy: "Set the scene, step in, and meet the characters who remember, feel, want and change." },
  midsummer: { line: ["A local habitation", "and a name."], source: "A Midsummer Night's Dream · V.i", quote: "All the story of the night told over, and all their minds transfigured so together, grows to something of great constancy.", copy: "Set the scene, step in, and meet the characters who remember, feel, want and change." },
  // Alternates for the copy line, same scene: Theseus — "The best in this kind are but shadows; and the worst are no worse, if imagination amend them."; Leontes (Winter's Tale) — "If this be magic, let it be an art lawful as eating."
} as const;
const HERO = HERO_LINES.midsummer;

// The mark: comedy and tragedy in one circle, split by a line — a few strokes,
// abstract, in the spirit of the old figure (a circle, a slash, two points).
function MaskMark({ size = 34 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="20" cy="20" r="17" />
      {/* the split */}
      <path d="M22.5 3.6 17.5 36.4" />
      {/* tragedy, left: eye and a downturned mouth */}
      <circle cx="12.6" cy="16" r="1.4" fill="currentColor" stroke="none" />
      <path d="M8.5 27c1.6-2.6 3.6-3.9 6-3.9" transform="rotate(45 11.5 25) translate(-2.4 2.8)" />
      {/* comedy, right: eye and an upturned mouth */}
      <circle cx="27.4" cy="16" r="1.4" fill="currentColor" stroke="none" />
      <path d="M25 27.6c2.4 0 4.4-1.3 6-3.9" transform="rotate(45 28 25.6) translate(3.2 2.2)" />
    </svg>
  );
}

function Brand() {
  return (
    <a className="brand" href="#top" aria-label={`${APP_NAME} home`}>
      <MaskMark />
      <span>
        <strong>THE SHIPS OF THESPIS</strong>
        <small>{APP_BYLINE}</small>
      </span>
    </a>
  );
}

// Track the pointer so the house lights and each playbill card can follow it.
function useSpotlight() {
  return (event: React.MouseEvent<HTMLElement>) => {
    const target = event.currentTarget;
    const rect = target.getBoundingClientRect();
    target.style.setProperty("--mx", `${((event.clientX - rect.left) / rect.width) * 100}%`);
    target.style.setProperty("--my", `${((event.clientY - rect.top) / rect.height) * 100}%`);
  };
}

function cardSpotlight(event: React.MouseEvent<HTMLElement>) {
  const target = event.currentTarget;
  const rect = target.getBoundingClientRect();
  target.style.setProperty("--sx", `${((event.clientX - rect.left) / rect.width) * 100}%`);
  target.style.setProperty("--sy", `${((event.clientY - rect.top) / rect.height) * 100}%`);
}

function Library({
  demoMode,
  figures,
  onChoose,
  onNewCharacter,
  onNewTwin,
  onOpenWorlds,
  worldCount,
  providerStatus,
  onStatusChange,
  sessions,
  onResumeSession,
  onDeleteSession,
  onDeleteAllSessions,
  onDeleteFigure,
}: {
  figures: FigureManifest[];
  onChoose: (figure: FigureManifest) => void;
  onNewCharacter: () => void;
  onNewTwin: () => void;
  onOpenWorlds: () => void;
  worldCount: number;
  demoMode?: boolean;
  providerStatus: ProviderStatus | null;
  onStatusChange: (status: ProviderStatus) => void;
  sessions: SessionSummary[];
  onResumeSession: (summary: SessionSummary) => void;
  onDeleteSession: (id: string) => void;
  onDeleteAllSessions: () => void;
  onDeleteFigure: (figure: FigureManifest) => void;
}) {
  const figureName = (id: string) => figures.find((figure) => figure.id === id)?.shortName || id;
  const spotlight = useSpotlight();
  // Library filter: the three families plus the creation tools.
  const [filter, setFilter] = useState<"all" | "characters" | "twins" | "tools">("all");
  const company = figures
    .map((figure, index) => ({ figure, index }))
    .filter(({ figure }) =>
      filter === "all" ? true : filter === "characters" ? figure.kind !== "twin" : filter === "twins" ? figure.kind === "twin" : false,
    );
  const showTools = !demoMode && (filter === "all" || filter === "tools");
  return (
    <main className="library" id="top" onMouseMove={spotlight}>
      <header className="site-header">
        <Brand />
        <div className="header-meta">
          <ThemeToggle variant="inline" />
          <StatusBadge status={providerStatus} onStatusChange={onStatusChange} />
          <span className="edition">The company · {figures.filter((f) => f.availability === "available").length} players</span>
        </div>
      </header>

      {demoMode && <DemoBar />}
      <section className="hero">
        <span className="hero-beam" aria-hidden="true" />
        <p className="eyebrow"><span>{APP_NAME}</span> · {HERO.source}</p>
        <h1>{HERO.line[0]}<br /><em>{HERO.line[1]}</em></h1>
        <p className="hero-copy">
          <em className="hero-quote">{HERO.quote}</em>
          <span className="hero-tag">{HERO.copy}</span>
        </p>
        <div className="hero-rule">
          <span>Tonight's company</span>
          <span aria-hidden="true">↓</span>
        </div>
      </section>

      <div className="library-filter" role="radiogroup" aria-label="Filter the company">
        <button className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>All</button>
        <button className={filter === "characters" ? "active" : ""} onClick={() => setFilter("characters")}>Characters</button>
        <button className={`filter-twins${filter === "twins" ? " active" : ""}`} onClick={() => setFilter("twins")}>Twins</button>
        {!demoMode && <button className={`filter-tools${filter === "tools" ? " active" : ""}`} onClick={() => setFilter("tools")}>Tools</button>}
      </div>

      <section className="figure-grid" aria-label="The company">
        {company.map(({ figure, index }) => (
          <div key={figure.id} className="figure-card-wrap">
          <button
            className={`figure-card accent-${figure.accent} ${figure.availability}${figure.kind === "twin" ? (figure.twin?.relation === "historical" ? " twin-historical-card" : " twin-living-card") : ""}`}
            disabled={figure.availability !== "available"}
            onClick={() => onChoose(figure)}
            onMouseMove={cardSpotlight}
          >
            <span className="card-index">Nº {String(index + 1).padStart(2, "0")}</span>
            <span className="card-status">
              {figure.availability === "available" ? "Take the stage" : "In rehearsal"}
            </span>
            <span className="card-spacer" />
            <span className={`card-kind${figure.kind === "twin" ? (figure.twin?.relation === "historical" ? " kind-twin-historical" : " kind-twin-living") : ""}`}>
              {figure.kind === "twin"
                ? `${figure.twin?.relation === "historical" ? "historical twin" : "virtual twin"} · ${figure.id}${figure.twin?.specVersion ? ` · ${figure.twin.specVersion}` : ""}`
                : `${figure.kind} figure`}
            </span>
            <strong>{figure.displayName}</strong>
            <span className="card-source">{figure.source} · {figure.sourceYear}</span>
            <span className="card-description">{figure.description}</span>
            <span className="card-footer">
              <span>{figure.duration}</span>
              <span className="card-arrow" aria-hidden="true">↗</span>
            </span>
          </button>
          <button
            className="figure-delete"
            aria-label={`Delete ${figure.displayName}`}
            title={`Delete ${figure.displayName}`}
            onClick={(event) => {
              event.stopPropagation();
              onDeleteFigure(figure);
            }}
          >×</button>
          </div>
        ))}
        {showTools && (
        <button className="figure-card new-character-card" onClick={onNewCharacter} onMouseMove={cardSpotlight}>
          <span className="card-index">+</span>
          <span className="card-status">Cast a new player</span>
          <span className="card-spacer" />
          <span className="card-kind">from any book</span>
          <strong>New character</strong>
          <span className="card-description">
            Name a book and a character — or hand over the text itself — and the company drafts their psyche, world, memory, and reality variables for you to review.
          </span>
          <span className="card-footer">
            <span>AI-assisted</span>
            <span className="card-arrow" aria-hidden="true">↗</span>
          </span>
        </button>
        )}
        {showTools && (
        <button className="figure-card new-character-card twin-new-card" onClick={onNewTwin} onMouseMove={cardSpotlight}>
          <span className="card-index">⧉</span>
          <span className="card-status">Capture a real person</span>
          <span className="card-spacer" />
          <span className="card-kind">from a life</span>
          <strong>Virtual twin</strong>
          <span className="card-description">
            A guided life-story journal and mannerism interview, kept on this machine, minted into a character that sounds like you — and can be tested against your own answers.
          </span>
          <span className="card-footer">
            <span>Local only</span>
            <span className="card-arrow" aria-hidden="true">↗</span>
          </span>
        </button>
        )}
      </section>

      {!demoMode && (
      <section className="worlds-strip" aria-label="Worlds">
        <div>
          <h2>Worlds</h2>
          <p>Places characters can be born into — built from a novel, a stack of pulp stories, a Wikipedia article, or your own synopsis. Mint original natives of them from “Cast a new player → A native of a world”.</p>
        </div>
        <button className="worlds-button" onClick={onOpenWorlds}>{worldCount ? `${worldCount} world${worldCount === 1 ? "" : "s"} · open` : "Build a world"} ↗</button>
      </section>
      )}

      {sessions.length > 0 && (
        <section className="session-strip" aria-label="Recent sessions">
          <div className="session-strip-head">
            <h2>Return to a scene</h2>
            <button className="sandbox-mini-button" onClick={onDeleteAllSessions}>Clear all sessions</button>
          </div>
          {sessions.slice(0, 8).map((session) => (
            <div key={session.id} className="session-row">
              <button className="session-resume" onClick={() => onResumeSession(session)}>
                <strong>{figureName(session.characterId)}</strong>
                <span className="session-title">“{session.title}”</span>
                <span className="session-meta">
                  {session.messageCount} exchanges
                  {session.divergences > 0 ? ` · ${session.divergences} divergence${session.divergences === 1 ? "" : "s"}` : ""}
                  {" · "}
                  {new Date(session.updatedAt).toLocaleDateString()}
                </span>
              </button>
              <button
                className="session-delete"
                onClick={() => onDeleteSession(session.id)}
                aria-label={`Delete session with ${figureName(session.characterId)}`}
                title="Delete this session"
              >Delete</button>
            </div>
          ))}
        </section>
      )}

      <footer className="library-footer">
        <p>Each encounter is generated live from a constrained literary score.</p>
        <p>AI voices are synthetic. Transcripts remain in your browser unless you export them.</p>
      </footer>
    </main>
  );
}

interface EncounterProps {
  figure: FigureManifest;
  figureNumber: string;
  sessionStarted: boolean;
  mode: ConversationMode | null;
  messages: TranscriptMessage[];
  draft: string;
  loading: boolean;
  notice: string | null;
  voiceAvailable: boolean;
  realtimeStatus: RealtimeStatus;
  inputMode: "natural" | "hold";
  inputModeReady: boolean;
  voicePresentationActive: boolean;
  voicePresentationMessageId: string | null;
  revealedVoiceMessageId: string | null;
  transcriptEndRef: React.RefObject<HTMLDivElement | null>;
  onDraftChange: (value: string) => void;
  onStart: (mode: ConversationMode) => void;
  onSwitchMode: (mode: ConversationMode) => void;
  onSubmit: (event: FormEvent) => void;
  onLeave: () => void;
  onExport: () => void;
  onInputModeChange: (mode: "natural" | "hold") => void;
  onHoldStart: () => void;
  onHoldEnd: () => void;
  sandboxAvailable: boolean;
  divergenceCount: number;
  onToggleSandbox: () => void;
  contextWarning: string | null;
  encounterMode: "testimony" | "scene";
  onScanSources: () => void;
  onEvaluate: () => void;
  onWorkshop: () => void;
  onBeat: () => void;
  onLetThemTalk: () => void;
  /** A character is mid-line right now; the visitor may cut in. */
  speaking: boolean;
  onCutIn: () => void;
  demoMode?: boolean;
  notesHidden: boolean;
  onToggleNotes: () => void;
  /** Source marks fetched for a reply after the fact. */
  onAttribution?: (messageId: string, attribution: Attribution) => void;
}

function Encounter(props: EncounterProps) {
  const {
    figure,
    figureNumber,
    sessionStarted,
    mode,
    messages,
    draft,
    loading,
    notice,
    voiceAvailable,
    realtimeStatus,
    inputMode,
    inputModeReady,
    voicePresentationActive,
    voicePresentationMessageId,
    revealedVoiceMessageId,
    transcriptEndRef,
    onDraftChange,
    onStart,
    onSwitchMode,
    onSubmit,
    onLeave,
    onExport,
    onInputModeChange,
    onHoldStart,
    onHoldEnd,
    sandboxAvailable,
    divergenceCount,
    onToggleSandbox,
    contextWarning,
    encounterMode,
    onScanSources,
    onEvaluate,
    onWorkshop,
    onBeat,
    onLetThemTalk,
    speaking,
    onCutIn,
    demoMode,
    notesHidden,
    onToggleNotes,
    onAttribution,
  } = props;

  return (
    <main className="encounter-shell">
      <SpeechAutoplay figureId={figure.id} messages={messages} mode={mode} />
      <header className="encounter-header">
        <Brand />
        <div className="header-actions">
          <ThemeToggle variant="inline" />
          {sessionStarted && (
            <button className={`text-button notes-toggle ${notesHidden ? "off" : ""}`} onClick={onToggleNotes} title="Show or hide the director's notes in the transcript">
              {notesHidden ? "Notes hidden" : "Notes shown"}
            </button>
          )}
          {sandboxAvailable && (
            <button className={`text-button reality-button ${divergenceCount > 0 ? "diverged" : ""}`} onClick={onToggleSandbox}>
              Reality{divergenceCount > 0 ? ` · ${divergenceCount}` : ""}
            </button>
          )}
          {sessionStarted && (
            <button className="text-button" onClick={onExport} disabled={!messages.length}>Export transcript</button>
          )}
          <button className="close-button" onClick={onLeave} aria-label="Leave encounter">×</button>
        </div>
      </header>

      <aside className={`figure-panel accent-${figure.accent}${figure.kind === "twin" ? (figure.twin?.relation === "historical" ? " twin-historical-card" : " twin-living-card") : ""}`}>
        <div className="panel-number">{figureNumber}</div>
        <div className="figure-sigil" aria-hidden="true">
          <span>{figure.symbol || figure.displayName.charAt(0)}</span>
          <i />
        </div>
        <p className={`panel-kind${figure.kind === "twin" ? (figure.twin?.relation === "historical" ? " kind-twin-historical" : " kind-twin-living") : ""}`}>
          {figure.kind === "twin"
            ? `${figure.twin?.relation === "historical" ? "historical twin" : "virtual twin"}${figure.twin?.specVersion ? ` · spec ${figure.twin.specVersion}` : ""}`
            : `${figure.kind} figure`}
        </p>
        <h1>{figure.displayName}</h1>
        <p className="panel-source">{figure.source}<br />{figure.sourceYear}</p>
        <div className="panel-context">
          <span>Your role</span>
          <p>{figure.interactionRole}</p>
          <span>Setting</span>
          <p>{figure.setting}</p>
        </div>
        <blockquote>“{figure.invitation}”</blockquote>
        <p className="ai-disclosure">This is an AI-generated literary performance.{voiceAvailable ? " The voice is synthetic." : ""}</p>
      </aside>

      <section className="conversation-panel">
        {!sessionStarted ? (
          <Prelude
            figure={figure}
            onStart={onStart}
            voiceAvailable={voiceAvailable}
            sandboxAvailable={sandboxAvailable}
            divergenceCount={divergenceCount}
            onToggleSandbox={onToggleSandbox}
            contextWarning={contextWarning}
            onScanSources={onScanSources}
            onEvaluate={onEvaluate}
            onWorkshop={onWorkshop}
            demoMode={demoMode}
          />
        ) : (
          <>
            {/* The mode bar only earns its space when there is a mode to switch to. */}
            {voiceAvailable && (
              <div className="conversation-toolbar">
                <div className="mode-switch" aria-label="Conversation mode">
                  <button className={mode === "voice" ? "active" : ""} onClick={() => onSwitchMode("voice")}>Speak</button>
                  <button className={mode === "text" ? "active" : ""} onClick={() => onSwitchMode("text")}>Write</button>
                </div>
                <div className={`live-status status-${realtimeStatus}`}>
                  <span /> {mode === "voice" ? statusCopy(realtimeStatus, figure.shortName) : loading ? `${figure.shortName} is considering…` : "Written dialogue"}
                </div>
              </div>
            )}

            <div className={`transcript ${notesHidden ? "notes-hidden" : ""}`} aria-live="polite" aria-label="Conversation transcript">
              {!messages.length && realtimeStatus === "connecting" && (
                <div className="opening-wait">
                  <span className="voice-ripple" />
                  <p>The encounter is opening.</p>
                </div>
              )}
              {messages.map((message) => {
                if (message.role === "system") {
                  if (message.kind === "director") {
                    return (
                      <p key={message.id} className="director-note" role="note">
                        <span>Director → {message.speakerName || "cast"}:</span> {message.text}
                      </p>
                    );
                  }
                  return (
                    <p key={message.id} className={`stage-note${message.kind === "stage" ? " narrator" : ""}`} role="note">{message.text}</p>
                  );
                }
                const isHiddenVoiceResponse =
                  mode === "voice" &&
                  voicePresentationActive &&
                  message.role === "assistant" &&
                  message.id === voicePresentationMessageId;
                if (isHiddenVoiceResponse) return null;

                const revealClass =
                  mode === "voice" && message.id === revealedVoiceMessageId
                    ? "voice-response-reveal"
                    : "";
                return (
                  <article key={message.id} className={`message ${message.role} ${revealClass} ${message.speaker && message.speaker !== figure.id ? "other-speaker" : ""}`}>
                    <header>
                      {message.role === "assistant"
                        ? message.speakerName || figure.shortName
                        : message.speakerName
                          ? `You, as ${message.speakerName}`
                          : "You"}
                    </header>
                    {message.role === "assistant" ? (
                      <AttributedReply
                        characterId={message.speaker || figure.id}
                        messageId={message.id}
                        text={message.text}
                        final={message.final}
                        attribution={message.attribution}
                        onAttribution={onAttribution}
                      />
                    ) : (
                      <p>{renderWithActions(message.text)}<span className={!message.final ? "stream-caret" : ""} /></p>
                    )}
                    {message.role === "assistant" && (
                      <SpeakButton characterId={message.speaker || figure.id} messageId={message.id} text={message.text} final={message.final} />
                    )}
                    {figure.kind === "twin" && message.role === "assistant" && message.final && (
                      <span className="twin-feedback">
                        <TwinFeedbackButton figureId={figure.id} quote={message.text} verdict="veryme" />
                        <TwinFeedbackButton figureId={figure.id} quote={message.text} verdict="notme" />
                      </span>
                    )}
                  </article>
                );
              })}
              {mode === "voice" && voicePresentationActive && (
                <article className="message assistant voice-performing" role="status">
                  <header>{figure.shortName}</header>
                  <div className="voice-performing-body">
                    <span className="voice-spinner" aria-hidden="true" />
                    <span>Speaking…</span>
                  </div>
                </article>
              )}
              {loading && (
                <article className="message assistant thinking">
                  <header>{figure.shortName}</header>
                  <p><i /><i /><i /></p>
                </article>
              )}
              <div ref={transcriptEndRef} />
            </div>

            <div className="composer-wrap">
              {notice && <div className="notice" role="alert">{notice}</div>}
              {mode === "voice" && (
                <VoiceControls
                  status={realtimeStatus}
                  inputMode={inputMode}
                  inputModeReady={inputModeReady}
                  onModeChange={onInputModeChange}
                  onHoldStart={onHoldStart}
                  onHoldEnd={onHoldEnd}
                />
              )}
              <form className="composer" onSubmit={onSubmit}>
                <textarea
                  value={draft}
                  onChange={(event) => onDraftChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  rows={1}
                  maxLength={4000}
                  placeholder={
                    mode === "voice"
                      ? "Or type into the conversation…"
                      : encounterMode === "scene"
                        ? `Speak to ${figure.shortName} — or *do something*…`
                        : `Ask ${figure.shortName}…`
                  }
                  aria-label="Your message"
                />
                <button
                  type="submit"
                  disabled={
                    !draft.trim() ||
                    ((loading || speaking) && !(speaking && mode === "text" && encounterMode === "scene")) ||
                    (mode === "voice" && realtimeStatus !== "listening")
                  }
                  aria-label={speaking ? "Cut in with this line" : "Send message"}
                  title={speaking && encounterMode === "scene" ? "Cut them off with this line" : undefined}
                >↑</button>
              </form>
              <p className="composer-note">
                Enter to send · Shift + Enter for a new line{encounterMode === "scene" ? " · *asterisks* for actions" : ""}
                {sessionStarted && (
                  <>
                    {" · "}
                    <button type="button" className="notes-inline" onClick={onToggleNotes} title="Show or hide the director's notes in the transcript">
                      {notesHidden ? "show director notes" : "hide director notes"}
                    </button>
                    <SourcesToggle characterId={figure.id} />
                    <SpeakRepliesToggle figureId={figure.id} messages={messages} />
                  </>
                )}
                {encounterMode === "scene" && mode === "text" && (
                  <span className="beat-buttons">
                    <button type="button" disabled={loading || speaking || !messages.length} onClick={onBeat} title="Say nothing; let the characters act on what they want, or not">A beat passes</button>
                    <button type="button" disabled={loading || speaking || !messages.length} onClick={onLetThemTalk} title="Stay silent for a few beats and let them talk among themselves">Let them talk</button>
                    {speaking && (
                      <button type="button" className="cut-in" onClick={onCutIn} title="Stop them mid-sentence; what you type next lands over them">Cut in</button>
                    )}
                  </span>
                )}
              </p>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

function Prelude({
  demoMode,
  figure,
  onStart,
  voiceAvailable,
  sandboxAvailable,
  divergenceCount,
  onToggleSandbox,
  contextWarning,
  onScanSources,
  onEvaluate,
  onWorkshop,
}: {
  figure: FigureManifest;
  onStart: (mode: ConversationMode) => void;
  voiceAvailable: boolean;
  sandboxAvailable: boolean;
  divergenceCount: number;
  onToggleSandbox: () => void;
  contextWarning: string | null;
  onScanSources: () => void;
  onEvaluate: () => void;
  onWorkshop: () => void;
  demoMode?: boolean;
}) {
  return (
    <div className="prelude">
      <p className="eyebrow">Places, please</p>
      <h2>The house is dark.<br />The stage is <em>yours.</em></h2>
      <p className="prelude-copy">
        {figure.description} There is no winning path and no script. Listen, press, act — set the scene first if you like — and the story that follows belongs to you and {figure.shortName} together.
      </p>
      <div className="prelude-details">
        <div><span>01</span><p>{figure.shortName} speaks first.</p></div>
        <div><span>02</span><p>You may interrupt, press, sympathize, or remain silent.</p></div>
        <div><span>03</span><p>Later disclosures must be earned.</p></div>
      </div>
      <div className="start-options">
        {voiceAvailable && (
          <button className="primary-start" onClick={() => onStart("voice")}>
            <span className="start-icon">◉</span>
            <span><strong>Begin with voice</strong><small>Natural speech and interruption</small></span>
            <b>↗</b>
          </button>
        )}
        <button className={voiceAvailable ? "secondary-start" : "primary-start"} onClick={() => onStart("text")}>
          <span className="start-icon">Aa</span>
          <span><strong>Begin with text</strong><small>Type and read at your own pace</small></span>
          <b>↗</b>
        </button>
      </div>
      {sandboxAvailable && (
        <button className="prelude-reality" onClick={onToggleSandbox}>
          {divergenceCount === 0
            ? "Enter as written — or adjust the reality first"
            : `Reality adjusted · ${divergenceCount} divergence${divergenceCount === 1 ? "" : "s"} — review`}
        </button>
      )}
      {contextWarning && <p className="context-warning">{contextWarning}</p>}
      {!demoMode && (
        <>
          <button className="prelude-scan" onClick={onScanSources}>
            Ground {figure.shortName} in the text — scan a book for evidence
          </button>
          <button className="prelude-scan" onClick={onEvaluate}>
            Evaluate {figure.shortName} — run the probes and score them
          </button>
          {figure.kind === "twin" && (
            <button className="prelude-scan" onClick={onWorkshop}>
              Workshop — bring {figure.shortName} a story and have it set down
            </button>
          )}
        </>
      )}
      <p className="permission-note">
        {voiceAvailable
          ? "Voice mode will ask for microphone permission. You can switch modes at any time."
          : demoMode
            ? "This is the in-browser demo — voice, memory, growth, worlds, and the wizard live in the full local app."
            : "Voice becomes available when an OpenAI API key is configured."}
      </p>
    </div>
  );
}

function VoiceControls({
  status,
  inputMode,
  inputModeReady,
  onModeChange,
  onHoldStart,
  onHoldEnd,
}: {
  status: RealtimeStatus;
  inputMode: "natural" | "hold";
  inputModeReady: boolean;
  onModeChange: (mode: "natural" | "hold") => void;
  onHoldStart: () => void;
  onHoldEnd: () => void;
}) {
  return (
    <div className="voice-controls">
      <div className="voice-mode-tabs">
        <button disabled={!inputModeReady} className={inputMode === "natural" ? "active" : ""} onClick={() => onModeChange("natural")}>Natural</button>
        <button disabled={!inputModeReady} className={inputMode === "hold" ? "active" : ""} onClick={() => onModeChange("hold")}>Hold to speak</button>
      </div>
      {inputMode === "natural" ? (
        <div className={`natural-indicator ${status}`}>
          <span className="mic-dot">●</span>
          <p>{
            !inputModeReady
              ? "Changing input mode…"
              : status === "speaking"
                ? "Listening resumes when the reply ends"
                : "Speak when you are ready"
          }</p>
          <i /><i /><i /><i /><i />
        </div>
      ) : (
        <button
          className={`hold-button ${status === "hearing" ? "holding" : ""}`}
          disabled={!inputModeReady || status === "connecting" || status === "error"}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            onHoldStart();
          }}
          onPointerUp={onHoldEnd}
          onPointerCancel={onHoldEnd}
        >
          <span>●</span> {status === "hearing" ? "Release to send" : "Hold while speaking"}
        </button>
      )}
    </div>
  );
}

export default App;


// Twin feedback: one-click verdicts on a twin's reply. "Not me" files a
// correction (behavior that must never recur); "Very much me" files a
// confirmation (behavior to preserve and imitate). Both land in the
// Corrections journal set as overriding evidence for the next spec pass.
function TwinFeedbackButton({ figureId, quote, verdict }: { figureId: string; quote: string; verdict: "notme" | "veryme" }) {
  const [state, setState] = useState<"idle" | "editing" | "saving" | "saved" | "error">("idle");
  const [note, setNote] = useState("");
  const notme = verdict === "notme";
  const save = async () => {
    setState("saving");
    try {
      const transcript = notme
        ? `The twin said: "${quote.trim().slice(0, 1500)}" — that's not me.${note.trim() ? ` What the real me would have said or done: ${note.trim()}` : ""}`
        : `The twin said: "${quote.trim().slice(0, 1500)}" — that's very much me: keep this exact behavior.${note.trim() ? ` Why it's right: ${note.trim()}` : ""}`;
      const response = await fetch(`/api/twins/${figureId}/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          promptId: notme ? "corrections.note" : "corrections.confirmed",
          question: notme ? "What did the twin say or do that wasn't you?" : "What did the twin say or do that was exactly you?",
          transcript,
          modality: "typed",
          tags: ["corrections", notme ? "not-me" : "very-much-me"],
        }),
      });
      if (!response.ok) throw new Error();
      setState("saved");
    } catch {
      setState("error");
    }
  };
  if (state === "saved") return <span className="notme-saved">{notme ? "✓ correction logged" : "✓ anchor logged"}</span>;
  if (state === "error") return <span className="notme-saved">couldn't save — is the server up?</span>;
  if (state === "editing" || state === "saving") {
    return (
      <span className="notme-edit">
        <input
          autoFocus
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") void save(); if (event.key === "Escape") setState("idle"); }}
          placeholder={notme ? "what would the real you have said? (optional)" : "what makes it right? (optional)"}
          disabled={state === "saving"}
        />
        <button className="text-button" disabled={state === "saving"} onClick={() => void save()}>{state === "saving" ? "…" : "Log it"}</button>
        <button className="text-button" disabled={state === "saving"} onClick={() => setState("idle")}>×</button>
      </span>
    );
  }
  return (
    <button
      className={`text-button notme-button ${notme ? "" : "veryme-button"}`}
      title={notme ? "File this reply as a correction — it overrides everything at the next spec pass" : "File this reply as an anchor — behavior the next spec pass preserves"}
      onClick={() => setState("editing")}
    >
      {notme ? "Not me" : "Very much me"}
    </button>
  );
}
