import { z } from "zod";
import { readJson, route } from "@/server/http";
import { archiveVocabulary, bulkUpdateVocabulary, deleteVocabulary, restoreVocabulary } from "@/server/vocabulary/repository";
import { writeSafetyBackup } from "@/server/backup/service";
import { CEFR_LEVELS, ROADMAP_CATEGORIES } from "@/lib/vocabulary/constants";

const bulkSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("archive"), ids: z.array(z.string()).min(1).max(500) }),
  z.object({ action: z.literal("restore"), ids: z.array(z.string()).min(1).max(500) }),
  z.object({ action: z.literal("delete"), ids: z.array(z.string()).min(1).max(500) }),
  z.object({
    action: z.literal("update"),
    ids: z.array(z.string()).min(1).max(500),
    category: z.enum(ROADMAP_CATEGORIES).nullable().optional(),
    cefr: z.enum(CEFR_LEVELS).nullable().optional(),
    priority: z.number().int().min(1).max(5).optional(),
    favorite: z.boolean().optional(),
    queue: z.boolean().optional(),
    addTags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
    addToCollection: z.string().trim().min(1).max(60).optional(),
  }),
]);

export const POST = route(async (req) => {
  const body = await readJson(req, bulkSchema);
  switch (body.action) {
    case "archive":
      return archiveVocabulary(body.ids);
    case "restore":
      return restoreVocabulary(body.ids);
    case "delete": {
      const safetyBackup = await writeSafetyBackup("before-delete");
      const result = await deleteVocabulary(body.ids);
      return { ...result, safetyBackup };
    }
    case "update":
      return bulkUpdateVocabulary(body);
  }
});
