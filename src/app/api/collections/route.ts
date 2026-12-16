import { readJson, route } from "@/server/http";
import { collectionInputSchema, createCollection, listCollections } from "@/server/vocabulary/collections";

export const GET = route(async () => ({ collections: await listCollections() }));

export const POST = route(async (req) => createCollection(await readJson(req, collectionInputSchema)));
