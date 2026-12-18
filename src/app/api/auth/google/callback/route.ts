import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { signInWithGoogle } from "@/server/auth/accounts";
import {
  OAUTH_NEXT_COOKIE,
  OAUTH_SETUP_COOKIE,
  OAUTH_STATE_COOKIE,
  OAUTH_VERIFIER_COOKIE,
  clearOAuthCookies,
  startUserSession,
} from "@/server/auth/cookies";
import { exchangeGoogleCode, googleConfigured } from "@/server/auth/google";
import { appOrigin } from "@/server/auth/origin";
import { safeNextPath } from "@/server/auth/redirect";
import { clientIp, recordAttempts } from "@/server/auth/throttle";
import { AppError, notFound } from "@/server/errors";
import { publicRoute } from "@/server/http";
import { logger } from "@/server/logger";

function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Google redirects here with `code` and `state`. Any failure (state mismatch, missing cookie,
 * denied consent, failed exchange, unverified email, disabled account) sends the browser to
 * `/login?error=google`; success creates a session and redirects to the saved `next` path.
 */
export const GET = publicRoute(async (req) => {
  if (!googleConfigured()) throw notFound("Page");
  const origin = appOrigin(req.headers, req.nextUrl, process.env.APP_URL);
  const fail = () => {
    const res = NextResponse.redirect(new URL("/login?error=google", origin));
    clearOAuthCookies(res);
    return res;
  };

  const query = req.nextUrl.searchParams;
  const code = query.get("code");
  const state = query.get("state");
  const savedState = req.cookies.get(OAUTH_STATE_COOKIE)?.value;
  const verifier = req.cookies.get(OAUTH_VERIFIER_COOKIE)?.value;
  if (query.get("error") || !code || !state || !savedState || !verifier || !sameState(state, savedState)) return fail();

  try {
    const identity = await exchangeGoogleCode(code, verifier, origin);
    const { userId } = await signInWithGoogle(identity, req.cookies.get(OAUTH_SETUP_COOKIE)?.value || undefined);
    const res = NextResponse.redirect(new URL(safeNextPath(req.cookies.get(OAUTH_NEXT_COOKIE)?.value), origin));
    clearOAuthCookies(res);
    await startUserSession(res, req, userId);
    return res;
  } catch (error) {
    if (error instanceof AppError && error.code === "INVALID_SETUP_CODE") {
      await recordAttempts([{ kind: "SETUP_CODE_IP", value: clientIp(req.headers) }]);
    }
    // Name and code only: messages could carry provider details.
    logger.warn("auth.google.failed", {
      errorName: error instanceof Error ? error.name : typeof error,
      ...(error instanceof AppError ? { code: error.code } : {}),
    });
    return fail();
  }
});
