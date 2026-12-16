import { route } from "@/server/http";
import { deleteConversation, getConversation } from "@/server/ai/tutor";

export const GET = route<{ id: string }>(async (_req, { id }, user) => getConversation(user, id));
export const DELETE = route<{ id: string }>(async (_req, { id }, user) => {
  await deleteConversation(user.id, id);
  return { ok: true };
});
