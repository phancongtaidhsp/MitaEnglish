import "server-only";
import type { NextRequest, NextResponse } from "next/server";
import { prisma, withWriteLock } from "@/server/db";
import { SESSION_COOKIE, createSession, invalidateSessionToken, sessionCookieOptions } from "./session";

/**
 * Sign the user in on `res`: a new session (with the request's user agent), `lastLoginAt = now`
 * and the session cookie. A session the request's old cookie still pointed to (of any user) is
 * deleted first, so signing in again never leaves an orphaned session row behind.
 */
export async function startUserSession(res: NextResponse, req: NextRequest, userId: string): Promise<void> {
  const previous = req.cookies.get(SESSION_COOKIE)?.value;
  if (previous) await invalidateSessionToken(previous);
  const now = new Date();
  const { token, expiresAt } = await createSession(userId, req.headers.get("user-agent"), now);
  await withWriteLock(() => prisma.user.update({ where: { id: userId }, data: { lastLoginAt: now } }));
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(new Date(0)), maxAge: 0 });
}

export const OAUTH_STATE_COOKIE = "vf_oauth_state";
export const OAUTH_VERIFIER_COOKIE = "vf_oauth_verifier";
export const OAUTH_NEXT_COOKIE = "vf_oauth_next";
/** Setup code typed on /register before choosing Google, carried to the callback (never in a URL). */
export const OAUTH_SETUP_COOKIE = "vf_oauth_setup";
const OAUTH_COOKIES = [OAUTH_STATE_COOKIE, OAUTH_VERIFIER_COOKIE, OAUTH_NEXT_COOKIE, OAUTH_SETUP_COOKIE];
const OAUTH_MAX_AGE_S = 10 * 60;

function oauthCookieOptions(maxAge: number) {
  // Path covers both /api/auth/google and /api/auth/google/callback, and nothing else.
  return { httpOnly: true, sameSite: "lax" as const, path: "/api/auth/google", secure: sessionCookieOptions(new Date()).secure, maxAge };
}

/** Short-lived (10 minutes) cookies holding the OAuth round-trip state. */
export function setOAuthCookies(
  res: NextResponse,
  values: { state: string; codeVerifier: string; next: string; setupCode?: string | null },
): void {
  const opts = oauthCookieOptions(OAUTH_MAX_AGE_S);
  res.cookies.set(OAUTH_STATE_COOKIE, values.state, opts);
  res.cookies.set(OAUTH_VERIFIER_COOKIE, values.codeVerifier, opts);
  res.cookies.set(OAUTH_NEXT_COOKIE, values.next, opts);
  if (values.setupCode) res.cookies.set(OAUTH_SETUP_COOKIE, values.setupCode, opts);
  else res.cookies.set(OAUTH_SETUP_COOKIE, "", oauthCookieOptions(0));
}

export function clearOAuthCookies(res: NextResponse): void {
  for (const name of OAUTH_COOKIES) res.cookies.set(name, "", oauthCookieOptions(0));
}
