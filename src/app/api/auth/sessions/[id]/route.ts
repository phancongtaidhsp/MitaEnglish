import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/server/auth/cookies";
import { revokeUserSession } from "@/server/auth/session";
import { route } from "@/server/http";

/** `id` is the opaque handle from GET /api/auth/sessions; another user's session is a 404. */
export const DELETE = route<{ id: string }>(async (_req, { id }, user) => {
  const { current } = await revokeUserSession(user.id, id, user.sessionId);
  const res = NextResponse.json({ ok: true, current });
  if (current) clearSessionCookie(res);
  return res;
});
