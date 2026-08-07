import { listPublicFigures } from "./_lib/figures.js";
import { allowMethods, noStore, sendApiError } from "./_lib/http.js";

export default async function handler(req, res) {
  if (!allowMethods(req, res, ["GET"])) return;
  noStore(res);

  try {
    res.status(200).json({ figures: await listPublicFigures() });
  } catch (error) {
    sendApiError(res, error, "Unable to load figures");
  }
}

