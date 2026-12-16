import { z } from "zod";
import { readJson, route } from "@/server/http";
import { getRoadmap, updateRoadmapCategory } from "@/server/roadmap/service";
import { ROADMAP_CATEGORIES } from "@/lib/vocabulary/constants";

export const GET = route(async (_req, _params, user) => getRoadmap(user.id));

const schema = z.object({
  key: z.enum(ROADMAP_CATEGORIES),
  priority: z.number().int().min(1).max(5).optional(),
  enabled: z.boolean().optional(),
  target: z.number().int().min(1).max(10000).optional(),
});

export const PATCH = route(async (req, _params, user) => {
  const { key, ...data } = await readJson(req, schema);
  return updateRoadmapCategory(user.id, key, data);
});
