import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/server/auth/cookies";
import { invalidateSession } from "@/server/auth/session";
import { route } from "@/server/http";

export const POST = route(async (_req, _params, user) => {
  await invalidateSession(user.sessionId);
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
});
