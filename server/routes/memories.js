import { getFigure } from "../lib/characters.js";
import { appendGrowth, applyDrift, distillGrowth, effectiveTraitDrift, readDrift, revertGrowth, writeDrift } from "../lib/drift.js";
import { runWithTrace } from "../lib/flywheel.js";
import { apiError, noStore, sendApiError } from "../lib/http.js";
import { appendMemories, distillMemories, readMemoryFile, writeMemoryFile } from "../lib/memory.js";
import { resolveActive } from "../lib/providers.js";
import { getSettings } from "../lib/settings.js";
import { assertSeatAllowed, readConsent, tracePrivate, twinRequiresLocal } from "../lib/twin/consent.js";

export async function handleGetMemories(req, res) {
  noStore(res);
  try {
    res.status(200).json(await readMemoryFile(req.params.id));
  } catch (error) {
    sendApiError(res, error, "Unable to load memories");
  }
}

export async function handleSetMemoriesEnabled(req, res) {
  noStore(res);
  try {
    const file = await readMemoryFile(req.params.id);
    const enabled = Boolean(req.body?.enabled);
    res.status(200).json(await writeMemoryFile(req.params.id, { ...file, enabled }));
  } catch (error) {
    sendApiError(res, error, "Unable to update memory setting");
  }
}

export async function handleDeleteMemory(req, res) {
  noStore(res);
  try {
    const file = await readMemoryFile(req.params.id);
    const memoryId = String(req.params.memoryId || "");
    const memories = memoryId === "__all__" ? [] : file.memories.filter((memory) => memory.id !== memoryId);
    res.status(200).json(await writeMemoryFile(req.params.id, { ...file, memories }));
  } catch (error) {
    sendApiError(res, error, "Unable to delete memory");
  }
}

// --- Growth (psyche drift) ---

function growthView(drift) {
  const traitEntries = [];
  for (const [traitId, entries] of Object.entries(drift.traits || {})) {
    for (const entry of entries) traitEntries.push({ ...entry, trait: traitId });
  }
  traitEntries.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return { enabled: drift.enabled, traitEntries, amendments: drift.amendments, effective: effectiveTraitDrift(drift) };
}

export async function handleGetGrowth(req, res) {
  noStore(res);
  try {
    res.status(200).json(growthView(await readDrift(req.params.id)));
  } catch (error) {
    sendApiError(res, error, "Unable to load growth");
  }
}

export async function handleSetGrowthEnabled(req, res) {
  noStore(res);
  try {
    const drift = await readDrift(req.params.id);
    const enabled = Boolean(req.body?.enabled);
    res.status(200).json(growthView(await writeDrift(req.params.id, { ...drift, enabled })));
  } catch (error) {
    sendApiError(res, error, "Unable to update growth setting");
  }
}

export async function handleRevertGrowth(req, res) {
  noStore(res);
  try {
    res.status(200).json(growthView(await revertGrowth(req.params.id, String(req.params.entryId || ""))));
  } catch (error) {
    sendApiError(res, error, "Unable to revert growth");
  }
}

// Distill a finished session into memories (and growth) and store them.
// Each is independently opt-in; the route no-ops for whatever is off.
export async function handleDistill(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    const [figure, memoryFile, drift] = await Promise.all([getFigure(id), readMemoryFile(id), readDrift(id)]);
    if (!memoryFile.enabled && !drift.enabled) {
      res.status(200).json({ added: [], growth: null, ...memoryFile });
      return;
    }
    const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    if (messages.filter((m) => m?.role === "user").length < 1) {
      throw apiError("Nothing to remember yet", 400);
    }
    const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId : null;
    const settings = await getSettings();
    // Distillation is structural work: the utility model's job when routing is
    // on. For a twin the transcript is real personal material — private trace,
    // and no cloud provider unless the twin's consent opts in.
    const consent = await readConsent(id);
    const provider = assertSeatAllowed(consent, "absorb", await resolveActive(settings, "utility", { requireLocal: twinRequiresLocal(consent) }));
    const characterName = figure.manifest.shortName || figure.manifest.displayName || id;

    const { file, newMemories, growth } = await runWithTrace({ private: tracePrivate(consent) }, async () => {
      let file = memoryFile;
      let newMemories = [];
      if (memoryFile.enabled) {
        newMemories = await distillMemories({ provider, characterName, messages, ledger: req.body?.ledger || null });
        file = await appendMemories(id, sessionId, newMemories);
      }

      let growth = null;
      if (drift.enabled) {
        const live = applyDrift(figure, drift);
        const inner = req.body?.inner && typeof req.body.inner === "object" ? req.body.inner[id] || null : null;
        const result = await distillGrowth({ provider, figure: live, messages, ledger: req.body?.ledger || null, inner });
        const updated = await appendGrowth(id, sessionId, result);
        growth = { ...growthView(updated), added: result };
      }
      return { file, newMemories, growth };
    });
    res.status(200).json({ added: newMemories, growth, ...file });
  } catch (error) {
    sendApiError(res, error, "Unable to form memories");
  }
}
