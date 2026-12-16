import { z } from "zod";
import { conflict } from "@/server/errors";
import { readJson, route } from "@/server/http";
import { requireAiAccess } from "@/server/ai/runtime";
import { generateVocabulary } from "@/server/ai/services";
import { findVocabularyByHeadword } from "@/server/vocabulary/repository";

const schema = z.object({
  term: z.string().trim().min(1).max(120),
  context: z.string().max(2000).nullable().optional(),
  regenerate: z.boolean().optional(),
});

/**
 * Generate a complete entry preview (not saved). A USER cannot save a word they can already see
 * (their own or a visible shared entry), so that case is a 409 before any AI call is paid for.
 */
export const POST = route(async (req, _params, user) => {
  const body = await readJson(req, schema);
  requireAiAccess(user);
  if (user.role !== "ADMIN") {
    const existing = await findVocabularyByHeadword(user, body.term);
    if (existing) throw conflict(`"${existing.headword}" is already in your library`, { existingId: existing.id });
  }
  return generateVocabulary(user, body.term, { context: body.context ?? null, regenerate: body.regenerate });
});
