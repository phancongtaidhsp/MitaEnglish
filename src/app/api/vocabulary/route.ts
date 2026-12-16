import { z } from "zod";
import { readJson, route, searchParams } from "@/server/http";
import { listVocabulary, libraryFacets } from "@/server/vocabulary/queries";
import { saveVocabulary } from "@/server/vocabulary/repository";
import { parseFilters } from "@/lib/vocabulary/filters";
import { vocabularyDocumentSchema } from "@/lib/vocabulary/schema";

export const GET = route(async (req) => {
  const params = searchParams(req);
  const [list, facets] = await Promise.all([listVocabulary(parseFilters(params)), params.facets ? libraryFacets() : null]);
  return { ...list, facets };
});

const createSchema = z.object({
  doc: vocabularyDocumentSchema,
  keepAsDraft: z.boolean().optional(),
  queue: z.boolean().optional(),
});

export const POST = route(async (req) => {
  const body = await readJson(req, createSchema);
  return saveVocabulary({ doc: body.doc, source: "MANUAL", keepAsDraft: body.keepAsDraft, queue: body.queue });
});
