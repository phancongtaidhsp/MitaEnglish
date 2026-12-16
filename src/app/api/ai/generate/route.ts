import { z } from "zod";
import { readJson, route } from "@/server/http";
import { generateVocabulary } from "@/server/ai/services";

const schema = z.object({
  term: z.string().trim().min(1).max(120),
  context: z.string().max(2000).nullable().optional(),
  regenerate: z.boolean().optional(),
});

/** Generate a complete entry preview (not saved). */
export const POST = route(async (req) => {
  const body = await readJson(req, schema);
  return generateVocabulary(body.term, { context: body.context ?? null, regenerate: body.regenerate });
});
