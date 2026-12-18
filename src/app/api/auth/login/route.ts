import { NextResponse } from "next/server";
import { z } from "zod";
import { loginWithPassword } from "@/server/auth/accounts";
import { startUserSession } from "@/server/auth/cookies";
import { normalizeEmail } from "@/server/auth/email";
import { clearAttempts, clientIp, releaseAttempts, reserveAttempts, signInKeys } from "@/server/auth/throttle";
import { AppError } from "@/server/errors";
import { publicRoute, readJson } from "@/server/http";

const bodySchema = z.object({ email: z.string().max(320), password: z.string().max(1024) });

export const POST = publicRoute(async (req) => {
  const body = await readJson(req, bodySchema);
  const keys = signInKeys(normalizeEmail(body.email), clientIp(req.headers));
  // Checked and counted before the password (one locked step), so a blocked key answers 429 whether
  // the password is right or not, and parallel requests cannot all slip past the check.
  const reserved = await reserveAttempts(keys);
  const userId = await loginWithPassword(body.email, body.password);
  // One message for unknown email, wrong password and disabled account.
  if (!userId) throw new AppError("UNAUTHORIZED", "Email or password is incorrect.", 401);
  await releaseAttempts(reserved);
  await clearAttempts(keys[0]!);
  const res = NextResponse.json({ ok: true });
  await startUserSession(res, req, userId);
  return res;
});
