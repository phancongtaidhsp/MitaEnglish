import { z } from "zod";
import { readJson, route } from "@/server/http";
import {
  completeImportItemsWithAi,
  getImportJob,
  processNextImportItem,
  retryImportItem,
  saveImportItems,
  setImportJobStatus,
  updateImportItem,
} from "@/server/import/service";

export const GET = route<{ id: string }>(async (_req, { id }, user) => getImportJob(user.id, id));

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("process") }),
  z.object({ action: z.literal("pause") }),
  z.object({ action: z.literal("resume") }),
  z.object({ action: z.literal("cancel") }),
  z.object({ action: z.literal("retry"), itemId: z.string() }),
  z.object({ action: z.literal("update"), itemId: z.string(), doc: z.unknown().optional(), reject: z.boolean().optional() }),
  z.object({
    action: z.literal("complete"),
    itemIds: z.array(z.string()).min(1).max(50),
    privacyConfirmed: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("save"),
    itemIds: z.array(z.string()).min(1).max(500),
    duplicates: z.enum(["merge", "skip"]).default("skip"),
    keepAsDraft: z.boolean().optional(),
  }),
]);

export const POST = route<{ id: string }>(async (req, { id }, user) => {
  const body = await readJson(req, schema);
  switch (body.action) {
    case "process":
      return processNextImportItem(user.id, id);
    case "pause":
      return setImportJobStatus(user.id, id, "PAUSED");
    case "resume":
      return setImportJobStatus(user.id, id, "PENDING");
    case "cancel":
      return setImportJobStatus(user.id, id, "CANCELLED");
    case "retry":
      return retryImportItem(user.id, id, body.itemId);
    case "update":
      return updateImportItem(user.id, id, body.itemId, { doc: body.doc, reject: body.reject });
    case "complete":
      return completeImportItemsWithAi(user, id, { itemIds: body.itemIds, privacyConfirmed: body.privacyConfirmed });
    case "save":
      return { results: await saveImportItems(user, id, body) };
  }
});
