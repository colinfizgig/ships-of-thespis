import { attributeRound } from "../lib/attribution.js";
import { briefForAppraisal, briefSection, ledgerFromBrief, normalizeBrief } from "../lib/brief.js";
import { CUT_SENTENCES, cutLine, directRound, displayName, finalCut, findCut, lastWords, messagesFor, othersSection, repetitionScore, reviewLine, shapeText, stripSelfLabel } from "../lib/cast.js";
import { compileInstructions } from "../lib/compile.js";
import { getFigureLive } from "../lib/drift.js";
import { engineBoundary } from "../lib/engines.js";
import { apiError, noStore, sendApiError } from "../lib/http.js";
import { applyAppraisal, decayInnerState, freshInnerState, innerSection, innerSummaryForAppraisal, normalizeInnerState, readInnerFile, writeInnerFile } from "../lib/inner.js";
import { logRound, runWithTrace } from "../lib/flywheel.js";
import { randomUUID } from "node:crypto";
import { readMemoryFile, updateSceneLedger } from "../lib/memory.js";
import { embedQuery, resolveEmbedder, retrieveForFigure } from "../lib/retrieval.js";
import { assemblePrompt, compiledQuotes, markInPrompt, passageEventItems, passageSettings, recallPassages, recalledEvidenceQuotes } from "../lib/passage-recall.js";
import { chatCompletion, isLocalProvider, resolveProviders, voiceMaxTokens } from "../lib/providers.js";
import { assertSeatAllowed, corpusSeatRequiresLocal, readConsent, tracePrivate, twinRequiresLocal } from "../lib/twin/consent.js";
import { getSettings } from "../lib/settings.js";
import { estimateTokens } from "../lib/tokens.js";
import { stableVoicePrefixChars } from "../lib/prompt-cache.js";
import { normalizeUsage } from "../lib/usage.js";
import { currentUsage, runWithUsage } from "../lib/usage-scope.js";

const MAX_MESSAGES = 200;
const MAX_MESSAGE_CHARS = 4_000;
const MAX_CAST = 4;
const SAFETY_MARGIN_TOKENS = 500;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function validateMessages(value) {
  if (!Array.isArray(value) || value.length > MAX_MESSAGES) {
    throw apiError("The conversation is too long to continue in this session", 400);
  }

  return value
    // Director annotations are for the operator only — never model context.
    .filter((message) => message?.kind !== "director")
    .map((message) => {
      const role = message?.role;
      const text = typeof message?.text === "string" ? message.text.trim() : "";
      if (!["user", "assistant", "system"].includes(role) || !text || text.length > MAX_MESSAGE_CHARS) {
        throw apiError("Invalid conversation message", 400);
      }
      const speaker = typeof message?.speaker === "string" && ID_PATTERN.test(message.speaker) ? message.speaker : null;
      const out = { role, text, speaker };
      if (message?.interrupted === true) {
        out.interrupted = true;
        if (typeof message?.cutBy === "string" && message.cutBy.trim()) out.cutBy = message.cutBy.trim().slice(0, 60);
      }
      if (message?.kind === "stage") out.kind = "stage";
      return out;
    });
}

/** Whether a compiled prompt plus the request's output budget fits the window. */
export function fitsContext(promptTokens, maxTokens, contextTokens) {
  return promptTokens + maxTokens + SAFETY_MARGIN_TOKENS <= contextTokens;
}

// Drop oldest messages until the prompt fits the provider's context window,
// always keeping the most recent message.
export function windowMessages(messages, systemTokens, maxTokens, contextTokens) {
  const budget = contextTokens - maxTokens - systemTokens - SAFETY_MARGIN_TOKENS;
  const kept = [];
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const cost = estimateTokens(messages[i].content) + 4;
    if (kept.length > 0 && used + cost > budget) break;
    kept.unshift(messages[i]);
    used += cost;
  }
  return kept;
}

function sendEvent(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

// The era a character belongs to, for the reviewer's anachronism check.
function eraHintFor(figure) {
  const bits = [];
  if (figure.manifest?.setting) bits.push(figure.manifest.setting);
  const era = figure.sharedWorld?.bible?.era;
  if (typeof era === "string" && era.trim()) bits.push(era.trim());
  else if (figure.manifest?.sourceYear) bits.push(`the year ${figure.manifest.sourceYear}`);
  return bits.join("; ").slice(0, 400);
}
function wordCount(text) {
  return String(text || "").split(/\s+/).filter(Boolean).length;
}

export async function handleChat(req, res) {
  // Correlation ids for the flywheel: calls made during this round carry them
  // via async context; the round record itself is written at the end.
  const sessionId = typeof req.body?.sessionId === "string" && /^[a-zA-Z0-9:_-]{1,80}$/.test(req.body.sessionId) ? req.body.sessionId : null;
  const roundId = randomUUID();
  // A twin anywhere in the cast makes the whole round private: nothing a
  // real person says, or is said as them, is ever teed to the flywheel.
  const ids = [req.body?.figureId, ...(Array.isArray(req.body?.scenario?.cast) ? req.body.scenario.cast : [])].filter((id) => typeof id === "string" && ID_PATTERN.test(id));
  const twinConsents = (await Promise.all(ids.map((id) => readConsent(id).catch(() => null)))).filter(Boolean);
  // Historical twins (dead subjects, public-domain corpora) are ordinary,
  // trainable data; living twins and in-copyright corpora make the round private.
  const isPrivate = twinConsents.some(tracePrivate);
  // Token usage of every Claude call in this round, by seat (counts only).
  return runWithTrace({ sessionId, roundId, private: isPrivate }, () => runWithUsage(() => handleChatImpl(req, res, { sessionId, roundId, twinConsents })));
}

async function handleChatImpl(req, res, traceIds) {
  noStore(res);
  // Everything worth training on that only this handler sees.
  const { twinConsents: _twinConsents, ...roundIds } = traceIds;
  const round = { ...roundIds, speakers: [] };

  let streaming = false;
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const figureId = typeof body.figureId === "string" ? body.figureId : "";
    const messages = validateMessages(body.messages || []);
    const scenario = body.scenario && typeof body.scenario === "object" ? body.scenario : {};

    const settings = await getSettings();
    // Voice model speaks; the utility model directs, appraises, reviews, and keeps the ledger.
    const { voice: provider, utility } = await resolveProviders(settings);
    // The speaking seat's request budget: generation.maxTokens for a local or
    // OpenAI voice; a Claude seat's own max_tokens (thinking + reply). The
    // context check and the prompt window below use the budget actually sent.
    const maxTokens = voiceMaxTokens(provider, settings);

    const encounterMode = scenario.encounterMode === "scene" ? "scene" : "testimony";
    const sceneLedger = scenario.sceneLedger && typeof scenario.sceneLedger === "object" ? scenario.sceneLedger : null;
    const values = scenario.values && typeof scenario.values === "object" ? scenario.values : {};
    const sceneNote = typeof scenario.sceneNote === "string" ? scenario.sceneNote : "";
    const openingBeat = typeof scenario.openingBeat === "string" ? scenario.openingBeat : "";

    // --- Cast resolution ---
    const castIds = [figureId];
    if (encounterMode === "scene" && Array.isArray(scenario.cast)) {
      for (const id of scenario.cast) {
        if (typeof id === "string" && ID_PATTERN.test(id) && !castIds.includes(id) && castIds.length < MAX_CAST) castIds.push(id);
      }
    }
    const playAs = encounterMode === "scene" && typeof scenario.playAs === "string" && castIds.includes(scenario.playAs) ? scenario.playAs : null;
    const directorCfg = scenario.director && typeof scenario.director === "object" ? scenario.director : {};
    const direction = typeof directorCfg.direction === "string" ? directorCfg.direction.slice(0, 1200) : "";
    let secrets = directorCfg.secrets && typeof directorCfg.secrets === "object" ? directorCfg.secrets : null;
    const reviewWanted = directorCfg.review !== false;
    // The stage: a third-person narrator who sees the room. Off in testimony.
    const narratorRaw = typeof scenario.narrator === "string" ? scenario.narrator : "";
    const narrator = encounterMode !== "scene" ? "off" : ["off", "sparse", "always"].includes(narratorRaw) ? narratorRaw : "sparse";

    const cast = await Promise.all(castIds.map((id) => getFigureLive(id)));
    // Twin data stays local unless every twin present has opted in.
    if (traceIds.twinConsents?.length && traceIds.twinConsents.some(twinRequiresLocal) && (!isLocalProvider(provider) || !isLocalProvider(utility))) {
      throw Object.assign(apiError("Twin data stays local: switch to a local provider, or opt the twin in to cloud processing in its consent settings.", 403), { reason: "twin-local-only" });
    }
    // An in-copyright corpus (consent.corpus.localOnly) is role-aware: the
    // speaking seat may go to the cloud only once the owner has cleared a
    // cloud voice; the director/reviewer/ledger seat reads the compiled
    // prompt (dossier quotes) and stays local, full stop.
    if (traceIds.twinConsents?.length) {
      assertSeatAllowed(traceIds.twinConsents, "voice", provider);
      assertSeatAllowed(traceIds.twinConsents, "utility", utility);
    }
    const byId = new Map(cast.map((figure) => [figure.id, figure]));
    const nameOf = (id) => (byId.get(id) ? displayName(byId.get(id)) : id || "Someone");
    const playedFigure = playAs ? byId.get(playAs) : null;
    const visitorIdentity =
      !playedFigure && scenario.visitor && typeof scenario.visitor === "object" && typeof scenario.visitor.name === "string" && scenario.visitor.name.trim()
        ? { name: scenario.visitor.name.trim().slice(0, 60), description: typeof scenario.visitor.description === "string" ? scenario.visitor.description.trim().slice(0, 300) : "" }
        : null;
    const visitorName = playedFigure ? displayName(playedFigure) : visitorIdentity?.name || "Visitor";
    const aiCast = cast.filter((figure) => figure.id !== playAs);
    if (!aiCast.length) throw apiError("At least one character must be played by the AI", 400);
    const multi = cast.length > 1;

    // --- Scene brief: the situation as the scene opens ---
    const brief = encounterMode === "scene" ? normalizeBrief(scenario.brief) : null;
    if (brief) {
      // A character's brief secret is a boundary the director enforces.
      const briefSecrets = {};
      for (const [id, entry] of Object.entries(brief.characters)) if (entry.secret && aiCast.some((f) => f.id === id)) briefSecrets[id] = entry.secret;
      if (Object.keys(briefSecrets).length) {
        secrets = { ...(secrets || {}) };
        for (const [id, text] of Object.entries(briefSecrets)) secrets[id] = [secrets[id], text].filter(Boolean).join(" ");
      }
    }
    // A character with a narrative engine has a standing boundary: reveal only
    // what the visitor has earned. The director enforces it like any secret.
    for (const figure of aiCast) {
      const boundary = figure.engine ? engineBoundary(figure.engine) : "";
      if (!boundary) continue;
      secrets = { ...(secrets || {}) };
      secrets[figure.id] = [secrets[figure.id], boundary].filter(Boolean).join(" ");
    }
    const reviewOn = reviewWanted && (Boolean(direction.trim()) || Boolean(secrets && Object.values(secrets).some((v) => typeof v === "string" && v.trim())));
    // Everyone a character may hold a stance toward: the visitor first, then
    // the other present characters (whether AI-driven or played).
    const presentNamesFor = (figure) => [visitorName, ...cast.filter((f) => f.id !== figure.id && f.id !== playAs).map((f) => displayName(f))];
    // A "beat": the visitor says nothing; characters may act on their intentions.
    const beat = scenario.beat === true && encounterMode === "scene" && messages.length > 0;
    // The opening round is the first in which any character speaks.
    const openingRound = !messages.some((message) => message.role === "assistant");

    // --- Inner life: load each AI character's mood/relationship state ---
    // The client carries the state round to round (like the ledger); on a
    // fresh start it comes from disk (if the character remembers) or from the
    // psyche's baselines.
    const innerEnabled = scenario.innerEnabled !== false;
    const clientInner = scenario.inner && typeof scenario.inner === "object" ? scenario.inner : {};
    // Temperament dials move the resting mood too: a character dialed to high
    // aggression should not be told, a paragraph later, that they feel calm.
    const dialed = (figure) => {
      if (figure.id !== figureId) return figure;
      const overrides = {};
      for (const [key, raw] of Object.entries(values)) {
        if (key.startsWith("trait_") && Number.isFinite(Number(raw))) overrides[key.slice(6)] = Number(raw);
      }
      if (!Object.keys(overrides).length) return figure;
      return { ...figure, psyche: { ...(figure.psyche || {}), traits: { ...(figure.psyche?.traits || {}), ...overrides } } };
    };
    const memoryFiles = new Map(await Promise.all(aiCast.map(async (figure) => [figure.id, await readMemoryFile(figure.id)])));
    const innerStates = new Map();
    if (innerEnabled) {
      for (const raw of aiCast) {
        const figure = dialed(raw);
        let state;
        if (clientInner[figure.id]) {
          state = normalizeInnerState(clientInner[figure.id], figure);
        } else if (memoryFiles.get(figure.id)?.enabled) {
          const stored = await readInnerFile(figure.id);
          state = stored ? decayInnerState(stored, figure) : freshInnerState(figure);
        } else {
          state = freshInnerState(figure);
        }
        innerStates.set(figure.id, state);
      }
    }
    const innerFor = (figure) => (innerEnabled ? innerStates.get(figure.id) : null);

    // --- Decide who reacts this round, and what the director tells them ---
    const lastMessage = messages[messages.length - 1];
    let order;
    let notes = {};
    let shapes = {};
    let appraisals = {};
    let stageLine = "";
    let interruptPlan = {};
    const allowInterruptions = encounterMode === "scene" && aiCast.length >= 2;
    const innerInput = innerEnabled
      ? aiCast.map((raw) => ({ figure: dialed(raw), summary: innerSummaryForAppraisal(innerStates.get(raw.id), dialed(raw), presentNamesFor(raw)) }))
      : null;
    const allPresentNames = [...new Set(aiCast.flatMap((f) => presentNamesFor(f)))];
    const briefText = brief && openingRound ? briefForAppraisal(brief, cast, nameOf) : "";
    let why = "";
    if (!messages.length) {
      // Opening: the brief's chosen speaker, else the primary figure, opens.
      const briefSpeaker = brief?.opening?.kind === "character" && aiCast.some((f) => f.id === brief.opening.speaker) ? brief.opening.speaker : null;
      order = [briefSpeaker || aiCast.find((figure) => figure.id === figureId)?.id || aiCast[0].id];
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
      const decision = await directRound({ provider: utility, aiCast, nameOf, recentMessages: messages, visitorName, ledger: sceneLedger, direction, secrets, inner: innerInput, presentNames: allPresentNames, beat: true, narrator, interruptions: allowInterruptions });
      order = decision.order;
      notes = decision.notes;
      shapes = decision.shapes || {};
      stageLine = decision.stage || "";
      interruptPlan = decision.interruptions || {};
      appraisals = decision.inner || {};
      why = decision.why || "";
    } else if (lastMessage.role === "assistant" && aiCast.length === 1) {
      // Nothing new to react to.
      order = [];
    } else {
      const decision = await directRound({ provider: utility, aiCast, nameOf, recentMessages: messages, visitorName, ledger: sceneLedger, direction, secrets, inner: innerInput, presentNames: allPresentNames, briefText, opening: openingRound && Boolean(brief), narrator, interruptions: allowInterruptions });
      order = decision.order;
      notes = decision.notes;
      shapes = decision.shapes || {};
      stageLine = decision.stage || "";
      interruptPlan = decision.interruptions || {};
      appraisals = decision.inner || {};
    }
    // Apply the appraisal to every AI character (reacting or not): feeling
    // moves even in those who stay silent — and settles a little toward rest
    // in anyone the appraiser skipped.
    round.director = { order, notes, shapes, stage: stageLine, interruptions: interruptPlan, why };
    round.innerBefore = innerEnabled ? JSON.parse(JSON.stringify(Object.fromEntries([...innerStates.entries()]))) : null;
    round.appraisals = appraisals;
    if (innerEnabled && (Object.keys(appraisals).length || (messages.length && !(lastMessage.role === "assistant" && aiCast.length === 1 && !beat)))) {
      for (const figure of aiCast) {
        innerStates.set(figure.id, applyAppraisal(innerStates.get(figure.id), dialed(figure), appraisals[figure.id] || {}, presentNamesFor(figure)));
      }
    }
    round.innerAfter = innerEnabled ? JSON.parse(JSON.stringify(Object.fromEntries([...innerStates.entries()]))) : null;
    // Seed the ledger from the brief before anyone has spoken.
    let ledgerNow = sceneLedger;
    if (brief && openingRound && !sceneLedger) ledgerNow = ledgerFromBrief(brief, { cast: aiCast, nameOf, visitorName });

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    streaming = true;

    const abortController = new AbortController();
    res.on("close", () => abortController.abort());

    if (ledgerNow && ledgerNow !== sceneLedger) sendEvent(res, { type: "ledger", ledger: { ...ledgerNow, multi } });
    if (stageLine) sendEvent(res, { type: "stage", text: stageLine });
    if (beat && !order.length) sendEvent(res, { type: "silence", why });

    // Tell the operator where everyone's inner life stands this round, and
    // persist it for characters who remember.
    if (innerEnabled) {
      const states = Object.fromEntries([...innerStates.entries()]);
      sendEvent(res, { type: "inner", states });
      for (const figure of aiCast) {
        if (memoryFiles.get(figure.id)?.enabled && appraisals[figure.id]) {
          writeInnerFile(figure.id, innerStates.get(figure.id)).catch((error) => console.error("Inner state write failed", error));
        }
      }
    }

    // Retrieval by meaning: one embedder for the round, one query per speaker
    // (the latest beat plus what that character is after).
    const retrievalOn = settings.retrieval?.enabled !== false && order.length > 0;
    let embedder = null;
    if (retrievalOn) {
      try {
        embedder = await resolveEmbedder(settings);
      } catch {
        embedder = null;
      }
      // Retrieval embeds dossier evidence (quotes): for an in-copyright corpus
      // a cloud embedder is a cloud seat too, so drop to no retrieval instead.
      if (embedder && !String(embedder.id || "").startsWith("ollama:") && (traceIds.twinConsents || []).some((c) => corpusSeatRequiresLocal(c, "embed"))) {
        embedder = null;
      }
    }
    const lastBeat = (beat ? messages[messages.length - 1] : [...messages].reverse().find((message) => message.role !== "assistant"))?.text || brief?.moment || "";

    // Running transcript this round, so later speakers hear earlier ones.
    const roundMessages = [...messages];
    let produced = [];
    if (stageLine) roundMessages.push({ role: "system", kind: "stage", text: stageLine });

    // The speaking turns this round. An interruption expands one speaker into
    // three turns: A (cut short), B (cutting in), A (resuming).
    const turns = [];
    {
      const taken = new Set();
      let used = false;
      for (const id of order) {
        if (taken.has(id)) continue;
        const found = !used ? Object.entries(interruptPlan).find(([who, spec]) => spec.interrupts === id && who !== id && order.includes(who) && !taken.has(who)) : null;
        if (found) {
          const [who, spec] = found;
          used = true;
          turns.push({ id, cut: CUT_SENTENCES[spec.at] || 2, cutBy: who });
          turns.push({ id: who, interrupting: id });
          turns.push({ id, resuming: who });
          taken.add(id);
          taken.add(who);
        } else {
          turns.push({ id });
          taken.add(id);
        }
      }
    }
    let cutFragment = "";
    const promptContexts = new Map();

    for (const [turnIndex, turn] of turns.entries()) {
      const figure = byId.get(turn.id);
      if (!figure) continue;
      const memoryFile = memoryFiles.get(figure.id) || { enabled: false, memories: [] };
      const memories = memoryFile.enabled ? memoryFile.memories : [];
      const innerText = innerFor(figure) ? innerSection(innerFor(figure), dialed(figure), presentNamesFor(figure)) : "";
      const briefLayer = brief ? briefSection(brief, figure, { nameOf, visitorName }) : "";
      let recalled = [];
      let queryVector = null;
      const queryText = [lastBeat, innerFor(figure)?.intention || ""].filter(Boolean).join("\n");
      if (embedder) {
        try {
          queryVector = await embedQuery(embedder, queryText);
          recalled = await retrieveForFigure({ figure, memories, embedder, queryVector, k: settings.retrieval?.k || 6, budgetTokens: settings.retrieval?.budgetTokens || 1200 });
        } catch (retrievalError) {
          console.error("Retrieval failed", retrievalError);
          recalled = [];
        }
      }
      // Passage recall (settings.retrieval.passages, off by default): genuine
      // passages from the whole journal, by the same query. Off, nothing here runs.
      const passageRecall = passageSettings(settings).enabled ? await recallPassages({ figure, settings, embedder, queryVector, queryText, recalled }) : null;
      const passageItems = passageRecall?.passages?.length ? passageEventItems(passageRecall.passages) : [];
      if (recalled.length || passageItems.length) sendEvent(res, { type: "recalled", speaker: figure.id, items: [...recalled.map((item) => ({ kind: item.kind, id: item.id, score: Math.round(item.score * 100) / 100, text: item.text.slice(0, 160) })), ...passageItems] });
      // What was in front of the model this turn, for the attribution's inPrompt marks.
      const promptContext = promptContexts.get(figure.id) || { passages: [], quotes: compiledQuotes(figure).map((q) => q.text), evidence: [] };
      promptContext.evidence.push(...recalledEvidenceQuotes(figure, recalled).map((q) => q.text));
      promptContexts.set(figure.id, promptContext);
      const othersText = multi || visitorIdentity ? othersSection({ self: figure, cast, playAs, playedFigure, visitor: visitorIdentity }) : "";
      let shape = shapes[figure.id] || null;
      let turnNote = notes[figure.id] || "";
      if (turn.cut) {
        // There has to be something to cut: a line that would end in one
        // sentence cannot be interrupted after two.
        if (!shape || shape === "silence" || shape === "word" || shape === "line") shape = "short";
        if (shape === "short") turn.cut = Math.min(turn.cut, 2);
      }
      if (turn.interrupting) {
        shape = "line";
        turnNote = [turnNote, `You cut ${nameOf(turn.interrupting)} off as they were saying "${cutFragment}—". Come in over them — hard and short, only about what they were saying or what you cannot let stand. Do not wait for them to finish.`].filter(Boolean).join(" ");
      } else if (turn.resuming) {
        shape = "line";
        turnNote = `${nameOf(turn.resuming)} cut you off mid-sentence as you were saying "${cutFragment}—". In your nature: push through and finish the thought, louder, or drop it and answer what they just threw at you. Do not repeat the words you already said.`;
      }
      const shapeLine = shape ? `Shape of this reply: ${shapeText(shape, encounterMode)}` : "";
      const baseNote = [turnNote, shapeLine].filter(Boolean).join("\n\n");
      const speakerLog = { speaker: figure.id, turn: turnIndex, shape, note: turnNote || "", takes: [], compiled: null, system: "", view: null };
      if (turnNote || shape) sendEvent(res, { type: "director", speaker: figure.id, name: displayName(figure), turn: turnIndex, note: [turnNote, shape ? `(${shape})` : ""].filter(Boolean).join(" "), shape });

      // Compile + speak, optionally twice: a review may retract the first
      // attempt and regenerate with the director's correction appended.
      const speak = async (directorNote, { cutAfter = 0 } = {}) => {
        const { system, meta } = compileInstructions(figure, {
          values: figure.id === figureId ? values : {},
          sceneNote,
          openingBeat: figure.id === figureId ? openingBeat : "",
          recentMessages: roundMessages,
          contextTokens: provider.contextTokens,
          maxTokens,
          encounterMode,
          sceneLedger: ledgerNow,
          memories,
          othersText,
          directorNote,
          innerText,
          recalled,
          briefText: briefLayer,
        });
        if (process.env.DEBUG_PROMPT === "1") {
          console.log(`[prompt] ${figure.id}: ~${meta.tokens} tokens; included: ${meta.included.join(", ") || "none"}; dropped: ${meta.dropped.join(", ") || "none"}`);
        }
        const view = roundMessages.length
          ? messagesFor({ selfId: figure.id, messages: roundMessages, nameOf, visitorName })
          : [{ role: "user", content: "Begin the encounter now. (Speak as yourself, in the first person — never as \"he\" or \"she\".)" }];
        // Recalled passages take only the room left once the compiled prompt,
        // the whole conversation and the output budget fit: on a small window
        // they are trimmed (lowest score first) before any history is.
        let promptText = system;
        let promptTokens = meta.tokens;
        if (passageRecall) {
          const fit = assemblePrompt({ system, systemTokens: meta.tokens, passages: passageRecall.passages, view, maxTokens, contextTokens: provider.contextTokens, safety: SAFETY_MARGIN_TOKENS });
          promptText = fit.promptText;
          promptTokens = fit.promptTokens;
          promptContext.passages = fit.inPrompt.map((p) => ({ key: p.key, start: p.start, end: p.end, text: p.text }));
          speakerLog.passageRecall = {
            status: passageRecall.status,
            ...(passageRecall.reason ? { reason: passageRecall.reason } : {}),
            selected: passageRecall.passages.length,
            inPrompt: fit.inPrompt.length,
            trimmedForContext: fit.trimmed,
            tokens: promptTokens - meta.tokens,
            drops: passageRecall.drops || null,
            candidates: passageRecall.candidates ?? null,
            ms: passageRecall.ms,
            items: fit.inPrompt.map((p) => ({ key: p.key, score: Math.round(p.score * 1000) / 1000, start: p.start, end: p.end })),
          };
          sendEvent(res, { type: "passages", speaker: figure.id, turn: turnIndex, status: passageRecall.status, selected: passageRecall.passages.length, inPrompt: fit.inPrompt.length, trimmedForContext: fit.trimmed });
        }
        speakerLog.compiled = { tokens: promptTokens, included: meta.included, dropped: meta.dropped };
        speakerLog.system = promptText;
        if (!fitsContext(promptTokens, maxTokens, provider.contextTokens)) {
          sendEvent(res, {
            type: "error",
            error: `${displayName(figure)} needs a larger context window than the current model offers. Raise the context window in the provider settings (top right) or switch providers.`,
          });
          return null;
        }
        const chatMessages = windowMessages(view, promptTokens, maxTokens, provider.contextTokens);
        speakerLog.view = chatMessages;
        // A character's view must end with something to react to.
        if (chatMessages[chatMessages.length - 1]?.role === "assistant") {
          chatMessages.push({ role: "user", content: "(Scene: a beat passes. Continue.)" });
        }
        sendEvent(res, { type: "speaker_start", speaker: figure.id, name: displayName(figure), turn: turnIndex });
        let out = "";
        // A planned interruption: abort the stream a few words past the cut.
        const local = new AbortController();
        const onAbort = () => local.abort();
        abortController.signal.addEventListener("abort", onAbort, { once: true });
        let acc = "";
        let cutAt = -1;
        try {
          out = await chatCompletion({
            tag: "speak",
            provider,
            system: promptText,
            messages: chatMessages,
            temperature: settings.generation?.temperature ?? 0.8,
            maxTokens,
            stream: true,
            // Discourage local models from recycling their own phrasing.
            presencePenalty: settings.generation?.presencePenalty ?? 0.4,
            frequencyPenalty: settings.generation?.frequencyPenalty ?? 0.2,
            onDelta: (delta) => {
              if (cutAt >= 0) return;
              acc += delta;
              if (cutAfter > 0) {
                const at = findCut(acc, cutAfter);
                if (at >= 0) {
                  cutAt = at;
                  local.abort();
                  return;
                }
              }
              sendEvent(res, { type: "delta", speaker: figure.id, turn: turnIndex, text: delta });
            },
            signal: local.signal,
            // Prompt caching (Claude seats only; ignored elsewhere): the
            // compiled prompt up to its first turn-varying section is the
            // same every turn. The text sent is unchanged.
            cache: { system: stableVoicePrefixChars(promptText) },
            onResponse: (meta) => (speakerLog.usage ??= []).push({ model: meta?.model ?? null, ...normalizeUsage(meta?.usage) }),
          });
        } catch (speakerError) {
          if (speakerError?.name === "AbortError" && cutAt >= 0 && !abortController.signal.aborted) {
            const cut = cutLine(acc, Math.min(cutAt, acc.length));
            return multi ? stripSelfLabel(cut, figure) : cut;
          }
          if (speakerError?.name === "AbortError") throw speakerError;
          console.error(speakerError);
          // A provider error worded for the operator (a Claude refusal, a
          // thinking-starved budget, an empty reply after a retry, an API
          // error) is passed through; anything else keeps the generic line.
          sendEvent(res, {
            type: "error",
            speaker: figure.id,
            error: speakerError?.exposeMessage ? `${displayName(figure)}: ${speakerError.message}` : `${displayName(figure)} could not answer just now`,
            ...(speakerError?.exposeMessage && speakerError.reason ? { reason: speakerError.reason } : {}),
          });
          return null;
        }
        if (!out) {
          sendEvent(res, { type: "error", speaker: figure.id, error: `${displayName(figure)} returned an empty response` });
          return null;
        }
        abortController.signal.removeEventListener("abort", onAbort);
        return multi ? stripSelfLabel(out, figure) : out;
      };

      let text = await speak(baseNote, { cutAfter: turn.cut || 0 });
      if (text === null) continue;
      speakerLog.takes.push({ kind: "first", text });
      const wasCut = Boolean(turn.cut) && text.endsWith("—");
      if (wasCut) cutFragment = lastWords(text);
      if (turn.cut && !wasCut) {
        // The line ended before the cut point: no interruption happened.
        // The interrupter just answers, and there is nothing to resume.
        const bIndex = turns.findIndex((t, i) => i > turnIndex && t.interrupting === turn.id);
        if (bIndex >= 0) turns[bIndex] = { id: turns[bIndex].id };
        const rIndex = turns.findIndex((t, i) => i > turnIndex && t.resuming && t.id === turn.id);
        if (rIndex >= 0) turns.splice(rIndex, 1);
      }

      // Mechanical repetition guard: a near-copy of one of this character's own
      // recent lines is retaken once with a plain instruction to move on.
      const ownRecent = roundMessages.filter((m) => m.role === "assistant" && (m.speaker || figureId) === figure.id).slice(-6).map((m) => m.text);
      const repScore = wasCut ? 0 : repetitionScore(text, ownRecent);
      if (repScore >= 0.3) {
        sendEvent(res, { type: "speaker_retract", speaker: figure.id, name: displayName(figure), turn: turnIndex, reason: "That was nearly word for word what they said before." });
        sendEvent(res, { type: "director", speaker: figure.id, name: displayName(figure), turn: turnIndex, note: "Retake — you just repeated yourself almost word for word. Drop every phrase you have already used in this scene and answer only what was just said or done to you, concretely and freshly." });
        const fresh = await speak([baseNote, "You have already said your last reply nearly word for word. Do not reuse any of its phrases or images. Respond only to the most recent thing said or done to you, concretely, and move the moment forward."].filter(Boolean).join("\n\n"));
        if (fresh !== null) {
          speakerLog.takes.push({ kind: "retake", trigger: "repetition", text: fresh });
          text = fresh;
        }
      }

      if (reviewOn && !wasCut) {
        const verdict = await reviewLine({ provider: utility, figure, text, secrets, direction, recentMessages: roundMessages, nameOf, visitorName, eraHint: eraHintFor(figure) });
        if (!verdict.ok) {
          const evasion = verdict.kind === "evasion";
          const correction = [
            notes[figure.id] || "",
            `Correction: ${verdict.correction || verdict.reason || "respond without that knowledge"}`,
            evasion ? `Shape of this reply: ${shapeText("line", encounterMode)}` : shapeLine,
          ].filter(Boolean).join("\n\n");
          sendEvent(res, { type: "speaker_retract", speaker: figure.id, name: displayName(figure), turn: turnIndex, reason: verdict.reason || "The director asked for another take." });
          sendEvent(res, { type: "director", speaker: figure.id, name: displayName(figure), turn: turnIndex, note: `Retake — ${verdict.reason ? `${verdict.reason} ` : ""}${verdict.correction || ""}`.trim(), kind: verdict.kind || "" });
          const second = await speak(correction);
          if (second !== null) speakerLog.takes.push({ kind: "retake", trigger: "review", verdict: { kind: verdict.kind || "", reason: verdict.reason || "", correction: verdict.correction || "" }, text: second });
          // A retake for evasion that came back longer than the first take did
          // not take the note; the shorter of the two is the better answer.
          if (second !== null && !(evasion && wordCount(second) > wordCount(text))) text = second;
        }
      }
      const cutBy = wasCut ? nameOf(turn.cutBy) : undefined;
      speakerLog.text = text;
      if (wasCut) {
        speakerLog.interrupted = true;
        speakerLog.cutBy = cutBy;
      }
      for (const take of speakerLog.takes) take.kept = take.text === text;
      round.speakers.push(speakerLog);
      sendEvent(res, { type: "speaker_done", speaker: figure.id, name: displayName(figure), turn: turnIndex, text, interrupted: wasCut || undefined, cutBy });
      const entry = { role: "assistant", text, speaker: figure.id, ...(wasCut ? { interrupted: true, cutBy } : {}) };
      produced.push(entry);
      roundMessages.push(entry);
    }

    // The final cut: the director may trim and interleave the round's lines
    // (never rewrite). On by default when more than one character speaks.
    const finalCutOn = encounterMode === "scene" && (directorCfg.finalCut === true || (directorCfg.finalCut !== false && multi));
    if (finalCutOn && produced.length && !abortController.signal.aborted) {
      try {
        const cut = await finalCut({ provider: utility, lines: produced, nameOf, visitorBeat: lastBeat, visitorName, shapes });
        console.log(`[final cut] ${cut ? cut.why || "edited" : "no edit"}`);
        if (cut) {
          const edited = [];
          const seen = new Map();
          for (const item of cut.sequence) {
            if (item.stage) {
              edited.push({ role: "system", kind: "stage", text: item.stage });
              continue;
            }
            const src = produced[item.turn];
            const n = (seen.get(item.turn) || 0) + 1;
            seen.set(item.turn, n);
            const last = !cut.sequence.some((other, idx) => other.turn === item.turn && idx > cut.sequence.indexOf(item));
            edited.push({ role: "assistant", text: item.text, speaker: src.speaker, ...(src.interrupted && last ? { interrupted: true, cutBy: src.cutBy } : {}) });
          }
          round.finalCut = { why: cut.why, before: produced.map((e) => ({ speaker: e.speaker, text: e.text })), after: edited.map((e) => ({ role: e.role, kind: e.kind, speaker: e.speaker, text: e.text })) };
          sendEvent(res, { type: "final_cut", why: cut.why, lines: edited.map((entry) => ({ role: entry.role, kind: entry.kind, text: entry.text, speaker: entry.speaker, name: entry.speaker ? nameOf(entry.speaker) : undefined, interrupted: entry.interrupted, cutBy: entry.cutBy })) });
          roundMessages.splice(roundMessages.length - produced.length, produced.length, ...edited);
          produced = edited;
        }
      } catch (cutError) {
        console.error("Final cut failed", cutError);
      }
    }

    // Source attribution of each settled line: which parts trace to genuine
    // source passages. No model call; capped in time; a failure here never
    // fails the turn (attributeRound catches and logs once).
    const attributed = produced.length && !abortController.signal.aborted ? await attributeRound(produced, { settings, capMs: 3000 }) : [];
    const attributionAt = new Map();
    for (const { index, speaker, attribution } of attributed) {
      // Which matched sources were in front of the model this turn (recalled
      // passages, the always-compiled quotes, recalled evidence quotes).
      if (promptContexts.has(speaker)) markInPrompt(attribution, speaker, promptContexts.get(speaker));
      attributionAt.set(index, attribution);
      sendEvent(res, { type: "attribution", speaker, textHash: attribution.textHash, attribution });
    }

    sendEvent(res, {
      type: "done",
      messages: produced.map((entry, index) => ({ role: entry.role || "assistant", kind: entry.kind, text: entry.text, speaker: entry.speaker, name: entry.speaker ? nameOf(entry.speaker) : undefined, interrupted: entry.interrupted, cutBy: entry.cutBy, ...(attributionAt.has(index) ? { attribution: attributionAt.get(index) } : {}) })),
      // Back-compat single message field.
      message: produced.length ? { role: "assistant", text: [...produced].reverse().find((e) => e.role !== "system")?.text || "" } : null,
      provider: { kind: provider.kind, model: provider.model },
      utility: utility === provider ? null : { kind: utility.kind, model: utility.model },
      // Claude token usage so far this round, by seat (counts only), and the
      // voice seat's prompt-cache condition.
      usage: structuredClone(currentUsage() || {}),
      promptCache: provider.promptCache || null,
    });

    // Living scene: update the continuity ledger after the round.
    if (encounterMode === "scene" && produced.length) {
      try {
        const lastVisitor = [...messages].reverse().find((message) => message.role !== "assistant");
        const exchange = [
          ...(lastVisitor ? [lastVisitor] : []),
          ...produced.map((entry) => ({ ...entry, speakerName: nameOf(entry.speaker) })),
        ];
        const ledger = await updateSceneLedger({
          provider: utility,
          characterName: displayName(byId.get(figureId)),
          previous: ledgerNow,
          exchange,
          castNames: multi ? aiCast.map(displayName) : [],
          visitorName,
        });
        if (ledger) sendEvent(res, { type: "ledger", ledger: { ...ledger, multi } });
      } catch (ledgerError) {
        console.error("Ledger update failed", ledgerError);
      }
    }
    if (round.speakers.length || round.director) {
      logRound({
        ...round,
        figureId,
        castIds,
        encounterMode,
        beat,
        openingRound,
        visitorName,
        provider: { kind: provider.kind, model: provider.model },
        utility: utility === provider ? null : { kind: utility.kind, model: utility.model },
        directed: Boolean(direction.trim()),
        secretsPresent: Boolean(secrets && Object.keys(secrets).length),
        values,
        usage: structuredClone(currentUsage() || {}),
        promptCache: provider.promptCache || null,
      });
    }
    res.end();
  } catch (error) {
    if (!streaming) {
      sendApiError(res, error, "The figure could not answer just now");
      return;
    }
    if (error?.name !== "AbortError") {
      console.error(error);
      sendEvent(res, {
        type: "error",
        error: (Number.isInteger(error?.statusCode) && error.statusCode < 500) || error?.exposeMessage
          ? error.message
          : "The figure could not answer just now",
      });
    }
    res.end();
  }
}
