// The demo's chat round: the real pipeline (director → speaker → review →
// appraisal) running in the page against whichever engine the visitor chose.
// Reduced from server/routes/chat.js: no retrieval, no long-term memory, no
// growth, no ledger updates, no final cut, no character-vs-character live cuts.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { briefForAppraisal, briefSection, ledgerFromBrief, normalizeBrief } from "../../server/lib/brief.js";
import { directRound, displayName, messagesFor, othersSection, repetitionScore, reviewLine, shapeText, stripSelfLabel } from "../../server/lib/cast.js";
import { compileInstructions } from "../../server/lib/compile.js";
import { engineBoundary } from "../../server/lib/engines.js";
import { applyAppraisal, freshInnerState, innerSection, innerSummaryForAppraisal, normalizeInnerState } from "../../server/lib/inner.js";
import { chatCompletion } from "../../server/lib/providers.js";
import { estimateTokens } from "../../server/lib/tokens.js";
import { demoProvider, demoSettings } from "./engine";
import { loadFigure } from "./packages";

const MAX_CAST = 4;
const SAFETY_MARGIN_TOKENS = 500;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function validateMessages(value: any[]): any[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((message) => message?.kind !== "director")
    .map((message) => {
      const role = message?.role;
      const text = typeof message?.text === "string" ? message.text.trim() : "";
      if (!["user", "assistant", "system"].includes(role) || !text) return null;
      const speaker = typeof message?.speaker === "string" && ID_PATTERN.test(message.speaker) ? message.speaker : null;
      const out: any = { role, text, speaker };
      if (message?.interrupted === true) {
        out.interrupted = true;
        if (typeof message?.cutBy === "string" && message.cutBy.trim()) out.cutBy = message.cutBy.trim().slice(0, 60);
      }
      if (message?.kind === "stage") out.kind = "stage";
      return out;
    })
    .filter(Boolean);
}

function windowMessages(messages: any[], systemTokens: number, maxTokens: number, contextTokens: number) {
  const budget = contextTokens - maxTokens - systemTokens - SAFETY_MARGIN_TOKENS;
  const kept: any[] = [];
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const cost = estimateTokens(messages[i].content) + 4;
    if (kept.length > 0 && used + cost > budget) break;
    kept.unshift(messages[i]);
    used += cost;
  }
  return kept;
}

function eraHintFor(figure: any): string {
  const bits = [];
  if (figure.manifest?.setting) bits.push(figure.manifest.setting);
  const era = figure.sharedWorld?.bible?.era;
  if (typeof era === "string" && era.trim()) bits.push(era.trim());
  else if (figure.manifest?.sourceYear) bits.push(`the year ${figure.manifest.sourceYear}`);
  return bits.join("; ").slice(0, 400);
}

const wordCount = (text: string) => String(text || "").split(/\s+/).filter(Boolean).length;

export async function runDemoRound(body: any, emit: (payload: any) => void, signal: AbortSignal): Promise<void> {
  const figureId = typeof body.figureId === "string" ? body.figureId : "";
  const messages = validateMessages(body.messages || []);
  const scenario = body.scenario && typeof body.scenario === "object" ? body.scenario : {};

  const provider = demoProvider();
  const utility = provider;
  // WebLLM pays dearly for every token; keep decode short (shapes rule length
  // anyway) and honor the fast speaker-only pipeline when chosen.
  const webllm = provider.kind === "webllm";
  const maxTokens = webllm ? 450 : 700;
  // estimateTokens (chars/4) undercounts the real Llama tokenizer by up to a
  // quarter; budget the compile against a shrunk window so the true prompt
  // never overruns the engine's KV cache.
  const compileBudget = webllm ? Math.floor(provider.contextTokens * 0.72) : provider.contextTokens;
  const fast = webllm && demoSettings().pipeline === "fast";

  const encounterMode = scenario.encounterMode === "scene" ? "scene" : "testimony";
  let sceneLedger = scenario.sceneLedger && typeof scenario.sceneLedger === "object" ? scenario.sceneLedger : null;
  const values = scenario.values && typeof scenario.values === "object" ? scenario.values : {};
  const sceneNote = typeof scenario.sceneNote === "string" ? scenario.sceneNote : "";
  const openingBeat = typeof scenario.openingBeat === "string" ? scenario.openingBeat : "";

  const castIds = [figureId];
  if (encounterMode === "scene" && Array.isArray(scenario.cast)) {
    for (const id of scenario.cast) {
      if (typeof id === "string" && ID_PATTERN.test(id) && !castIds.includes(id) && castIds.length < MAX_CAST) castIds.push(id);
    }
  }
  const playAs = encounterMode === "scene" && typeof scenario.playAs === "string" && castIds.includes(scenario.playAs) ? scenario.playAs : null;
  const directorCfg = scenario.director && typeof scenario.director === "object" ? scenario.director : {};
  const direction = typeof directorCfg.direction === "string" ? directorCfg.direction.slice(0, 1200) : "";
  let secrets: any = directorCfg.secrets && typeof directorCfg.secrets === "object" ? directorCfg.secrets : null;
  const reviewWanted = directorCfg.review !== false;
  const narratorRaw = typeof scenario.narrator === "string" ? scenario.narrator : "";
  const narrator = encounterMode !== "scene" ? "off" : ["off", "sparse", "always"].includes(narratorRaw) ? narratorRaw : "sparse";

  const cast = castIds.map((id) => loadFigure(id));
  const byId = new Map(cast.map((figure: any) => [figure.id, figure]));
  const nameOf = (id: string) => (byId.get(id) ? displayName(byId.get(id)) : id || "Someone");
  const playedFigure = playAs ? byId.get(playAs) : null;
  const visitorIdentity =
    !playedFigure && scenario.visitor && typeof scenario.visitor === "object" && typeof scenario.visitor.name === "string" && scenario.visitor.name.trim()
      ? { name: scenario.visitor.name.trim().slice(0, 60), description: typeof scenario.visitor.description === "string" ? scenario.visitor.description.trim().slice(0, 300) : "" }
      : null;
  const visitorName = playedFigure ? displayName(playedFigure) : visitorIdentity?.name || "Visitor";
  const aiCast = cast.filter((figure: any) => figure.id !== playAs);
  if (!aiCast.length) throw new Error("At least one character must be played by the AI");
  const multi = cast.length > 1;

  const brief = encounterMode === "scene" ? normalizeBrief(scenario.brief) : null;
  if (brief) {
    const briefSecrets: Record<string, string> = {};
    for (const [id, entry] of Object.entries<any>(brief.characters)) if (entry.secret && aiCast.some((f: any) => f.id === id)) briefSecrets[id] = entry.secret;
    if (Object.keys(briefSecrets).length) {
      secrets = { ...(secrets || {}) };
      for (const [id, text] of Object.entries(briefSecrets)) secrets[id] = [secrets[id], text].filter(Boolean).join(" ");
    }
  }
  for (const figure of aiCast) {
    const boundary = figure.engine ? engineBoundary(figure.engine) : "";
    if (!boundary) continue;
    secrets = { ...(secrets || {}) };
    secrets[figure.id] = [secrets[figure.id], boundary].filter(Boolean).join(" ");
  }
  const reviewOn = reviewWanted && (Boolean(direction.trim()) || Boolean(secrets && Object.values(secrets).some((v) => typeof v === "string" && (v as string).trim())));
  const presentNamesFor = (figure: any) => [visitorName, ...cast.filter((f: any) => f.id !== figure.id && f.id !== playAs).map((f: any) => displayName(f))];
  const beat = scenario.beat === true && encounterMode === "scene" && messages.length > 0;
  const openingRound = !messages.some((message: any) => message.role === "assistant");

  const innerEnabled = !fast && scenario.innerEnabled !== false;
  const clientInner = scenario.inner && typeof scenario.inner === "object" ? scenario.inner : {};
  const dialed = (figure: any) => {
    if (figure.id !== figureId) return figure;
    const overrides: Record<string, number> = {};
    for (const [key, raw] of Object.entries(values)) {
      if (key.startsWith("trait_") && Number.isFinite(Number(raw))) overrides[key.slice(6)] = Number(raw);
    }
    if (!Object.keys(overrides).length) return figure;
    return { ...figure, psyche: { ...(figure.psyche || {}), traits: { ...(figure.psyche?.traits || {}), ...overrides } } };
  };
  const innerStates = new Map<string, any>();
  if (innerEnabled) {
    for (const raw of aiCast) {
      const figure = dialed(raw);
      innerStates.set(figure.id, clientInner[figure.id] ? normalizeInnerState(clientInner[figure.id], figure) : freshInnerState(figure));
    }
  }

  // --- Director round ---
  const innerInput = innerEnabled
    ? aiCast.map((raw: any) => {
        const figure = dialed(raw);
        return { figure, summary: innerSummaryForAppraisal(innerStates.get(raw.id), figure, presentNamesFor(raw)) };
      })
    : null;
  const allPresentNames = [...new Set(aiCast.flatMap((f: any) => presentNamesFor(f)))];
  const briefText = brief && openingRound ? briefForAppraisal(brief, cast, nameOf) : "";
  let order: string[];
  let notes: Record<string, string> = {};
  let shapes: Record<string, string> = {};
  let appraisals: Record<string, any> = {};
  let stageLine = "";
  let why = "";
  const lastMessage = messages[messages.length - 1];
  if (fast) {
    // Speaker-only: no director call, no appraisal, no review.
    order = messages.length && lastMessage.role === "assistant" && aiCast.length === 1 && !beat
      ? []
      : [aiCast.find((figure: any) => figure.id === figureId)?.id || aiCast[0].id];
    if (!messages.length && brief?.opening?.kind === "character" && brief.opening.text) {
      notes[order[0]] = `As the scene opens: ${brief.opening.text}`;
    }
  } else if (!messages.length) {
    const briefSpeaker = brief?.opening?.kind === "character" && aiCast.some((f: any) => f.id === brief.opening.speaker) ? brief.opening.speaker : null;
    order = [briefSpeaker || aiCast.find((figure: any) => figure.id === figureId)?.id || aiCast[0].id];
    if (direction.trim() || secrets || brief || innerEnabled) {
      const opening = await directRound({ provider: utility, aiCast, nameOf, recentMessages: [], visitorName, ledger: sceneLedger, direction, secrets, inner: innerInput, presentNames: allPresentNames, briefText, opening: true, narrator: narrator === "always" ? "always" : "off" });
      notes = opening.notes;
      shapes = opening.shapes || {};
      stageLine = opening.stage || "";
      appraisals = opening.inner || {};
      if (brief?.opening?.kind === "character" && brief.opening.text) {
        notes[order[0]] = [notes[order[0]], `As the scene opens: ${brief.opening.text}`].filter(Boolean).join(" ");
      }
    }
  } else if (beat) {
    const decision = await directRound({ provider: utility, aiCast, nameOf, recentMessages: messages, visitorName, ledger: sceneLedger, direction, secrets, inner: innerInput, presentNames: allPresentNames, beat: true, narrator });
    order = decision.order;
    notes = decision.notes;
    shapes = decision.shapes || {};
    stageLine = decision.stage || "";
    appraisals = decision.inner || {};
    why = decision.why || "";
  } else if (lastMessage.role === "assistant" && aiCast.length === 1) {
    order = [];
  } else {
    const decision = await directRound({ provider: utility, aiCast, nameOf, recentMessages: messages, visitorName, ledger: sceneLedger, direction, secrets, inner: innerInput, presentNames: allPresentNames, briefText, opening: openingRound && Boolean(brief), narrator });
    order = decision.order;
    notes = decision.notes;
    shapes = decision.shapes || {};
    stageLine = decision.stage || "";
    appraisals = decision.inner || {};
  }
  if (innerEnabled && (Object.keys(appraisals).length || (messages.length && !(lastMessage?.role === "assistant" && aiCast.length === 1 && !beat)))) {
    for (const figure of aiCast) {
      innerStates.set(figure.id, applyAppraisal(innerStates.get(figure.id), dialed(figure), appraisals[figure.id] || {}, presentNamesFor(figure)));
    }
  }
  if (!sceneLedger && brief && openingRound) {
    sceneLedger = ledgerFromBrief(brief, { cast: aiCast, nameOf, visitorName });
    if (sceneLedger) emit({ type: "ledger", ledger: { ...sceneLedger, multi } });
  }
  if (stageLine) emit({ type: "stage", text: stageLine });
  if (beat && !order.length) emit({ type: "silence", why });
  if (innerEnabled) emit({ type: "inner", states: Object.fromEntries([...innerStates.entries()]) });

  // --- Speakers ---
  const roundMessages: any[] = [...messages];
  if (stageLine) roundMessages.push({ role: "system", kind: "stage", text: stageLine });
  const produced: any[] = [];

  for (const [turnIndex, speakerId] of order.entries()) {
    if (signal.aborted) return;
    const figure = byId.get(speakerId);
    if (!figure) continue;
    const innerState = innerEnabled ? innerStates.get(figure.id) : null;
    const innerText = innerState ? innerSection(innerState, dialed(figure), presentNamesFor(figure)) : "";
    const briefLayer = brief ? briefSection(brief, figure, { nameOf, visitorName }) : "";
    const othersText = multi || visitorIdentity ? othersSection({ self: figure, cast, playAs, playedFigure, visitor: visitorIdentity }) : "";
    const shape = shapes[figure.id] || null;
    const shapeLine = shape ? `Shape of this reply: ${shapeText(shape)}` : "";
    const baseNote = [notes[figure.id] || "", shapeLine].filter(Boolean).join("\n\n");
    if (notes[figure.id] || shape) emit({ type: "director", speaker: figure.id, name: displayName(figure), turn: turnIndex, note: [notes[figure.id] || "", shape ? `(${shape})` : ""].filter(Boolean).join(" "), shape });

    const speak = async (directorNote: string): Promise<string | null> => {
      const { system, meta } = compileInstructions(figure, {
        values: figure.id === figureId ? values : {},
        sceneNote,
        openingBeat: figure.id === figureId ? openingBeat : "",
        recentMessages: roundMessages,
        contextTokens: compileBudget,
        maxTokens,
        encounterMode,
        sceneLedger,
        memories: [],
        othersText,
        directorNote,
        innerText,
        recalled: [],
        briefText: briefLayer,
      });
      if (meta.tokens + maxTokens + SAFETY_MARGIN_TOKENS > compileBudget) {
        emit({ type: "error", speaker: figure.id, error: webllm
          ? `${displayName(figure)} needs a larger context window than the in-browser model offers. Choose "Ollama on your machine" or "Your own key" in the demo bar to speak with this character.`
          : `${displayName(figure)} needs a larger context window than this engine is set to. Raise its context size in the demo bar.` });
        return null;
      }
      const view = roundMessages.length
        ? messagesFor({ selfId: figure.id, messages: roundMessages, nameOf, visitorName })
        : [{ role: "user", content: 'Begin the encounter now. (Speak as yourself, in the first person — never as "he" or "she".)' }];
      const chatMessages = windowMessages(view, meta.tokens, maxTokens, compileBudget);
      if (chatMessages[chatMessages.length - 1]?.role === "assistant") {
        chatMessages.push({ role: "user", content: "(Scene: a beat passes. Continue.)" });
      }
      emit({ type: "speaker_start", speaker: figure.id, name: displayName(figure), turn: turnIndex });
      let out = "";
      try {
        out = await chatCompletion({
          provider,
          system,
          messages: chatMessages,
          temperature: 0.8,
          maxTokens,
          stream: true,
          presencePenalty: 0.4,
          frequencyPenalty: 0.2,
          onDelta: (delta: string) => emit({ type: "delta", speaker: figure.id, turn: turnIndex, text: delta }),
          signal,
        });
      } catch (speakerError: any) {
        if (speakerError?.name === "AbortError") throw speakerError;
        console.error(speakerError);
        emit({ type: "error", speaker: figure.id, error: `${displayName(figure)} could not answer just now${speakerError?.message ? ` (${speakerError.message})` : ""}` });
        return null;
      }
      if (!out) {
        emit({ type: "error", speaker: figure.id, error: `${displayName(figure)} returned an empty response` });
        return null;
      }
      return multi ? stripSelfLabel(out, figure) : out;
    };

    let text = await speak(baseNote);
    if (text === null) continue;

    const ownRecent = roundMessages.filter((m: any) => m.role === "assistant" && (m.speaker || figureId) === figure.id).slice(-6).map((m: any) => m.text);
    if (repetitionScore(text, ownRecent) >= 0.3) {
      emit({ type: "speaker_retract", speaker: figure.id, name: displayName(figure), turn: turnIndex, reason: "That was nearly word for word what they said before." });
      emit({ type: "director", speaker: figure.id, name: displayName(figure), turn: turnIndex, note: "Retake — you just repeated yourself almost word for word. Drop every phrase you have already used in this scene and answer only what was just said or done to you, concretely and freshly." });
      const fresh = await speak([baseNote, "You have already said your last reply nearly word for word. Do not reuse any of its phrases or images. Respond only to the most recent thing said or done to you, concretely, and move the moment forward."].filter(Boolean).join("\n\n"));
      if (fresh !== null) text = fresh;
    }

    if (reviewOn && !fast) {
      const verdict: any = await reviewLine({ provider: utility, figure, text, secrets, direction, recentMessages: roundMessages, nameOf, visitorName, eraHint: eraHintFor(figure) });
      if (!verdict.ok) {
        const evasion = verdict.kind === "evasion";
        const correction = [
          notes[figure.id] || "",
          `Correction: ${verdict.correction || verdict.reason || "respond without that knowledge"}`,
          evasion ? `Shape of this reply: ${shapeText("line")}` : shapeLine,
        ].filter(Boolean).join("\n\n");
        emit({ type: "speaker_retract", speaker: figure.id, name: displayName(figure), turn: turnIndex, reason: verdict.reason || "The director asked for another take." });
        emit({ type: "director", speaker: figure.id, name: displayName(figure), turn: turnIndex, note: `Retake — ${verdict.reason ? `${verdict.reason} ` : ""}${verdict.correction || ""}`.trim(), kind: verdict.kind || "" });
        const second = await speak(correction);
        if (second !== null && !(evasion && wordCount(second) > wordCount(text))) text = second;
      }
    }

    emit({ type: "speaker_done", speaker: figure.id, name: displayName(figure), turn: turnIndex, text });
    const entry = { role: "assistant", text, speaker: figure.id };
    produced.push(entry);
    roundMessages.push(entry);
  }

  emit({
    type: "done",
    messages: produced.map((entry) => ({ role: "assistant", text: entry.text, speaker: entry.speaker, name: nameOf(entry.speaker) })),
    message: produced.length ? { role: "assistant", text: produced[produced.length - 1].text } : null,
    provider: { kind: provider.kind, model: provider.model },
    utility: null,
  });
}
