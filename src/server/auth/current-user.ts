import "server-only";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { safeNextPath } from "./redirect";
import { SESSION_COOKIE, validateSessionToken } from "./session";
import type { Actor, AuthUser } from "./types";

/** Header set by `src/proxy.ts` with the requested path + query, used for the login redirect. */
export const PATH_HEADER = "x-vf-path";

export async function getUserFromRequest(req: NextRequest): Promise<AuthUser | null> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  return token ? validateSessionToken(token) : null;
}

/** Current user for server components and server actions. */
export async function getCurrentUser(): Promise<AuthUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? validateSessionToken(token) : null;
}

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
