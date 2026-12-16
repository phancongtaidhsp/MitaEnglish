import { z } from "zod";
import { changePassword } from "@/server/auth/accounts";
import { readJson, route } from "@/server/http";

// Shape only; `changePassword` enforces the 10–128 rule (422) and checks `current` (400).
const bodySchema = z.object({ current: z.string().max(1024).optional(), next: z.string().max(1024) });

export const PUT = route(async (req, _params, user) => {
  const body = await readJson(req, bodySchema);
  await changePassword(user.id, body.current ?? null, body.next, user.sessionId);
  return { ok: true };
});
