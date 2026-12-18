import { NextResponse } from "next/server";
import { z } from "zod";
import { registerWithPassword } from "@/server/auth/accounts";
import { startUserSession } from "@/server/auth/cookies";
import { sendWelcomeVerification } from "@/server/auth/email-links";
import { clientIp, releaseAttempts, reserveAttempts, type ThrottleKey } from "@/server/auth/throttle";
import { AppError } from "@/server/errors";
import { publicRoute, readJson } from "@/server/http";

// Shape only; `registerWithPassword` enforces the email and password rules (422).
const bodySchema = z.object({
  email: z.string().max(320),
  password: z.string().max(1024),
  name: z.string().max(200).optional(),
  setupCode: z.string().max(64).optional(),
});

export const POST = publicRoute(async (req) => {
  const body = await readJson(req, bodySchema);
  const ip = clientIp(req.headers);
  const signUpKey: ThrottleKey = { kind: "REGISTER_IP", value: ip };
  const setupKey: ThrottleKey = { kind: "SETUP_CODE_IP", value: ip };
  const withCode = Boolean(body.setupCode?.trim());
  // Every sign-up attempt from an IP counts, successful or not; a setup-code attempt counts only when
  // the code is wrong. Checked and counted in one locked step (no parallel burst past the limit).
  const [, setupAttempt] = await reserveAttempts(withCode ? [signUpKey, setupKey] : [signUpKey]);
  let result: Awaited<ReturnType<typeof registerWithPassword>>;
  try {
    result = await registerWithPassword(body);
  } catch (error) {
    if (setupAttempt && !(error instanceof AppError && error.code === "INVALID_SETUP_CODE")) await releaseAttempts([setupAttempt]);
    throw error;
  }
  if (setupAttempt) await releaseAttempts([setupAttempt]);
  const { userId, claimedLegacy } = result;
  const res = NextResponse.json({ ok: true, claimedLegacy }, { status: 201 });
  await startUserSession(res, req, userId);
  await sendWelcomeVerification(userId, req.headers, req.nextUrl);
  return res;
});
