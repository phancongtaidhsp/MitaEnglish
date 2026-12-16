import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/server/auth/cookies";
import { SESSION_COOKIE, invalidateSessionToken } from "@/server/auth/session";
import { publicRoute } from "@/server/http";

/**
 * Sign out. Public so a stale cookie (expired session, disabled account) can always be cleared:
 * deletes the session row the cookie maps to, if any, and always clears the cookie. Still
 * same-origin guarded like every write.
 */
export const POST = publicRoute(async (req) => {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token) await invalidateSessionToken(token);
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
});
