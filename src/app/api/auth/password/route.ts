import { z } from "zod";
import { changePassword } from "@/server/auth/accounts";
import { clientIp, releaseAttempts, reserveAttempts, signInKeys } from "@/server/auth/throttle";
import { AppError } from "@/server/errors";
import { readJson, route } from "@/server/http";

// Shape only; `changePassword` enforces the 10–128 rule (422) and checks `current` (400).
const bodySchema = z.object({ current: z.string().max(1024).optional(), next: z.string().max(1024) });

export const PUT = route(async (req, _params, user) => {
  const body = await readJson(req, bodySchema);
  // A wrong current password counts like a failed sign-in, so a stolen session can't be used to
  // guess the password.
  const reserved = await reserveAttempts(signInKeys(user.email, clientIp(req.headers)));
  try {
    await changePassword(user.id, body.current ?? null, body.next, user.sessionId);
  } catch (error) {
    if (!(error instanceof AppError && error.code === "INVALID_PASSWORD")) await releaseAttempts(reserved);
    throw error;
  }
  await releaseAttempts(reserved);
  return { ok: true };
});
