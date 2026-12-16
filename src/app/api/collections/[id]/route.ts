import { readJson, route } from "@/server/http";
import { collectionUpdateSchema, deleteCollection, updateCollection } from "@/server/vocabulary/collections";

/** Rename a collection or change its description. */
export const PATCH = route<{ id: string }>(async (req, { id }) => updateCollection(id, await readJson(req, collectionUpdateSchema)));

/** Delete a collection (its vocabulary entries are kept). */
export const DELETE = route<{ id: string }>(async (_req, { id }) => deleteCollection(id));
