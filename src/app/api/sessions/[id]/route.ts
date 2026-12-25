import { z } from "zod";
import { readJson, route } from "@/server/http";
import { getSessionState, restartSession, sessionControl } from "@/server/session/service";

export const GET = route<{ id: string }>(async (_req, { id }, user) => getSessionState(user.id, id));

const schema = z.object({
  action: z.enum(["pause", "resume", "finish", "abandon", "restart"]),
});

export const PATCH = route<{ id: string }>(async (req, { id }, user) => {
  const { action } = await readJson(req, schema);
  if (action === "restart") return restartSession(user.id, id);
  return sessionControl(user.id, id, { action });
});
