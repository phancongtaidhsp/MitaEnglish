import { z } from "zod";
import { readJson, route } from "@/server/http";
import { deleteLearningPath, updateLearningPath } from "@/server/roadmap/paths";
import { learningPathSchema } from "@/lib/settings-schema";

const schema = z.object({
  name: learningPathSchema.shape.name.optional(),
  steps: learningPathSchema.shape.steps.optional(),
  active: z.boolean().optional(),
});

export const PATCH = route<{ id: string }>(async (req, { id }, user) => updateLearningPath(user.id, id, await readJson(req, schema)));

export const DELETE = route<{ id: string }>(async (_req, { id }, user) => deleteLearningPath(user.id, id));
