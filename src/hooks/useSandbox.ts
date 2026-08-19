import { useCallback, useEffect, useMemo, useState } from "react";
import type { RealityVariable, Scenario, ScenarioValues, NarratorMode } from "../types";
import type { DirectorConfig, InnerState, RecalledItem, SceneBrief, SceneLedger, VisitorIdentity } from "./useStreamingChat";

export type EncounterMode = "testimony" | "scene";

export interface CharacterMemory {
  id: string;
  when: string;
  summary: string;
  feeling: string;
  sessionId: string | null;
}

export interface GrowthTraitEntry {
  id: string;
  trait: string;
  delta: number;
  reason: string;
  at: string;
  sessionId: string | null;
}

export interface GrowthAmendment {
  id: string;
  kind: "fear" | "value" | "drive" | "stance" | "moralLine";
  text: string;
  reason: string;
  at: string;
  sessionId: string | null;
}

export interface GrowthView {
  enabled: boolean;
  traitEntries: GrowthTraitEntry[];
  amendments: GrowthAmendment[];
  effective: Record<string, number>;
}

const EMPTY_GROWTH: GrowthView = { enabled: true, traitEntries: [], amendments: [], effective: {} };

function valuesEqual(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Owns the reality-variable state for the selected figure: current values
// (only stored when they differ from canon), scene note, and saved scenarios.
export function useSandbox(figureId: string | null) {
  const [variables, setVariables] = useState<RealityVariable[]>([]);
  const [values, setValues] = useState<ScenarioValues>({});
  const [sceneNote, setSceneNote] = useState("");
  const [openingBeat, setOpeningBeat] = useState("");
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [activeScenarioId, setActiveScenarioId] = useState<string | null>(null);
  const [encounterMode, setEncounterMode] = useState<EncounterMode>("testimony");
  const [narrator, setNarrator] = useState<NarratorMode>("sparse");
  const [sceneLedger, setSceneLedger] = useState<SceneLedger | null>(null);
  const [memoriesEnabled, setMemoriesEnabledState] = useState(false);
  const [memories, setMemories] = useState<CharacterMemory[]>([]);
  const [cast, setCast] = useState<string[]>([]);
  const [playAs, setPlayAs] = useState<string | null>(null);
  const [director, setDirector] = useState<DirectorConfig>({ direction: "", secrets: {}, review: true });
  const [visitor, setVisitor] = useState<VisitorIdentity>({ name: "", description: "" });
  const [inner, setInner] = useState<Record<string, InnerState>>({});
  const [innerEnabled, setInnerEnabled] = useState(true);
  const [growth, setGrowth] = useState<GrowthView>(EMPTY_GROWTH);
  // Last round's retrieval hits per speaker (operator view only).
  const [recalled, setRecalled] = useState<Record<string, RecalledItem[]>>({});
  const [brief, setBrief] = useState<SceneBrief | null>(null);
  const [briefDrafting, setBriefDrafting] = useState(false);

  const noteRecalled = useCallback((speaker: string, items: RecalledItem[]) => {
    setRecalled((current) => ({ ...current, [speaker]: items }));
  }, []);

  const loadVariables = useCallback(() => {
    if (!figureId) return;
    fetch(`/api/characters/${figureId}/variables`)
      .then((response) => (response.ok ? response.json() : { variables: [] }))
      .then((data: { variables?: RealityVariable[] }) => setVariables(data.variables || []))
      .catch(() => undefined);
  }, [figureId]);

  useEffect(() => {
    setVariables([]);
    setValues({});
    setSceneNote("");
    setOpeningBeat("");
    setScenarios([]);
    setActiveScenarioId(null);
    setEncounterMode("testimony");
    setSceneLedger(null);
    setMemoriesEnabledState(false);
    setMemories([]);
    setCast([]);
    setPlayAs(null);
    setDirector({ direction: "", secrets: {}, review: true });
    setVisitor({ name: "", description: "" });
    setInner({});
    setInnerEnabled(true);
    setGrowth(EMPTY_GROWTH);
    setRecalled({});
    setBrief(null);
    if (!figureId) return;

    let cancelled = false;
    fetch(`/api/characters/${figureId}/memories`)
      .then((response) => (response.ok ? response.json() : { enabled: false, memories: [] }))
      .then((data: { enabled?: boolean; memories?: CharacterMemory[] }) => {
        if (cancelled) return;
        setMemoriesEnabledState(Boolean(data.enabled));
        setMemories(data.memories || []);
      })
      .catch(() => undefined);
    fetch(`/api/characters/${figureId}/growth`)
      .then((response) => (response.ok ? response.json() : EMPTY_GROWTH))
      .then((data: GrowthView) => {
        if (!cancelled) setGrowth({ ...EMPTY_GROWTH, ...data });
      })
      .catch(() => undefined);
    fetch(`/api/characters/${figureId}/variables`)
      .then((response) => (response.ok ? response.json() : { variables: [] }))
      .then((data: { variables?: RealityVariable[] }) => {
        if (!cancelled) setVariables(data.variables || []);
      })
      .catch(() => undefined);
    fetch(`/api/characters/${figureId}/scenarios`)
      .then((response) => (response.ok ? response.json() : { scenarios: [] }))
      .then((data: { scenarios?: Scenario[] }) => {
        if (!cancelled) setScenarios(data.scenarios || []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [figureId]);

  const setValue = useCallback(
    (id: string, value: unknown) => {
      setActiveScenarioId(null);
      setValues((current) => {
        const variable = variables.find((entry) => entry.id === id);
        const next = { ...current };
        if (variable && valuesEqual(value, variable.default)) {
          delete next[id];
        } else {
          next[id] = value;
        }
        return next;
      });
    },
    [variables],
  );

  const resetToCanon = useCallback(() => {
    setValues({});
    setSceneNote("");
    setOpeningBeat("");
    setActiveScenarioId(null);
  }, []);

  // Load a saved scenario. v3 scenarios carry the whole stage; older ones only
  // reality + note + beat, so the rest is left as it is.
  const loadScenario = useCallback((scenario: Scenario) => {
    setValues(scenario.values || {});
    setSceneNote(scenario.sceneNote || "");
    setOpeningBeat(scenario.openingBeat || "");
    if (scenario.formatVersion && scenario.formatVersion >= 3) {
      setEncounterMode(scenario.encounterMode === "scene" ? "scene" : "testimony");
      setCast(Array.isArray(scenario.cast) ? scenario.cast : []);
      setPlayAs(scenario.playAs || null);
      setVisitor(scenario.visitor || { name: "", description: "" });
      setDirector(scenario.director || { direction: "", secrets: {}, review: true });
      setBrief(scenario.brief || null);
      setInnerEnabled(scenario.innerEnabled !== false);
      setNarrator(scenario.narrator || "sparse");
      setSceneLedger(null);
      setInner({});
    }
    setActiveScenarioId(scenario.id);
  }, []);

  // Draft a brief from a prose premise (utility model), keeping the operator's
  // own edits where the draft leaves a field empty.
  const draftBrief = useCallback(
    async (premise: string) => {
      if (!figureId) return;
      setBriefDrafting(true);
      try {
        const response = await fetch(`/api/characters/${figureId}/brief/draft`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ premise, cast, playAs, visitor: visitor.name.trim() ? visitor : null }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to draft the scene");
        setBrief(data.brief);
        setActiveScenarioId(null);
      } finally {
        setBriefDrafting(false);
      }
    },
    [figureId, cast, playAs, visitor],
  );

  // Restore a scenario snapshot (e.g. from a resumed session) without
  // attaching it to a named scenario.
  const hydrate = useCallback(
    (snapshot: {
      values?: ScenarioValues;
      sceneNote?: string;
      openingBeat?: string;
      encounterMode?: EncounterMode;
      sceneLedger?: SceneLedger | null;
      cast?: string[];
      playAs?: string | null;
      director?: DirectorConfig;
      visitor?: VisitorIdentity | null;
      inner?: Record<string, InnerState>;
      innerEnabled?: boolean;
      narrator?: NarratorMode;
      brief?: SceneBrief | null;
    }) => {
      setValues(snapshot.values || {});
      setSceneNote(snapshot.sceneNote || "");
      setOpeningBeat(snapshot.openingBeat || "");
      setEncounterMode(snapshot.encounterMode === "scene" ? "scene" : "testimony");
      setSceneLedger(snapshot.sceneLedger || null);
      setCast(Array.isArray(snapshot.cast) ? snapshot.cast : []);
      setPlayAs(snapshot.playAs || null);
      setDirector(snapshot.director || { direction: "", secrets: {}, review: true });
      setVisitor(snapshot.visitor || { name: "", description: "" });
      setInner(snapshot.inner && typeof snapshot.inner === "object" ? snapshot.inner : {});
      setInnerEnabled(snapshot.innerEnabled !== false);
      setNarrator(snapshot.narrator || "sparse");
      setBrief(snapshot.brief || null);
      setActiveScenarioId(null);
    },
    [],
  );

  // Operator edits to a character's inner life (a director's act): nudge an
  // axis, or clear the state so it reloads from disk / baseline next round.
  const setInnerAxis = useCallback((characterId: string, kind: "mood" | "relation" | "patience", target: string | null, axis: string, value: number) => {
    setInner((current) => {
      const state = current[characterId];
      if (!state) return current;
      if (kind === "patience") {
        return { ...current, [characterId]: { ...state, patience: value, lastPatienceDelta: 0 } };
      }
      if (kind === "mood") {
        return { ...current, [characterId]: { ...state, mood: { ...state.mood, [axis]: value } as InnerState["mood"] } };
      }
      if (!target || !state.relationships[target]) return current;
      return {
        ...current,
        [characterId]: { ...state, relationships: { ...state.relationships, [target]: { ...state.relationships[target], [axis]: value } } },
      };
    });
  }, []);

  const resetInner = useCallback((characterId?: string) => {
    setInner((current) => {
      if (!characterId) return {};
      const next = { ...current };
      delete next[characterId];
      return next;
    });
  }, []);

  const setGrowthEnabled = useCallback(
    async (enabled: boolean) => {
      if (!figureId) return;
      setGrowth((current) => ({ ...current, enabled }));
      const response = await fetch(`/api/characters/${figureId}/growth/enabled`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      }).catch(() => null);
      if (response?.ok) setGrowth({ ...EMPTY_GROWTH, ...(await response.json()) });
    },
    [figureId],
  );

  const revertGrowth = useCallback(
    async (entryId: string) => {
      if (!figureId) return;
      const response = await fetch(`/api/characters/${figureId}/growth/${entryId}`, { method: "DELETE" });
      if (response.ok) {
        setGrowth({ ...EMPTY_GROWTH, ...(await response.json()) });
        loadVariables();
      }
    },
    [figureId, loadVariables],
  );

  const toggleCastMember = useCallback((id: string) => {
    setCast((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
    setPlayAs((current) => (current === id ? null : current));
  }, []);

  const setMemoriesEnabled = useCallback(
    async (enabled: boolean) => {
      if (!figureId) return;
      setMemoriesEnabledState(enabled);
      await fetch(`/api/characters/${figureId}/memories/enabled`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      }).catch(() => undefined);
    },
    [figureId],
  );

  const forgetMemory = useCallback(
    async (memoryId: string) => {
      if (!figureId) return;
      const response = await fetch(`/api/characters/${figureId}/memories/${memoryId}`, { method: "DELETE" });
      if (response.ok) {
        const data = await response.json();
        setMemories(data.memories || []);
      }
    },
    [figureId],
  );

  // Distill a finished conversation into memories and growth (whichever is on).
  const rememberSession = useCallback(
    async (sessionId: string | null, messages: { role: string; text: string; speakerName?: string }[]) => {
      if (!figureId || (!memoriesEnabled && !growth.enabled)) return;
      try {
        const response = await fetch(`/api/characters/${figureId}/memories/distill`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, messages, ledger: sceneLedger, inner }),
        });
        if (response.ok) {
          const data = await response.json();
          setMemories(data.memories || []);
          if (data.growth) setGrowth({ ...EMPTY_GROWTH, ...data.growth });
        }
      } catch {
        // Memory formation is best-effort.
      }
    },
    [figureId, memoriesEnabled, growth.enabled, sceneLedger, inner],
  );

  const saveScenario = useCallback(
    async (name: string, description = "") => {
      if (!figureId) return null;
      const response = await fetch(`/api/characters/${figureId}/scenarios`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          description,
          values,
          sceneNote,
          openingBeat,
          encounterMode,
          cast,
          playAs,
          visitor: visitor.name.trim() ? visitor : null,
          director,
          brief,
          innerEnabled,
          narrator,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save scenario");
      const scenario: Scenario = data.scenario;
      setScenarios((current) => {
        const rest = current.filter((entry) => entry.id !== scenario.id);
        return [...rest, scenario].sort((a, b) => a.name.localeCompare(b.name));
      });
      setActiveScenarioId(scenario.id);
      return scenario;
    },
    [figureId, values, sceneNote, openingBeat, encounterMode, cast, playAs, visitor, director, brief, innerEnabled, narrator],
  );

  const deleteScenario = useCallback(
    async (scenarioId: string) => {
      if (!figureId) return;
      await fetch(`/api/characters/${figureId}/scenarios/${scenarioId}`, { method: "DELETE" });
      setScenarios((current) => current.filter((entry) => entry.id !== scenarioId));
      setActiveScenarioId((current) => (current === scenarioId ? null : current));
    },
    [figureId],
  );

  const divergenceCount = useMemo(
    () => Object.keys(values).length + (sceneNote.trim() ? 1 : 0),
    [values, sceneNote],
  );

  const scenario = useMemo(
    () => ({ values, sceneNote, openingBeat, encounterMode, sceneLedger, cast, playAs, director, visitor: visitor.name.trim() ? visitor : null, inner, innerEnabled, narrator, brief }),
    [values, sceneNote, openingBeat, encounterMode, sceneLedger, cast, playAs, director, visitor, inner, innerEnabled, narrator, brief],
  );

  return {
    variables,
    values,
    setValue,
    sceneNote,
    setSceneNote,
    openingBeat,
    setOpeningBeat,
    scenarios,
    activeScenarioId,
    scenario,
    divergenceCount,
    resetToCanon,
    loadScenario,
    hydrate,
    saveScenario,
    deleteScenario,
    encounterMode,
    setEncounterMode,
    narrator,
    setNarrator,
    sceneLedger,
    setSceneLedger,
    memoriesEnabled,
    setMemoriesEnabled,
    memories,
    forgetMemory,
    rememberSession,
    cast,
    toggleCastMember,
    playAs,
    setPlayAs,
    director,
    setDirector,
    visitor,
    setVisitor,
    inner,
    setInner,
    innerEnabled,
    setInnerEnabled,
    setInnerAxis,
    resetInner,
    growth,
    setGrowthEnabled,
    revertGrowth,
    recalled,
    noteRecalled,
    brief,
    setBrief,
    draftBrief,
    briefDrafting,
  };
}
