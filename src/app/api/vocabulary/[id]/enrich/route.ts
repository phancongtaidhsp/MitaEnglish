import { z } from "zod";
import { readJson, route } from "@/server/http";
import { applyEnrichment, enrichOne, previewEnrichment } from "@/server/ai/services";
import { assertContentEditable } from "@/server/vocabulary/access";
import { CONTENT_SECTIONS } from "@/lib/vocabulary/constants";
import { vocabularyDocumentSchema } from "@/lib/vocabulary/schema";

const previewSchema = z.object({
  sections: z.array(z.enum(CONTENT_SECTIONS)).optional(),
  overwrite: z.array(z.enum(CONTENT_SECTIONS)).optional(),
  regenerate: z.boolean().optional(),
  /** Bulk mode: generate and save immediately. Fill-only: existing content and manual edits are never replaced. */
  autoSave: z.boolean().optional(),
});

/** Generate a preview (nothing is saved unless autoSave is set for bulk enrichment). Needs edit rights on the entry. */
export const POST = route<{ id: string }>(async (req, { id }, user) => {
  const body = await readJson(req, previewSchema);
  await assertContentEditable(user, id);
  if (body.autoSave) return enrichOne(id);
  return previewEnrichment(id, body);
});

const applySchema = z.object({ doc: vocabularyDocumentSchema, model: z.string().nullable() });

/** Save the accepted preview. */
export const PUT = route<{ id: string }>(async (req, { id }, user) => {
  const body = await readJson(req, applySchema);
  await assertContentEditable(user, id);
  return applyEnrichment(id, body.doc, body.model);
});
