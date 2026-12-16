import { readJson, route } from "@/server/http";
import { collectionInputSchema, createCollection, listCollections } from "@/server/vocabulary/collections";

export const GET = route(async (_req, _params, user) => ({ collections: await listCollections(user.id) }));

export const POST = route(async (req, _params, user) => createCollection(user.id, await readJson(req, collectionInputSchema)));
