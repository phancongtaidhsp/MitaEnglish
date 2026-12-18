import { NextResponse } from "next/server";
import { z } from "zod";
import { assertDeletionConfirmed, deleteUserAccount } from "@/server/auth/account-deletion";
import { clearSessionCookie } from "@/server/auth/cookies";
import { clientIp, releaseAttempts, reserveAttempts, signInKeys } from "@/server/auth/throttle";
import { AppError } from "@/server/errors";
import { readJson, route } from "@/server/http";

const bodySchema = z.object({ password: z.string().max(1024).optional(), email: z.string().max(320).optional() }).strict();

/**
 * `DELETE /api/account` `{ password }` (or `{ email }` for a Google-only account): deletes the
 * signed-in user's account and all their data immediately and signs them out. A wrong password
 * counts like a failed sign-in (throttled); the last administrator gets 409 `LAST_ADMIN`.
 */
export const DELETE = route(async (req, _params, user) => {
  const body = await readJson(req, bodySchema);
  const reserved = await reserveAttempts(signInKeys(user.email, clientIp(req.headers)));
  try {
    await assertDeletionConfirmed(user, body);
  } catch (error) {
    if (!(error instanceof AppError && error.code === "INVALID_PASSWORD")) await releaseAttempts(reserved);
    throw error;
  }
  await releaseAttempts(reserved);
  await deleteUserAccount(user.id, { actorId: user.id });
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
});
