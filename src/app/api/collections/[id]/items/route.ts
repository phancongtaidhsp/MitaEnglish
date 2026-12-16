import { z } from "zod";
import { readJson, route } from "@/server/http";
import { removeFromCollection } from "@/server/vocabulary/collections";

const removeSchema = z.object({ vocabularyIds: z.array(z.string()).min(1).max(500) });

/** Remove entries from a collection (the entries stay in the library). */
export const DELETE = route<{ id: string }>(async (req, { id }) => {
  const body = await readJson(req, removeSchema);
  return removeFromCollection(id, body.vocabularyIds);
});
