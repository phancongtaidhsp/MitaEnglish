import { NextResponse, type NextRequest } from "next/server";
import type { z } from "zod";
import { AIError } from "@/server/ai/provider";
import { isSameOriginWrite } from "@/server/auth/origin";
import { SESSION_COOKIE, sessionCookieOptions, validateSession } from "@/server/auth/session";
import type { AuthUser } from "@/server/auth/types";
import { badRequest, forbidden, toErrorResponse, unauthorized } from "@/server/errors";
import { errorFields, logger } from "@/server/logger";

type Params = Record<string, string>;
export interface RouteCtx<P extends Params = Params> {
  params: Promise<P>;
}

const AI_STATUS: Record<AIError["code"], number> = {
  AI_DISABLED: 409,
  AI_NOT_ALLOWED: 403,
  AI_BUDGET_EXCEEDED: 402,
  AI_TIMEOUT: 504,
  AI_RATE_LIMITED: 429,
  AI_PROVIDER_ERROR: 502,
  AI_INVALID_OUTPUT: 502,
  AI_REFUSED: 422,
};

type Access = "user" | "admin" | "public";

/**
 * Re-send the session cookie after `validateSession` extended the session, unless the
 * handler already set or cleared it (sign-in, sign-out).
 */
function refreshSessionCookie(response: Response, token: string, expiresAt: Date) {
  if (response.headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=`))) return;
  if (response instanceof NextResponse) {
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
    return;
  }
  const serialized = new NextResponse(null);
  serialized.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(expiresAt));
  try {
    for (const c of serialized.headers.getSetCookie()) response.headers.append("set-cookie", c);
  } catch {
    // Immutable headers (e.g. Response.redirect): the cookie is refreshed on a later request.
  }
}

function wrap<P extends Params, U extends AuthUser | null>(access: Access, fn: (req: NextRequest, params: P, user: U) => Promise<unknown>) {
  return async (req: NextRequest, ctx: RouteCtx<P>) => {
    let userId: string | undefined;
    try {
      // CSRF: runs before authentication so a valid cookie never helps a cross-site write.
      if (!isSameOriginWrite(req.method, req.headers, req.nextUrl, process.env.APP_URL)) {
        throw forbidden("FORBIDDEN", "Cross-origin requests are not allowed.");
      }
      const token = req.cookies.get(SESSION_COOKIE)?.value;
      const session = token ? await validateSession(token) : null;
      const user = session?.user ?? null;
      userId = user?.id;
      if (access !== "public" && !user) throw unauthorized();
      if (access === "admin" && user?.role !== "ADMIN") throw forbidden();

      const params = ctx?.params ? await ctx.params : ({} as P);
      const result = await fn(req, params, user as U);
      const response = result instanceof Response ? result : NextResponse.json(result ?? { ok: true });
      if (session?.renewed && token) refreshSessionCookie(response, token, session.expiresAt);
      return response;
    } catch (error) {
      if (error instanceof AIError) {
        return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: AI_STATUS[error.code] });
      }
      const { status, body } = toErrorResponse(error);
      if (status >= 500) {
        logger.error("api.error", {
          path: req.nextUrl.pathname,
          method: req.method,
          ...(userId ? { userId } : {}),
          ...errorFields(error),
        });
      }
      const retryAfter = (body.error.details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
      const headers = status === 429 && typeof retryAfter === "number" ? { "retry-after": String(retryAfter) } : undefined;
      return NextResponse.json(body, { status, headers });
    }
  };
}

/**
 * Wrap a route handler that requires a signed-in user: same-origin check for writes,
 * session lookup (401 without one), centralized error handling and JSON responses.
 */
export function route<P extends Params = Params>(fn: (req: NextRequest, params: P, user: AuthUser) => Promise<unknown>) {
  return wrap<P, AuthUser>("user", fn);
}

/** Like `route()`, but only for admins (403 for everyone else). */
export function adminRoute<P extends Params = Params>(fn: (req: NextRequest, params: P, user: AuthUser) => Promise<unknown>) {
  return wrap<P, AuthUser>("admin", fn);
}

/** Like `route()`, but works without a session (`user` is then null). Writes still need a same-origin request. */
export function publicRoute<P extends Params = Params>(fn: (req: NextRequest, params: P, user: AuthUser | null) => Promise<unknown>) {
  return wrap<P, AuthUser | null>("public", fn);
}

export async function readJson<T extends z.ZodType>(req: NextRequest, schema: T): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw badRequest("Request body must be valid JSON");
  }
  return schema.parse(body);
}

export function searchParams(req: NextRequest): Record<string, string> {
  return Object.fromEntries(req.nextUrl.searchParams.entries());
}
