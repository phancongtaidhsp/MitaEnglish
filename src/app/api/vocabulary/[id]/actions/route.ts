import { z } from "zod";
import { readJson, route } from "@/server/http";
import {
  archiveVocabulary,
  restoreVocabulary,
  setFavorite,
  setPersonalNotes,
  setQueued,
  setVerification,
} from "@/server/vocabulary/repository";
import { introduceVocabulary, markAsKnown, setCardSuspended } from "@/server/srs/review-service";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("favorite"), value: z.boolean() }),
  z.object({ action: z.literal("notes"), value: z.string().max(5000).nullable() }),
  z.object({ action: z.literal("queue"), value: z.boolean() }),
  z.object({ action: z.literal("verify"), value: z.enum(["UNREVIEWED", "AI_REVIEWED", "HUMAN_VERIFIED"]) }),
  z.object({ action: z.literal("archive") }),
  z.object({ action: z.literal("restore") }),
  z.object({ action: z.literal("known") }),
  z.object({ action: z.literal("introduce") }),
  z.object({ action: z.literal("suspend-card"), cardId: z.string(), value: z.boolean() }),
]);

export const POST = route<{ id: string }>(async (req, { id }) => {
  const body = await readJson(req, actionSchema);
  switch (body.action) {
    case "favorite":
      return setFavorite(id, body.value);
    case "notes":
      return setPersonalNotes(id, body.value);
    case "queue":
      return setQueued(id, body.value);
    case "verify":
      return setVerification(id, body.value);
    case "archive":
      return archiveVocabulary([id]);
    case "restore":
      return restoreVocabulary([id]);
    case "known":
      return markAsKnown(id);
    case "introduce":
      return introduceVocabulary(id);
    case "suspend-card":
      return setCardSuspended(body.cardId, body.value);
  }
});
