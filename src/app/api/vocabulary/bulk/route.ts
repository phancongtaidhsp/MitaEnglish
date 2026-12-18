import { z } from "zod";
import { readJson, route } from "@/server/http";
import {
  archiveVocabulary,
  assertVocabularyDeletable,
  bulkUpdateVocabulary,
  deleteVocabulary,
  restoreVocabulary,
} from "@/server/vocabulary/repository";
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

export const POST = route(async (req, _params, user) => {
  const body = await readJson(req, bulkSchema);
  switch (body.action) {
    case "archive":
      return archiveVocabulary(user, body.ids);
    case "restore":
      return restoreVocabulary(user, body.ids);
    case "delete": {
      // Refuse (403/404/409) before writing a backup for a delete that cannot happen.
      await assertVocabularyDeletable(user, body.ids);
      // Per-user safety backup of the caller's own data only (stored in the SafetyBackup table).
      const safetyBackup = await writeSafetyBackup(user.id, "before-delete");
      const result = await deleteVocabulary(user, body.ids);
      return { ...result, safetyBackup };
    }
    case "update": {
      const { action: _action, ...input } = body;
      return bulkUpdateVocabulary(user, input);
    }
  }
});
