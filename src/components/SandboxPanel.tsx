import { useEffect, useState } from "react";
import type { CharacterMemory, EncounterMode, GrowthView } from "../hooks/useSandbox";
import type { BriefCharacter, DirectorConfig, InnerState, RecalledItem, SceneBrief, SceneLedger, VisitorIdentity } from "../hooks/useStreamingChat";
import { EMPTY_BRIEF_CHARACTER, briefIsEmpty } from "../hooks/useStreamingChat";

const EMPTY_BRIEF: SceneBrief = { premise: "", moment: "", stakes: "", opening: { kind: "visitor", speaker: "", text: "" }, characters: {} };

const MOOD_AXES: { id: keyof InnerState["mood"]; label: string }[] = [
  { id: "anger", label: "Anger" },
  { id: "fear", label: "Fear" },
  { id: "sorrow", label: "Sorrow" },
  { id: "joy", label: "Joy" },
  { id: "shame", label: "Shame" },
  { id: "desire", label: "Desire" },
];
const RELATION_AXES: { id: "trust" | "affection" | "fear" | "resentment"; label: string }[] = [
  { id: "trust", label: "Trust" },
  { id: "affection", label: "Affection" },
  { id: "fear", label: "Fear of you" },
  { id: "resentment", label: "Resentment" },
];
const TRAIT_LABELS: Record<string, string> = {
  fear: "Fear", aggression: "Aggression", libido: "Libido", naivete: "Naïveté", intelligence: "Acuity",
  warmth: "Warmth", impulsivity: "Impulsivity", pride: "Pride", humor: "Humor", remorse: "Remorse",
};
const AMENDMENT_LABELS: Record<string, string> = { fear: "Now fears", value: "Now values", drive: "Now driven by", stance: "Now believes", moralLine: "A line" };
import type { FigureManifest, RealityVariable, Scenario, ScenarioValues, VariableCategory, NarratorMode } from "../types";

interface PsycheGuidance {
  name: string;
  core?: string;
  underThreat?: string;
  underKindness?: string;
  drives?: string[];
  fears?: string[];
  moralLines?: string[];
  tells?: string[];
  strangers?: string;
}

const CATEGORY_LABELS: Record<VariableCategory, string> = {
  world: "World",
  life: "Life events",
  memory: "Memory & knowledge",
  people: "People",
  temperament: "Temperament dials",
  scene: "The scene",
};

const CATEGORY_ORDER: VariableCategory[] = ["world", "life", "people", "memory", "temperament", "scene"];

interface SandboxPanelProps {
  figureName: string;
  variables: RealityVariable[];
  values: ScenarioValues;
  sceneNote: string;
  divergenceCount: number;
  sessionStarted: boolean;
  scenarios: Scenario[];
  activeScenarioId: string | null;
  onChange: (id: string, value: unknown) => void;
  onSceneNoteChange: (note: string) => void;
  onReset: () => void;
  onLoadScenario: (scenario: Scenario) => void;
  onSaveScenario: (name: string) => Promise<void>;
  onDeleteScenario: (id: string) => void;
  onRestart: () => void;
  onClose: () => void;
  encounterMode: EncounterMode;
  onEncounterModeChange: (mode: EncounterMode) => void;
  sceneLedger: SceneLedger | null;
  memoriesEnabled: boolean;
  onMemoriesEnabledChange: (enabled: boolean) => void;
  memories: CharacterMemory[];
  onForgetMemory: (id: string) => void;
  figureId: string;
  allFigures: FigureManifest[];
  cast: string[];
  onToggleCastMember: (id: string) => void;
  playAs: string | null;
  onPlayAsChange: (id: string | null) => void;
  director: DirectorConfig;
  onDirectorChange: (config: DirectorConfig) => void;
  visitor: VisitorIdentity;
  onVisitorChange: (visitor: VisitorIdentity) => void;
  inner: Record<string, InnerState>;
  innerEnabled: boolean;
  narrator: NarratorMode;
  onNarratorChange: (mode: NarratorMode) => void;
  onInnerEnabledChange: (enabled: boolean) => void;
  onInnerAxisChange: (characterId: string, kind: "mood" | "relation" | "patience", target: string | null, axis: string, value: number) => void;
  onResetInner: (characterId?: string) => void;
  growth: GrowthView;
  onGrowthEnabledChange: (enabled: boolean) => void;
  onRevertGrowth: (entryId: string) => void;
  recalled: Record<string, RecalledItem[]>;
  brief: SceneBrief | null;
  onBriefChange: (brief: SceneBrief | null) => void;
  onDraftBrief: (premise: string) => Promise<void>;
  briefDrafting: boolean;
}

const RECALLED_LABELS: Record<RecalledItem["kind"], string> = { world: "world", story: "story", evidence: "text", memory: "memory" };

export function SandboxPanel(props: SandboxPanelProps) {
  const {
    figureId,
    allFigures,
    cast,
    onToggleCastMember,
    playAs,
    onPlayAsChange,
    director,
    onDirectorChange,
    visitor,
    onVisitorChange,
    inner,
    innerEnabled,
    narrator,
    onNarratorChange,
    onInnerEnabledChange,
    onInnerAxisChange,
    onResetInner,
    growth,
    onGrowthEnabledChange,
    onRevertGrowth,
    recalled,
    brief,
    onBriefChange,
    onDraftBrief,
    briefDrafting,
    encounterMode,
    onEncounterModeChange,
    sceneLedger,
    memoriesEnabled,
    onMemoriesEnabledChange,
    memories,
    onForgetMemory,
    figureName,
    variables,
    values,
    sceneNote,
    divergenceCount,
    sessionStarted,
    scenarios,
    activeScenarioId,
    onChange,
    onSceneNoteChange,
    onReset,
    onLoadScenario,
    onSaveScenario,
    onDeleteScenario,
    onRestart,
    onClose,
  } = props;

  const [saveName, setSaveName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [memoriesOpen, setMemoriesOpen] = useState(false);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [guidance, setGuidance] = useState<PsycheGuidance | null>(null);
  const [guidanceOpen, setGuidanceOpen] = useState(true);
  const [innerOpen, setInnerOpen] = useState(true);
  const [innerEditing, setInnerEditing] = useState<string | null>(null);
  const [growthOpen, setGrowthOpen] = useState(false);
  const [recalledOpen, setRecalledOpen] = useState(false);
  const recalledIds = Object.keys(recalled).filter((id) => recalled[id]?.length);
  const [briefOpen, setBriefOpen] = useState(true);
  const [briefCharOpen, setBriefCharOpen] = useState<string | null>(null);
  const [premiseDraft, setPremiseDraft] = useState("");
  const briefValue = brief || EMPTY_BRIEF;
  const updateBrief = (patch: Partial<SceneBrief>) => onBriefChange({ ...briefValue, ...patch });
  const updateBriefCharacter = (id: string, patch: Partial<BriefCharacter>) =>
    onBriefChange({ ...briefValue, characters: { ...briefValue.characters, [id]: { ...(briefValue.characters[id] || EMPTY_BRIEF_CHARACTER), ...patch } } });
  useEffect(() => {
    // A drafted brief replaces the premise the operator typed.
    if (brief?.premise && premiseDraft && brief.premise !== premiseDraft) setPremiseDraft("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brief?.premise]);

  const others = allFigures.filter((figure) => figure.id !== figureId && figure.availability === "available");
  const presentIds = [figureId, ...cast];
  const nameOf = (id: string) => allFigures.find((figure) => figure.id === id)?.shortName || allFigures.find((figure) => figure.id === id)?.displayName || id;
  const innerIds = Object.keys(inner).filter((id) => presentIds.includes(id) && id !== playAs);
  const growthCount = growth.traitEntries.length + growth.amendments.length;

  useEffect(() => {
    if (!playAs) {
      setGuidance(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/characters/${playAs}/psyche`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const p = data.psyche || {};
        setGuidance({
          name: data.shortName || data.name || playAs,
          core: p.temperament?.core,
          underThreat: p.temperament?.underThreat,
          underKindness: p.temperament?.underKindness,
          drives: p.drives,
          fears: p.fears,
          moralLines: p.moralLines,
          tells: p.body?.tells,
          strangers: p.stances?.strangers,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [playAs]);

  const ledgerHasContent =
    Boolean(sceneLedger) &&
    Boolean(
      sceneLedger?.location ||
        sceneLedger?.characterState ||
        sceneLedger?.events?.length ||
        sceneLedger?.learned?.length ||
        sceneLedger?.feelingTowardVisitor,
    );

  const grouped = CATEGORY_ORDER.map((category) => ({
    category,
    items: variables.filter((variable) => variable.category === category),
  })).filter((group) => group.items.length > 0);

  const lockedNow = (variable: RealityVariable) =>
    sessionStarted && variable.mutability === "locked";

  const anyLockedChanges = sessionStarted &&
    variables.some((v) => v.mutability === "locked" && Object.hasOwn(values, v.id));

  const handleSave = async () => {
    const name = saveName.trim();
    if (!name) return;
    setSaving(true);
    try {
      await onSaveScenario(name);
      setSaveName("");
      setSaveOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <aside className="sandbox-panel" aria-label="Reality sandbox">
      <header className="sandbox-header">
        <div>
          <p className="sandbox-eyebrow">Reality</p>
          <h2>{divergenceCount === 0 ? "As written" : `${divergenceCount} divergence${divergenceCount === 1 ? "" : "s"}`}</h2>
        </div>
        <button className="close-button" onClick={onClose} aria-label="Close sandbox panel">×</button>
      </header>

      {scenarios.length > 0 && (
        <div className="sandbox-scenarios">
          <label className="sandbox-field-label" htmlFor="scenario-select">Scenario</label>
          <div className="sandbox-scenario-row">
            <select
              id="scenario-select"
              value={activeScenarioId || ""}
              disabled={sessionStarted}
              onChange={(event) => {
                const scenario = scenarios.find((entry) => entry.id === event.target.value);
                if (scenario) onLoadScenario(scenario);
              }}
            >
              <option value="">As written / custom</option>
              {scenarios.map((scenario) => (
                <option key={scenario.id} value={scenario.id}>{scenario.name}</option>
              ))}
            </select>
            {activeScenarioId && !sessionStarted && (
              <button
                className="sandbox-mini-button"
                onClick={() => onDeleteScenario(activeScenarioId)}
                title="Delete this scenario"
              >Delete</button>
            )}
          </div>
        </div>
      )}

      {sessionStarted && (
        <p className="sandbox-note">
          The encounter has begun: history and identity are now fixed. Scene settings marked ↺ stay live.
        </p>
      )}

      <div className="sandbox-groups">
        <section className="sandbox-group sandbox-encounter">
          <h3>Encounter</h3>

          <div className="sandbox-variable" title="Testimony: the literary interview — the character tells their story and you listen and question. Living scene: you are physically present in their world; they have a body, react to touch and action, meet things outside the book, and change.">
            <span className="sandbox-variable-label">
              Mode
              {encounterMode === "scene" && <i className="sandbox-dot" />}
              <em className="sandbox-live-mark" title="Adjustable mid-conversation">↺</em>
            </span>
            <div className="sandbox-segments" role="radiogroup" aria-label="Encounter mode">
              <button className={encounterMode === "testimony" ? "active" : ""} onClick={() => onEncounterModeChange("testimony")}>
                Testimony
              </button>
              <button className={encounterMode === "scene" ? "active" : ""} onClick={() => onEncounterModeChange("scene")}>
                Living scene
              </button>
            </div>
            <p className="sandbox-help">
              {encounterMode === "scene"
                ? `You are in the room with ${figureName}. Write what you say — and what you do in *asterisks*. They can act, be touched or struck, meet the unfamiliar, and change their mind. The story is their past, not their cage.`
                : `${figureName} tells their story; you listen, press, and question. Switch to Living scene to step into the world with them.`}
            </p>
          </div>

          {encounterMode === "scene" && (
            <div className={`sandbox-variable ${sessionStarted ? "locked" : ""}`} title="Who is in the scene. Any character from the library can be present — from the same book or another. Fixed once the encounter begins.">
              <span className="sandbox-variable-label">Cast{cast.length > 0 && <i className="sandbox-dot" />}</span>
              <div className="sandbox-cast">
                <span className="sandbox-cast-chip fixed">{allFigures.find((figure) => figure.id === figureId)?.shortName || figureId}</span>
                {others.map((figure) => {
                  const present = cast.includes(figure.id);
                  return (
                    <button
                      key={figure.id}
                      className={`sandbox-cast-chip ${present ? "present" : ""}`}
                      disabled={sessionStarted || (!present && cast.length >= 3)}
                      onClick={() => onToggleCastMember(figure.id)}
                      title={figure.source}
                    >
                      {present ? "✓ " : "+ "}{figure.shortName}
                    </button>
                  );
                })}
              </div>
              {others.length === 0 && <p className="sandbox-help">Create more characters to build a cast.</p>}

              <span className="sandbox-variable-label" style={{ marginTop: 10 }}>You play as</span>
              <select
                value={playAs || ""}
                disabled={sessionStarted}
                onChange={(event) => onPlayAsChange(event.target.value || null)}
              >
                <option value="">Yourself — a visitor in the scene</option>
                {presentIds.map((id) => {
                  const figure = allFigures.find((entry) => entry.id === id);
                  return (
                    <option key={id} value={id} disabled={presentIds.length === 1}>
                      {figure?.shortName || id}
                    </option>
                  );
                })}
              </select>
              {presentIds.length === 1 && (
                <p className="sandbox-help">Add someone to the cast to play as a character — the others must have someone to answer.</p>
              )}
              {!playAs && (
                <div className="sandbox-visitor">
                  <span className="sandbox-variable-label" style={{ marginTop: 10 }}>Who you are in the scene</span>
                  <input
                    value={visitor.name}
                    placeholder="Name or role — e.g. Doctor Freeman (blank = an unnamed visitor)"
                    onChange={(event) => onVisitorChange({ ...visitor, name: event.target.value })}
                  />
                  <input
                    value={visitor.description}
                    placeholder="One line the characters know about you — e.g. the physician in charge; the nurse takes his instructions"
                    onChange={(event) => onVisitorChange({ ...visitor, description: event.target.value })}
                  />
                  <p className="sandbox-help">Without this, the characters see you only as "Visitor" — a stranger with no standing. Name yourself and they know who is speaking and what your word carries.</p>
                </div>
              )}
              {playAs && guidance && (
                <div className="sandbox-disclosure">
                  <button className="sandbox-disclosure-toggle" onClick={() => setGuidanceOpen((current) => !current)}>
                    {guidanceOpen ? "▾" : "▸"} Playing {guidance.name} — who they are
                  </button>
                  {guidanceOpen && (
                    <dl className="sandbox-ledger sandbox-guidance">
                      {guidance.core && <><dt>Nature</dt><dd>{guidance.core}</dd></>}
                      {guidance.strangers && <><dt>Toward others</dt><dd>{guidance.strangers}</dd></>}
                      {guidance.underThreat && <><dt>Threatened</dt><dd>{guidance.underThreat}</dd></>}
                      {guidance.underKindness && <><dt>Kindness</dt><dd>{guidance.underKindness}</dd></>}
                      {guidance.drives?.length ? <><dt>Wants</dt><dd>{guidance.drives.join(" · ")}</dd></> : null}
                      {guidance.fears?.length ? <><dt>Fears</dt><dd>{guidance.fears.join(" · ")}</dd></> : null}
                      {guidance.moralLines?.length ? <><dt>Won't</dt><dd>{guidance.moralLines.join(" · ")}</dd></> : null}
                      {guidance.tells?.length ? <><dt>Tells</dt><dd>{guidance.tells.join(" · ")}</dd></> : null}
                    </dl>
                  )}
                  <p className="sandbox-help">This is who the others see when you act. Follow it or defy it — the choice is yours; the mask is theirs.</p>
                </div>
              )}
            </div>
          )}

          {encounterMode === "scene" && (
            <div className={`sandbox-variable sandbox-brief ${sessionStarted ? "locked" : ""}`} title="The situation as the scene opens: what has just happened, what each character is doing, knows, wants, and feels, and how it opens. Seeds the ledger and everyone's mood and intention on round one. Fixed once the encounter begins.">
              <span className="sandbox-variable-label">
                Scene brief{!briefIsEmpty(brief) && <i className="sandbox-dot" />}
                <button className="sandbox-link" onClick={() => setBriefOpen((current) => !current)}>{briefOpen ? "hide" : "show"}</button>
              </span>
              {briefOpen && (
                <div className="sandbox-brief-body">
                  <textarea
                    rows={3}
                    value={premiseDraft || briefValue.premise}
                    disabled={sessionStarted}
                    placeholder="What has led to this moment? e.g. Victor was pulled half-frozen from the ice this morning; Walton has sat with him an hour; he has just woken and does not yet know where he is."
                    onChange={(event) => setPremiseDraft(event.target.value)}
                    onBlur={() => {
                      if (premiseDraft) updateBrief({ premise: premiseDraft });
                    }}
                  />
                  <div className="sandbox-brief-actions">
                    <button
                      className="sandbox-forget-all"
                      disabled={sessionStarted || briefDrafting || !(premiseDraft || briefValue.premise).trim()}
                      onClick={() => void onDraftBrief(premiseDraft || briefValue.premise)}
                    >
                      {briefDrafting ? "Drafting…" : "Draft the scene from this premise"}
                    </button>
                    {!briefIsEmpty(brief) && (
                      <button className="sandbox-forget-all" disabled={sessionStarted} onClick={() => { onBriefChange(null); setPremiseDraft(""); }}>Clear</button>
                    )}
                  </div>
                  <input value={briefValue.moment} disabled={sessionStarted} placeholder="As the scene opens… (the instant the curtain rises)" onChange={(event) => updateBrief({ moment: event.target.value })} />
                  <input value={briefValue.stakes} disabled={sessionStarted} placeholder="What this scene is about / what could change" onChange={(event) => updateBrief({ stakes: event.target.value })} />
                  <div className="sandbox-brief-opening">
                    <select value={briefValue.opening.kind} disabled={sessionStarted} onChange={(event) => updateBrief({ opening: { ...briefValue.opening, kind: event.target.value as SceneBrief["opening"]["kind"] } })}>
                      <option value="visitor">You speak or act first</option>
                      <option value="character">A character opens</option>
                      <option value="stage">Opens on a stage note</option>
                    </select>
                    {briefValue.opening.kind === "character" && (
                      <select value={briefValue.opening.speaker} disabled={sessionStarted} onChange={(event) => updateBrief({ opening: { ...briefValue.opening, speaker: event.target.value } })}>
                        <option value="">{figureName}</option>
                        {presentIds.filter((id) => id !== playAs).map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
                      </select>
                    )}
                  </div>
                  {briefValue.opening.kind !== "visitor" && (
                    <input
                      value={briefValue.opening.text}
                      disabled={sessionStarted}
                      placeholder={briefValue.opening.kind === "stage" ? "The stage note the scene opens on — e.g. The door bangs in the wind. Neither of you has spoken for a minute." : "A private note on their first beat — e.g. She looks up from the fire and does not recognize him at first."}
                      onChange={(event) => updateBrief({ opening: { ...briefValue.opening, text: event.target.value } })}
                    />
                  )}
                  {presentIds.map((id) => {
                    const entry = briefValue.characters[id] || EMPTY_BRIEF_CHARACTER;
                    const othersHere = [
                      ...(!playAs && !presentIds.includes(id) ? [] : []),
                      ...(playAs && id !== playAs ? [nameOf(playAs)] : !playAs ? [visitor.name.trim() || "the visitor"] : []),
                      ...presentIds.filter((other) => other !== id && other !== playAs).map((other) => nameOf(other)),
                    ];
                    const open = briefCharOpen === id;
                    const filled = Object.values(entry).some((v) => (typeof v === "string" ? v.trim() : Object.keys(v).length));
                    return (
                      <div key={id} className="sandbox-brief-char">
                        <button className="sandbox-disclosure-toggle" onClick={() => setBriefCharOpen(open ? null : id)}>
                          {open ? "▾" : "▸"} {nameOf(id)}{id === playAs ? " (you)" : ""}{filled ? " ·" : ""}
                        </button>
                        {open && (
                          <div className="sandbox-brief-fields">
                            <input value={entry.where} disabled={sessionStarted} placeholder="Where they are" onChange={(event) => updateBriefCharacter(id, { where: event.target.value })} />
                            <input value={entry.doing} disabled={sessionStarted} placeholder="What they are doing as it opens" onChange={(event) => updateBriefCharacter(id, { doing: event.target.value })} />
                            <input value={entry.knows} disabled={sessionStarted} placeholder="What they know going in (and don't)" onChange={(event) => updateBriefCharacter(id, { knows: event.target.value })} />
                            <input value={entry.wants} disabled={sessionStarted} placeholder="What they want as it begins" onChange={(event) => updateBriefCharacter(id, { wants: event.target.value })} />
                            <input value={entry.feels} disabled={sessionStarted} placeholder="How they feel as it begins" onChange={(event) => updateBriefCharacter(id, { feels: event.target.value })} />
                            {id !== playAs && <input value={entry.secret} disabled={sessionStarted} placeholder="A secret they hold in this scene (enforced as a boundary)" onChange={(event) => updateBriefCharacter(id, { secret: event.target.value })} />}
                            {othersHere.map((name) => (
                              <input
                                key={name}
                                value={entry.toward[name] || ""}
                                disabled={sessionStarted}
                                placeholder={`Toward ${name}…`}
                                onChange={(event) => {
                                  const toward = { ...entry.toward };
                                  if (event.target.value) toward[name] = event.target.value;
                                  else delete toward[name];
                                  updateBriefCharacter(id, { toward });
                                }}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <p className="sandbox-help">Write the premise and let the utility model draft the rest, or fill it by hand. Save the whole stage as a scenario to re-enter it later.</p>
                </div>
              )}
            </div>
          )}

          <div className="sandbox-variable" title="The director shapes each round: a private note to every reacting character serving your story direction, and - with review on - a check that no line uses knowledge it must not have, retaking it if so.">
            <span className="sandbox-variable-label">
              Director
              {(director.direction.trim() || Object.values(director.secrets).some((v) => v.trim())) && <i className="sandbox-dot" />}
              <em className="sandbox-live-mark" title="Adjustable mid-conversation">↺</em>
            </span>
            <textarea
              rows={2}
              value={director.direction}
              placeholder="Where should the story go? e.g. Steer toward the confession; keep the tone cold; let the visitor earn nothing easily."
              onChange={(event) => onDirectorChange({ ...director, direction: event.target.value })}
            />
            {presentIds
              .filter((id) => id !== playAs)
              .map((id) => {
                const figure = allFigures.find((entry) => entry.id === id);
                return (
                  <label key={id} className="sandbox-secret">
                    <span>{figure?.shortName || id} must not know / must not reveal</span>
                    <input
                      value={director.secrets[id] || ""}
                      placeholder="e.g. that the visitor is Walton's sister; the process of animation"
                      onChange={(event) => onDirectorChange({ ...director, secrets: { ...director.secrets, [id]: event.target.value } })}
                    />
                  </label>
                );
              })}
            <div className="sandbox-toggle-row" style={{ marginTop: 6 }}>
              <span className="sandbox-help" style={{ margin: 0 }}>Review each line and retake if it breaks a boundary</span>
              <button
                role="switch"
                aria-checked={director.review}
                className={`sandbox-toggle ${director.review ? "on" : ""}`}
                onClick={() => onDirectorChange({ ...director, review: !director.review })}
              >
                <i />
              </button>
            </div>
            <div className="sandbox-toggle-row" style={{ marginTop: 6 }}>
              <span className="sandbox-help" style={{ margin: 0 }}>Final cut — after the round, trim and interleave the lines (never rewrite)</span>
              <button
                role="switch"
                aria-checked={director.finalCut ?? cast.length > 0}
                className={`sandbox-toggle ${(director.finalCut ?? cast.length > 0) ? "on" : ""}`}
                onClick={() => onDirectorChange({ ...director, finalCut: !(director.finalCut ?? cast.length > 0) })}
              >
                <i />
              </button>
            </div>
            <p className="sandbox-help">Director notes appear in the transcript as muted lines only you can see. Review adds one small model call per line, and a retake when needed. The final cut adds one call per round; on by default when more than one character is in the scene.</p>
          </div>

          {encounterMode === "scene" && (
            <div className="sandbox-variable">
              <span className="sandbox-variable-label">
                The stage
                <em className="sandbox-live-mark" title="Adjustable mid-conversation">↺</em>
              </span>
              <div className="sandbox-segments" role="radiogroup" aria-label="Narrator">
                <button className={narrator === "off" ? "active" : ""} onClick={() => onNarratorChange("off")}>Off</button>
                <button className={narrator === "sparse" ? "active" : ""} onClick={() => onNarratorChange("sparse")}>Sparse</button>
                <button className={narrator === "always" ? "active" : ""} onClick={() => onNarratorChange("always")}>Every round</button>
              </div>
              <p className="sandbox-help">A narrator who sees the room, never the minds: the light, the weather, a sound, where a body ended up, what a silence feels like. Sparse speaks only when a beat passes in silence or something went undescribed. The characters hear it.</p>
            </div>
          )}

          <div className="sandbox-variable sandbox-toggle-row" title="When on, each conversation is distilled into a few memories the character keeps between visits. Stored as plain JSON in data/memories/.">
            <span className="sandbox-variable-label">Remembers past encounters</span>
            <button
              role="switch"
              aria-checked={memoriesEnabled}
              className={`sandbox-toggle ${memoriesEnabled ? "on" : ""}`}
              onClick={() => onMemoriesEnabledChange(!memoriesEnabled)}
            >
              <i />
            </button>
          </div>

          {memories.length > 0 && (
            <div className="sandbox-disclosure">
              <button className="sandbox-disclosure-toggle" onClick={() => setMemoriesOpen((current) => !current)}>
                {memoriesOpen ? "▾" : "▸"} {memories.length} memor{memories.length === 1 ? "y" : "ies"} of you
              </button>
              {memoriesOpen && (
                <ul className="sandbox-memories">
                  {memories.map((memory) => (
                    <li key={memory.id}>
                      <span className="sandbox-memory-when">{memory.when}</span>
                      <span>{memory.summary}</span>
                      {memory.feeling && <em> — {memory.feeling}</em>}
                      <button className="sandbox-forget" onClick={() => onForgetMemory(memory.id)} title="Forget this">×</button>
                    </li>
                  ))}
                  <li>
                    <button className="sandbox-forget-all" onClick={() => onForgetMemory("__all__")}>Forget everything</button>
                  </li>
                </ul>
              )}
            </div>
          )}

          <div className="sandbox-variable sandbox-toggle-row" title="When on, a small step before each round chooses what each character wants next and moves their mood and their feeling toward you. Persists between visits for characters who remember.">
            <span className="sandbox-variable-label">Inner life (mood, intention, feeling toward you)</span>
            <button
              role="switch"
              aria-checked={innerEnabled}
              className={`sandbox-toggle ${innerEnabled ? "on" : ""}`}
              onClick={() => onInnerEnabledChange(!innerEnabled)}
            >
              <i />
            </button>
          </div>

          {innerEnabled && innerIds.length > 0 && (
            <div className="sandbox-disclosure">
              <button className="sandbox-disclosure-toggle" onClick={() => setInnerOpen((current) => !current)}>
                {innerOpen ? "▾" : "▸"} Inside them right now
              </button>
              {innerOpen && (
                <div className="sandbox-inner">
                  {innerIds.map((id) => {
                    const state = inner[id];
                    const relations = Object.entries(state.relationships);
                    const editing = innerEditing === id;
                    return (
                      <div key={id} className="sandbox-inner-figure">
                        <div className="sandbox-inner-head">
                          <strong>{nameOf(id)}</strong>
                          <span>
                            <button className="sandbox-link" onClick={() => setInnerEditing(editing ? null : id)}>{editing ? "done" : "adjust"}</button>
                            <button className="sandbox-link" onClick={() => onResetInner(id)} title="Forget this mood; start from their baseline next round">reset</button>
                          </span>
                        </div>
                        {state.intention && (
                          <p className="sandbox-inner-intention">
                            <em>After:</em> {state.intention}
                            {state.tactic ? <span> — {state.tactic}</span> : null}
                          </p>
                        )}
                        {state.belief && (
                          <p className="sandbox-inner-intention">
                            <em>Believes:</em> {state.belief}
                          </p>
                        )}
                        <div className="sandbox-inner-bars">
                          {typeof state.patience === "number" && (() => {
                            const value = state.patience;
                            const delta = state.lastPatienceDelta ?? 0;
                            return editing ? (
                              <label key="patience" className="sandbox-inner-edit">
                                <span>Patience <b>{value}</b></span>
                                <input type="range" min={0} max={100} step={5} value={value} onChange={(event) => onInnerAxisChange(id, "patience", null, "patience", Number(event.target.value))} />
                              </label>
                            ) : (
                              <div key="patience" className={`sandbox-inner-bar sandbox-inner-patience ${value <= 25 ? "spent" : ""}`} title={`Patience ${value}${delta ? ` (${delta > 0 ? "+" : ""}${delta} this round)` : ""} — a fast stock: repetition, interruption, and being ignored spend it; being heard restores it. When it is gone they refuse, snap, go quiet, or cut in.`}>
                                <span className="sandbox-inner-bar-label">Patience</span>
                                <span className="sandbox-inner-bar-track"><i style={{ width: `${value}%` }} /></span>
                                <span className={`sandbox-inner-bar-delta ${delta > 0 ? "up" : delta < 0 ? "down" : ""}`}>{delta > 0 ? `+${delta}` : delta < 0 ? delta : ""}</span>
                              </div>
                            );
                          })()}
                          {MOOD_AXES.map((axis) => {
                            const value = state.mood[axis.id] ?? 0;
                            const delta = state.lastMoodDelta?.[axis.id] ?? 0;
                            return editing ? (
                              <label key={axis.id} className="sandbox-inner-edit">
                                <span>{axis.label} <b>{value}</b></span>
                                <input type="range" min={0} max={100} step={5} value={value} onChange={(event) => onInnerAxisChange(id, "mood", null, axis.id, Number(event.target.value))} />
                              </label>
                            ) : (
                              <div key={axis.id} className="sandbox-inner-bar" title={`${axis.label} ${value}${delta ? ` (${delta > 0 ? "+" : ""}${delta} this round)` : ""}`}>
                                <span className="sandbox-inner-bar-label">{axis.label}</span>
                                <span className="sandbox-inner-bar-track"><i style={{ width: `${value}%` }} /></span>
                                <span className={`sandbox-inner-bar-delta ${delta > 0 ? "up" : delta < 0 ? "down" : ""}`}>{delta > 0 ? `+${delta}` : delta < 0 ? delta : ""}</span>
                              </div>
                            );
                          })}
                        </div>
                        {relations.map(([relTarget, rel]) => (
                          <div key={relTarget} className="sandbox-inner-bars sandbox-inner-relation">
                            <span className="sandbox-inner-bar-caption">Toward {relTarget}</span>
                            {RELATION_AXES.map((axis) => {
                              const value = rel[axis.id] ?? 0;
                              const delta = rel.lastDelta?.[axis.id] ?? 0;
                              return editing ? (
                                <label key={axis.id} className="sandbox-inner-edit">
                                  <span>{axis.label} <b>{value}</b></span>
                                  <input type="range" min={0} max={100} step={5} value={value} onChange={(event) => onInnerAxisChange(id, "relation", relTarget, axis.id, Number(event.target.value))} />
                                </label>
                              ) : (
                                <div key={axis.id} className="sandbox-inner-bar" title={`${axis.label} ${value}${delta ? ` (${delta > 0 ? "+" : ""}${delta} this round)` : ""}`}>
                                  <span className="sandbox-inner-bar-label">{axis.label}</span>
                                  <span className="sandbox-inner-bar-track"><i style={{ width: `${value}%` }} /></span>
                                  <span className={`sandbox-inner-bar-delta ${delta > 0 ? "up" : delta < 0 ? "down" : ""}`}>{delta > 0 ? `+${delta}` : delta < 0 ? delta : ""}</span>
                                </div>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {recalledIds.length > 0 && (
            <div className="sandbox-disclosure">
              <button className="sandbox-disclosure-toggle" onClick={() => setRecalledOpen((current) => !current)}>
                {recalledOpen ? "▾" : "▸"} What came to mind last round
              </button>
              {recalledOpen && (
                <div className="sandbox-recalled">
                  {recalledIds.map((id) => (
                    <div key={id}>
                      {recalledIds.length > 1 && <strong>{nameOf(id)}</strong>}
                      <ul>
                        {recalled[id].map((item) => (
                          <li key={`${item.kind}:${item.id}`} title={`similarity ${item.score}`}>
                            <span className="sandbox-recalled-kind">{RECALLED_LABELS[item.kind] || item.kind}</span> {item.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                  <p className="sandbox-help">Retrieved by meaning from the character's world, story, text evidence, and older memories — the top few that fit what was just said and what they're after.</p>
                </div>
              )}
            </div>
          )}

          <div className="sandbox-variable sandbox-toggle-row" title="When on, each finished conversation may leave small, capped changes to the character's temperament, fears, values, and even the lines they will not cross — each with its reason, each revertible. Stored in data/drift/.">
            <span className="sandbox-variable-label">Grows from what happens</span>
            <button
              role="switch"
              aria-checked={growth.enabled}
              className={`sandbox-toggle ${growth.enabled ? "on" : ""}`}
              onClick={() => onGrowthEnabledChange(!growth.enabled)}
            >
              <i />
            </button>
          </div>

          {growthCount > 0 && (
            <div className="sandbox-disclosure">
              <button className="sandbox-disclosure-toggle" onClick={() => setGrowthOpen((current) => !current)}>
                {growthOpen ? "▾" : "▸"} How {figureName} has changed ({growthCount})
              </button>
              {growthOpen && (
                <ul className="sandbox-memories sandbox-growth">
                  {growth.traitEntries.map((entry) => (
                    <li key={entry.id}>
                      <span className="sandbox-memory-when">{new Date(entry.at).toLocaleDateString()}</span>
                      <span><b>{TRAIT_LABELS[entry.trait] || entry.trait} {entry.delta > 0 ? "+" : ""}{entry.delta}</b>{entry.reason ? ` — ${entry.reason}` : ""}</span>
                      <button className="sandbox-forget" onClick={() => onRevertGrowth(entry.id)} title="Revert this change">×</button>
                    </li>
                  ))}
                  {growth.amendments.map((entry) => (
                    <li key={entry.id}>
                      <span className="sandbox-memory-when">{new Date(entry.at).toLocaleDateString()}</span>
                      <span><b>{AMENDMENT_LABELS[entry.kind] || entry.kind}:</b> {entry.text}{entry.reason ? <em> — {entry.reason}</em> : null}</span>
                      <button className="sandbox-forget" onClick={() => onRevertGrowth(entry.id)} title="Revert this change">×</button>
                    </li>
                  ))}
                  <li>
                    <button className="sandbox-forget-all" onClick={() => onRevertGrowth("__all__")}>Revert all growth</button>
                  </li>
                </ul>
              )}
            </div>
          )}

          {encounterMode === "scene" && ledgerHasContent && sceneLedger && (
            <div className="sandbox-disclosure">
              <button className="sandbox-disclosure-toggle" onClick={() => setLedgerOpen((current) => !current)}>
                {ledgerOpen ? "▾" : "▸"} The scene so far
              </button>
              {ledgerOpen && (
                <dl className="sandbox-ledger">
                  {sceneLedger.location && <><dt>Where</dt><dd>{sceneLedger.location}</dd></>}
                  {sceneLedger.characterState && <><dt>{figureName}</dt><dd>{sceneLedger.characterState}</dd></>}
                  {sceneLedger.visitorState && <><dt>You</dt><dd>{sceneLedger.visitorState}</dd></>}
                  {sceneLedger.events?.length ? <><dt>Happened</dt><dd>{sceneLedger.events.join(" · ")}</dd></> : null}
                  {sceneLedger.learned?.length ? <><dt>Learned</dt><dd>{sceneLedger.learned.join(" · ")}</dd></> : null}
                  {sceneLedger.feelingTowardVisitor && <><dt>Feels</dt><dd>{sceneLedger.feelingTowardVisitor}</dd></>}
                  {sceneLedger.openThreads?.length ? <><dt>Open</dt><dd>{sceneLedger.openThreads.join(" · ")}</dd></> : null}
                </dl>
              )}
            </div>
          )}
        </section>

        {grouped.map(({ category, items }) => {
          const changed = items.filter((variable) => Object.hasOwn(values, variable.id)).length;
          return (
            <section key={category} className="sandbox-group">
              <h3>
                {CATEGORY_LABELS[category]}
                {changed > 0 && <span className="sandbox-changed-count">{changed}</span>}
              </h3>
              {items.map((variable) => (
                <VariableControl
                  key={variable.id}
                  variable={variable}
                  value={Object.hasOwn(values, variable.id) ? values[variable.id] : variable.default}
                  changed={Object.hasOwn(values, variable.id)}
                  disabled={lockedNow(variable)}
                  onChange={(value) => onChange(variable.id, value)}
                />
              ))}
              {category === "scene" && (
                <label className="sandbox-variable">
                  <span className="sandbox-variable-label">
                    Scene note
                    {sceneNote.trim() && <i className="sandbox-dot" />}
                    <em className="sandbox-live-mark" title="Adjustable mid-conversation">↺</em>
                  </span>
                  <textarea
                    rows={2}
                    value={sceneNote}
                    placeholder="Anything else about the present circumstances…"
                    onChange={(event) => onSceneNoteChange(event.target.value)}
                  />
                </label>
              )}
            </section>
          );
        })}
        {grouped.length === 0 && (
          <p className="sandbox-note">This figure has no adjustable reality yet.</p>
        )}
      </div>

      <footer className="sandbox-footer">
        {anyLockedChanges && (
          <button className="sandbox-restart" onClick={onRestart}>
            Restart with this reality
          </button>
        )}
        <div className="sandbox-footer-row">
          <button className="sandbox-mini-button" onClick={onReset} disabled={divergenceCount === 0}>
            Reset to canon
          </button>
          {!saveOpen ? (
            <button
              className="sandbox-mini-button"
              onClick={() => setSaveOpen(true)}
              disabled={divergenceCount === 0}
            >
              Save scenario…
            </button>
          ) : (
            <span className="sandbox-save-row">
              <input
                value={saveName}
                placeholder="Scenario name"
                onChange={(event) => setSaveName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void handleSave();
                }}
                autoFocus
              />
              <button className="sandbox-mini-button" onClick={() => void handleSave()} disabled={saving || !saveName.trim()}>
                Save
              </button>
            </span>
          )}
        </div>
        <p className="sandbox-disclaimer">
          {figureName} lives whatever reality you set. Divergences are their lived truth, never a hypothetical.
        </p>
      </footer>
    </aside>
  );
}

function VariableControl({
  variable,
  value,
  changed,
  disabled,
  onChange,
}: {
  variable: RealityVariable;
  value: unknown;
  changed: boolean;
  disabled: boolean;
  onChange: (value: unknown) => void;
}) {
  const label = (
    <span className="sandbox-variable-label">
      {variable.label}
      {changed && <i className="sandbox-dot" />}
      {variable.mutability === "live" && <em className="sandbox-live-mark" title="Adjustable mid-conversation">↺</em>}
    </span>
  );

  switch (variable.type) {
    case "enum":
    case "era": {
      const options = variable.options || [];
      const isKnown = options.some((option) => option.value === value);
      const useSegments = options.length <= 3 && !variable.allowCustomYear;
      return (
        <div className={`sandbox-variable ${disabled ? "locked" : ""}`} title={variable.description}>
          {label}
          {useSegments ? (
            <div className="sandbox-segments" role="radiogroup" aria-label={variable.label}>
              {options.map((option) => (
                <button
                  key={option.value}
                  className={option.value === value ? "active" : ""}
                  disabled={disabled}
                  onClick={() => onChange(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          ) : (
            <select
              value={isKnown ? String(value) : "__custom__"}
              disabled={disabled}
              onChange={(event) => {
                if (event.target.value !== "__custom__") onChange(event.target.value);
              }}
            >
              {options.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
              {variable.allowCustomYear && <option value="__custom__">Custom year…</option>}
            </select>
          )}
          {variable.allowCustomYear && (
            <input
              className="sandbox-custom-year"
              placeholder="e.g. 1975"
              disabled={disabled}
              value={isKnown ? "" : String(value ?? "")}
              onChange={(event) => {
                const year = event.target.value.trim();
                onChange(year || variable.default);
              }}
            />
          )}
        </div>
      );
    }
    case "toggle":
      return (
        <div className={`sandbox-variable sandbox-toggle-row ${disabled ? "locked" : ""}`} title={variable.description}>
          {label}
          <button
            role="switch"
            aria-checked={Boolean(value)}
            className={`sandbox-toggle ${value ? "on" : ""}`}
            disabled={disabled}
            onClick={() => onChange(!value)}
          >
            <i />
          </button>
        </div>
      );
    case "slider": {
      const numeric = typeof value === "number" ? value : Number(variable.default);
      const baseline = typeof variable.baseline === "number" ? variable.baseline : Number(variable.default);
      const delta = numeric - baseline;
      const drift = typeof variable.drift === "number" ? variable.drift : 0;
      const deltaLabel = `${delta === 0 ? "at their usual pitch" : `${delta > 0 ? "+" : ""}${delta} from usual`}${drift ? ` · grown ${drift > 0 ? "+" : ""}${drift} from ${variable.authoredBaseline}` : ""}`;
      return (
        <div className={`sandbox-variable ${disabled ? "locked" : ""}`} title={variable.description}>
          <span className="sandbox-slider-head">
            {label}
            <span className={`sandbox-slider-value ${delta === 0 ? "" : "shifted"}`}>
              {numeric}
              {variable.category === "temperament" && <small> · usual {baseline} · {deltaLabel}</small>}
            </span>
          </span>
          <input
            type="range"
            min={variable.min ?? 0}
            max={variable.max ?? 100}
            step={variable.step ?? 10}
            value={numeric}
            disabled={disabled}
            onChange={(event) => onChange(Number(event.target.value))}
          />
        </div>
      );
    }
    case "text":
      return (
        <label className={`sandbox-variable ${disabled ? "locked" : ""}`} title={variable.description}>
          {label}
          <input
            value={typeof value === "string" ? value : ""}
            placeholder={variable.placeholder || ""}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
          />
        </label>
      );
    default:
      return null;
  }
}
