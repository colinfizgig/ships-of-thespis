import "dotenv/config";
import express from "express";
import path from "node:path";
import { existsSync } from "node:fs";
import { handleAttribute, handleAttributionStatus, handleGetPassage } from "./routes/attribution.js";
import { handleDeleteCharacter } from "./routes/characters.js";
import { handleSpeak, handleSpeechStatus } from "./routes/speech.js";
import { handleChat } from "./routes/chat.js";
import { installCallTee, setFlywheelEnabled } from "./lib/flywheel.js";
import { getSettings } from "./lib/settings.js";
import { handleDraftProbes, handleGetEvalRun, handleGetOwnProbes, handleListEval, handleRunEval, handleSaveOwnProbes } from "./routes/evaluate.js";
import { handleListFigures } from "./routes/figures.js";
import {
  handleDeleteMemory,
  handleDistill,
  handleGetGrowth,
  handleGetMemories,
  handleRevertGrowth,
  handleSetGrowthEnabled,
  handleSetMemoriesEnabled,
} from "./routes/memories.js";
import { handleRealtimeToken } from "./routes/realtime-token.js";
import {
  handleDeleteScenario,
  handleDraftBrief,
  handleGetPsyche,
  handleGetVariables,
  handleListScenarios,
  handleSaveScenario,
} from "./routes/scenarios.js";
import {
  handleDeleteSession,
  handleGetSession,
  handleListSessions,
  handleSaveSession,
} from "./routes/sessions.js";
import { handleGetSettings, handleUpdateSettings } from "./routes/settings.js";
import { handleGetDossier, handleSavePsyche, handleScanSources } from "./routes/sources.js";
import { handleRemoteModels, handleStatus } from "./routes/status.js";
import { handleBuildWorld, handleDeleteWorld, handleFetchWikipedia, handleGetWorld, handleListWorlds, handleSaveWorld } from "./routes/worlds.js";
import {
  handleAddEntry,
  handleBuildLifeWorld,
  handleCreateTwin,
  handleDeleteEntry,
  handleDeleteEverything,
  handleEditEntry,
  handleGetAudio,
  handleGetItems,
  handleGetSpeechstyle,
  handleGetTwin,
  handleListEntries,
  handleListTwins,
  handleRecompute,
  handleStartInterview,
  handleListInterviewSessions,
  handleGetInterviewSession,
  handleInterviewTurn,
  handleEndInterview,
  handleListLenses,
  handleSaveWave,
  handleUpdateConsent,
  handleUploadAudio,
} from "./routes/twins.js";
import {
  handleAdvancePlay,
  handleCreatePlay,
  handleGetPlay,
  handleGetScene,
  handleListPlays,
  handleResolveHold,
} from "./routes/workshop.js";
import { handleListHouse, handleRunStage } from "./routes/workshop-cycle.js";
import {
  handleCommitDraft,
  handleDeleteDraft,
  handleGetDraft,
  handleListDrafts,
  handleRunStep,
  handleSaveArtifact,
  handleStartDraft,
} from "./routes/wizard.js";

const app = express();
// Source-text scans upload whole books as JSON; everything else is small.
app.use("/api/characters/:id/sources", express.json({ limit: "40mb" }));
app.use("/api/wizard", express.json({ limit: "40mb" }));
app.use("/api/worlds", express.json({ limit: "40mb" }));
app.use("/api/twins", express.json({ limit: "20mb" }));
app.use("/api/workshop", express.json({ limit: "2mb" }));
// Voice takes arrive as raw audio bodies (the JSON parser ignores them anyway).
app.use("/api/twins/:id/audio", express.raw({ type: ["audio/*", "application/octet-stream"], limit: "80mb" }));
app.use(express.json({ limit: "2mb" }));

app.get("/api/figures", handleListFigures);
app.post("/api/chat", handleChat);
app.post("/api/realtime-token", handleRealtimeToken);
app.get("/api/status", handleStatus);
app.get("/api/providers/models", handleRemoteModels);
app.get("/api/settings", handleGetSettings);
app.put("/api/settings", handleUpdateSettings);
app.delete("/api/characters/:id", handleDeleteCharacter);
app.get("/api/characters/:id/variables", handleGetVariables);
app.get("/api/characters/:id/psyche", handleGetPsyche);
app.put("/api/characters/:id/psyche", handleSavePsyche);
app.get("/api/characters/:id/dossier", handleGetDossier);
// Source attribution: no model call (n-gram + local embedder vectors).
app.get("/api/characters/:id/attribution", handleAttributionStatus);
app.post("/api/characters/:id/attribution", handleAttribute);
app.get("/api/characters/:id/passage", handleGetPassage);
// Synthetic speech: a local child process started on first use; never hosted.
app.get("/api/characters/:id/speech", handleSpeechStatus);
app.post("/api/characters/:id/speech", handleSpeak);
app.post("/api/characters/:id/sources/scan", handleScanSources);
app.post("/api/characters/:id/brief/draft", handleDraftBrief);
app.get("/api/characters/:id/scenarios", handleListScenarios);
app.post("/api/characters/:id/scenarios", handleSaveScenario);
app.delete("/api/characters/:id/scenarios/:scenarioId", handleDeleteScenario);
app.get("/api/characters/:id/memories", handleGetMemories);
app.put("/api/characters/:id/memories/enabled", handleSetMemoriesEnabled);
app.post("/api/characters/:id/memories/distill", handleDistill);
app.delete("/api/characters/:id/memories/:memoryId", handleDeleteMemory);
app.get("/api/characters/:id/eval", handleListEval);
app.post("/api/characters/:id/eval", handleRunEval);
app.get("/api/characters/:id/eval/:runId", handleGetEvalRun);
app.get("/api/characters/:id/probes", handleGetOwnProbes);
app.put("/api/characters/:id/probes", handleSaveOwnProbes);
app.post("/api/characters/:id/probes/draft", handleDraftProbes);
app.get("/api/characters/:id/growth", handleGetGrowth);
app.put("/api/characters/:id/growth/enabled", handleSetGrowthEnabled);
app.delete("/api/characters/:id/growth/:entryId", handleRevertGrowth);
app.get("/api/worlds", handleListWorlds);
app.post("/api/worlds/build", handleBuildWorld);
app.post("/api/worlds/wikipedia", handleFetchWikipedia);
app.put("/api/worlds", handleSaveWorld);
app.get("/api/worlds/:id", handleGetWorld);
app.delete("/api/worlds/:id", handleDeleteWorld);
app.get("/api/sessions", handleListSessions);
app.get("/api/sessions/:id", handleGetSession);
app.put("/api/sessions/:id", handleSaveSession);
app.delete("/api/sessions/:id", handleDeleteSession);
// Workshop mode (generation) — drives server/lib/workshop/run.js, the same
// engine the CLI drives. Writes only under data/workshop/.
app.get("/api/workshop/:id/plays", handleListPlays);
app.post("/api/workshop/:id/plays", handleCreatePlay);
app.get("/api/workshop/:id/plays/:playId", handleGetPlay);
app.get("/api/workshop/:id/plays/:playId/scenes/:n", handleGetScene);
app.post("/api/workshop/:id/plays/:playId/advance", handleAdvancePlay);
app.post("/api/workshop/:id/plays/:playId/hold", handleResolveHold);
app.get("/api/workshop/:id/plays/:playId/house", handleListHouse);
app.post("/api/workshop/:id/plays/:playId/stage", handleRunStage);

app.get("/api/twins", handleListTwins);
app.post("/api/twins", handleCreateTwin);
app.get("/api/twins/lenses", handleListLenses);
app.get("/api/twins/:id", handleGetTwin);
app.put("/api/twins/:id/consent", handleUpdateConsent);
app.get("/api/twins/:id/entries", handleListEntries);
app.post("/api/twins/:id/entries", handleAddEntry);
app.put("/api/twins/:id/entries/:entryId", handleEditEntry);
app.delete("/api/twins/:id/entries/:entryId", handleDeleteEntry);
app.post("/api/twins/:id/audio", handleUploadAudio);
app.get("/api/twins/:id/audio/:file", handleGetAudio);
app.get("/api/twins/:id/speechstyle", handleGetSpeechstyle);
app.get("/api/twins/:id/items", handleGetItems);
app.put("/api/twins/:id/items/:wave", handleSaveWave);
app.post("/api/twins/:id/world", handleBuildLifeWorld);
app.post("/api/twins/:id/interview", handleStartInterview);
app.get("/api/twins/:id/interview/sessions", handleListInterviewSessions);
app.get("/api/twins/:id/interview/:sessionId", handleGetInterviewSession);
app.post("/api/twins/:id/interview/:sessionId/turn", handleInterviewTurn);
app.post("/api/twins/:id/interview/:sessionId/end", handleEndInterview);
app.post("/api/twins/:id/coverage", handleRecompute);
app.delete("/api/twins/:id/everything", handleDeleteEverything);
app.get("/api/wizard", handleListDrafts);
app.post("/api/wizard", handleStartDraft);
app.get("/api/wizard/:draftId", handleGetDraft);
app.post("/api/wizard/:draftId/step", handleRunStep);
app.put("/api/wizard/:draftId/artifact", handleSaveArtifact);
app.post("/api/wizard/:draftId/commit", handleCommitDraft);
app.delete("/api/wizard/:draftId", handleDeleteDraft);

app.use("/api", (req, res) => {
  res.status(404).json({ error: "Not found" });
});

const distDir = path.join(process.cwd(), "dist");
if (existsSync(distDir)) {
  app.use(express.static(distDir));
  // SPA fallback for non-API GET requests.
  app.use((req, res, next) => {
    if (req.method !== "GET") return next();
    res.sendFile(path.join(distDir, "index.html"));
  });
} else {
  app.get("/", (req, res) => {
    res
      .status(200)
      .send("Figures server is running, but the app has not been built yet. Run `npm run build`, or use `npm run dev` for the Vite dev server.");
  });
}

const port = Number(process.env.PORT) || 3000;
// The data flywheel: tee every model call + round to data/flywheel/ unless
// disabled in settings ({ "flywheel": { "enabled": false } }).
try {
  const settings = await getSettings();
  setFlywheelEnabled(settings.flywheel?.enabled !== false);
} catch {
  // defaults on
}
installCallTee();

// Loopback only: the API is unauthenticated and twin journals are on it —
// never expose it to the LAN (Express would otherwise bind every interface).
app.listen(port, "127.0.0.1", () => {
  console.log(`Figures server listening on http://localhost:${port}`);
});
