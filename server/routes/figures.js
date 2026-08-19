import { listPublicFigures } from "../lib/characters.js";
import { noStore, sendApiError } from "../lib/http.js";

export async function handleListFigures(req, res) {
  noStore(res);
  try {
    res.status(200).json({ figures: await listPublicFigures() });
  } catch (error) {
    sendApiError(res, error, "Unable to load figures");
  }
}
