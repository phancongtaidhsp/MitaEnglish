import { z } from "zod";
import { readJson, route } from "@/server/http";
import { getVocabularyLearning, getVocabularyView } from "@/server/vocabulary/queries";
import { deleteVocabulary, saveVocabulary } from "@/server/vocabulary/repository";
import { vocabularyDocumentSchema } from "@/lib/vocabulary/schema";

export const GET = route<{ id: string }>(async (_req, { id }, user) => {
  const [view, learning] = await Promise.all([getVocabularyView(user, id), getVocabularyLearning(user, id)]);
  return { view, learning };
});

const updateSchema = z.object({ doc: vocabularyDocumentSchema, keepAsDraft: z.boolean().optional() });

export const PUT = route<{ id: string }>(async (req, { id }, user) => {
  const body = await readJson(req, updateSchema);
  return saveVocabulary(user, body.doc, { id, source: "MANUAL", keepAsDraft: body.keepAsDraft });
});

export const DELETE = route<{ id: string }>(async (_req, { id }, user) => {
  await deleteVocabulary(user, id);
  return { ok: true };
});
