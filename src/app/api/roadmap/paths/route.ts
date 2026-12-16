import { z } from "zod";
import { readJson, route } from "@/server/http";
import { createLearningPath, getLearningPaths } from "@/server/roadmap/paths";
import { learningPathSchema } from "@/lib/settings-schema";

export const GET = route(async (_req, _params, user) => getLearningPaths(user.id));

const schema = z.object({ name: learningPathSchema.shape.name, steps: learningPathSchema.shape.steps });

export const POST = route(async (req, _params, user) => createLearningPath(user.id, await readJson(req, schema)));
