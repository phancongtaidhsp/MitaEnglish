import { z } from "zod";
import { readJson, route } from "@/server/http";
import { createLearningPath, getLearningPaths } from "@/server/roadmap/paths";
import { learningPathSchema } from "@/lib/settings-schema";

export const GET = route(async () => getLearningPaths());

const schema = z.object({ name: learningPathSchema.shape.name, steps: learningPathSchema.shape.steps });

export const POST = route(async (req) => createLearningPath(await readJson(req, schema)));
