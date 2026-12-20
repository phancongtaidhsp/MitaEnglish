import { z } from "zod";
import { readJson, route } from "@/server/http";
import { getSessionState, rewindSession, sessionControl } from "@/server/session/service";

export const GET = route<{ id: string }>(async (_req, { id }, user) => getSessionState(user.id, id));

const schema = z.object({
  action: z.enum(["pause", "resume", "heartbeat", "finish", "abandon", "back", "restart"]),
  activeMs: z.number().int().min(0).max(600_000).optional(),
});

export const PATCH = route<{ id: string }>(async (req, { id }, user) => {
  const { action, activeMs } = await readJson(req, schema);
  if (action === "back" || action === "restart") return rewindSession(user.id, id, action === "back" ? "previous-step" : "start");
  return sessionControl(user.id, id, { action, activeMs });
});
