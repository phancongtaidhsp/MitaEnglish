import { readJson, route } from "@/server/http";
import { collectionUpdateSchema, deleteCollection, updateCollection } from "@/server/vocabulary/collections";

/** Rename one of your collections or change its description. */
export const PATCH = route<{ id: string }>(async (req, { id }, user) =>
  updateCollection(user.id, id, await readJson(req, collectionUpdateSchema)),
);

/** Delete one of your collections (its vocabulary entries are kept). */
export const DELETE = route<{ id: string }>(async (_req, { id }, user) => deleteCollection(user.id, id));
