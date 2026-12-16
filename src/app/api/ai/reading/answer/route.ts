import { z } from "zod";
import { readJson, route } from "@/server/http";
import { recordReadingAnswer } from "@/server/practice/attempts";
import { getSettings } from "@/server/settings/service";

const schema = z.object({
  exerciseId: z.string().min(1),
  questionIndex: z.number().int().min(0).max(20),
  chosenIndex: z.number().int().min(0).max(10),
  clientRequestId: z.string().min(8).max(100),
  responseMs: z.number().int().min(0).max(3_600_000).optional(),
});

/** Save an answer to an AI reading question (graded on the server; no AI call). */
export const POST = route(async (req) => {
  const body = await readJson(req, schema);
  const settings = await getSettings();
  return recordReadingAnswer({ ...body, timezone: settings.timezone });
});
