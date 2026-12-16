import { route } from "@/server/http";
import { deleteConversation, getConversation } from "@/server/ai/tutor";

export const GET = route<{ id: string }>(async (_req, { id }) => getConversation(id));
export const DELETE = route<{ id: string }>(async (_req, { id }) => {
  await deleteConversation(id);
  return { ok: true };
});
