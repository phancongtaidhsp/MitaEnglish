import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { PATH_HEADER } from "./constants";
import { safeNextPath } from "./redirect";
import { SESSION_COOKIE, validateSessionToken } from "./session";
import type { Actor, AuthUser } from "./types";

export { PATH_HEADER };

/**
 * These helpers cannot re-send the cookie, so they never renew the session (renewing here
 * would extend the DB row while the browser cookie keeps its old expiry). Renewal happens in
 * the route wrappers of `src/server/http.ts`, which refresh the cookie at the same time.
 */
export async function getUserFromRequest(req: NextRequest): Promise<AuthUser | null> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  return token ? validateSessionToken(token, new Date(), { renew: false }) : null;
}

/**
 * Current user for server components and server actions. Memoized per request (React `cache`),
 * so a layout and its page validate the session once.
 */
export const getCurrentUser = cache(async (): Promise<AuthUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? validateSessionToken(token, new Date(), { renew: false }) : null;
});

/** Pages: the signed-in user, or a redirect to `/login?next=<current path>`. */
export async function requirePageUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (user) return user;
  const path = (await headers()).get(PATH_HEADER) ?? "/";
  redirect(`/login?next=${encodeURIComponent(safeNextPath(path))}`);
}

/** Pages: admins only; everyone else sees a 404 so the page's existence is not revealed. */
export async function requirePageAdmin(): Promise<AuthUser> {
  const user = await requirePageUser();
  if (user.role !== "ADMIN") notFound();
  return user;
}

export function canUseAi(u: Actor): boolean {
  return u.role === "ADMIN" || u.aiAccess;
}
