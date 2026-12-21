import { z } from "zod";
import { readJson, route } from "@/server/http";
import { resetLearningProgress } from "@/server/progress/reset";

const schema = z.object({ confirm: z.literal("RESET") });

/** Erase the signed-in learner's own learning progress (a safety backup is written first). */
export const POST = route(async (req, _params, user) => {
  await readJson(req, schema);
  return resetLearningProgress(user.id);
});
