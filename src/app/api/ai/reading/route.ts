import { z } from "zod";
import { readJson, route } from "@/server/http";
import { generateReadingExercise } from "@/server/ai/services";

const schema = z.object({ vocabularyIds: z.array(z.string()).min(1).max(8) });

export const POST = route(async (req, _params, user) => generateReadingExercise(user, (await readJson(req, schema)).vocabularyIds));
