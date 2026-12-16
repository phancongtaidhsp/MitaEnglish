import { z } from "zod";
import { readJson, route, searchParams } from "@/server/http";
import { listVocabulary, libraryFacets } from "@/server/vocabulary/queries";
import { saveVocabulary } from "@/server/vocabulary/repository";
import { parseFilters } from "@/lib/vocabulary/filters";
import { vocabularyDocumentSchema } from "@/lib/vocabulary/schema";

export const GET = route(async (req, _params, user) => {
  const params = searchParams(req);
  const [list, facets] = await Promise.all([listVocabulary(user, parseFilters(params)), params.facets ? libraryFacets(user) : null]);
  return { ...list, facets };
});

const createSchema = z.object({
  doc: vocabularyDocumentSchema,
  keepAsDraft: z.boolean().optional(),
  queue: z.boolean().optional(),
  /** Admins only may choose "shared"; defaults: shared for admins, private for users. */
  scope: z.enum(["shared", "private"]).optional(),
});

export const POST = route(async (req, _params, user) => {
  const body = await readJson(req, createSchema);
  return saveVocabulary(user, body.doc, { source: "MANUAL", keepAsDraft: body.keepAsDraft, queue: body.queue, scope: body.scope });
});
