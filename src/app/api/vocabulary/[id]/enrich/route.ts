import { z } from "zod";
import { readJson, route } from "@/server/http";
import { applyEnrichment, enrichOne, previewEnrichment } from "@/server/ai/services";
import { CONTENT_SECTIONS } from "@/lib/vocabulary/constants";
import { vocabularyDocumentSchema } from "@/lib/vocabulary/schema";

const previewSchema = z.object({
  sections: z.array(z.enum(CONTENT_SECTIONS)).optional(),
  overwrite: z.array(z.enum(CONTENT_SECTIONS)).optional(),
  regenerate: z.boolean().optional(),
  /** Bulk mode: generate and save immediately. Fill-only: existing content and manual edits are never replaced. */
  autoSave: z.boolean().optional(),
});

/**
 * Generate a preview (nothing is saved unless autoSave is set for bulk enrichment).
 * Needs AI access (403 AI_NOT_ALLOWED) and edit rights on the entry (404 / 403), both checked by the service.
 */
export const POST = route<{ id: string }>(async (req, { id }, user) => {
  const body = await readJson(req, previewSchema);
  if (body.autoSave) return enrichOne(user, id);
  return previewEnrichment(user, id, body);
});

const applySchema = z.object({ doc: vocabularyDocumentSchema, model: z.string().nullable() });

/** Save the accepted preview. */
export const PUT = route<{ id: string }>(async (req, { id }, user) => {
  const body = await readJson(req, applySchema);
  return applyEnrichment(user, id, body.doc, body.model);
});
