import { z } from "zod";
import { readJson, route } from "@/server/http";
import { saveTutorExample } from "@/server/ai/tutor";

const schema = z.object({
  vocabularyId: z.string().min(1),
  en: z.string().trim().min(3).max(500),
  // Every example needs a Vietnamese translation (completeness rule), so it is required here.
  vi: z.string().trim().min(1, "Add a Vietnamese translation").max(600),
  senseIndex: z.number().int().min(0).max(7).optional(),
});

/** Save a sentence from a tutor conversation as an example of a word the user may edit (their own; shared entries: admins). */
export const POST = route(async (req, _params, user) => saveTutorExample(user, await readJson(req, schema)));
