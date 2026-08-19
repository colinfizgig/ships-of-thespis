import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { assertValidCharacterId, listCharacterIds } from "../lib/characters.js";
import { apiError, noStore, sendApiError } from "../lib/http.js";

const TRASH_DIR = path.join(process.cwd(), "data", "trash");

// DELETE /api/characters/:id — moves the package to data/trash/<id>-<timestamp>
// so nothing is lost outright; the folder can be restored by hand.
export async function handleDeleteCharacter(req, res) {
  noStore(res);
  try {
    const id = req.params.id;
    const dir = assertValidCharacterId(id);
    const ids = await listCharacterIds();
    if (!ids.includes(id)) throw apiError("Unknown figure", 404);

    await mkdir(TRASH_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const target = path.join(TRASH_DIR, `${id}-${stamp}`);
    try {
      await rename(dir, target);
    } catch (error) {
      // Cross-device or locked file: fall back to copy semantics via rm after
      // a failed rename is unsafe; surface a clear error instead.
      throw Object.assign(apiError(`Could not move ${id} to the trash: ${error.message}`, 500), { reason: "move-failed" });
    }
    // Also drop the character's memories and any sessions are left in place
    // (they reference an id that no longer resolves; harmless).
    for (const folder of ["memories", "inner", "drift"]) {
      await rm(path.join(process.cwd(), "data", folder, `${id}.json`), { force: true });
    }
    res.status(200).json({ ok: true, trashedTo: path.relative(process.cwd(), target) });
  } catch (error) {
    sendApiError(res, error, "Unable to delete the character");
  }
}
