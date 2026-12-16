import { z } from "zod";
import { readJson, route } from "@/server/http";
import { applyPlacementResults, getPlacementSample } from "@/server/roadmap/service";

export const GET = route(async (_req, _params, user) => ({ items: await getPlacementSample(user) }));

const schema = z.object({ results: z.array(z.object({ vocabularyId: z.string(), known: z.boolean(), verified: z.boolean() })).max(100) });

export const POST = route(async (req, _params, user) => applyPlacementResults(user, (await readJson(req, schema)).results));
