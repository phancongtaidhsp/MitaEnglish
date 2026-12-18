import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER, SESSION_COOKIE } from "@/server/auth/constants";
import { appOrigin } from "@/server/auth/origin";

/**
 * Optimistic page guard (no database access): without a session cookie, pages redirect to
 * `/login?next=<path+search>`. With one, the real path is passed to the page in `x-vf-path`
 * (always overwritten, never trusted from the client) so `requirePageUser()` can build the same
 * redirect when the cookie turns out to be stale. The real check is `requirePageUser()` in every page.
 */
export function proxy(req: NextRequest) {
  const path = `${req.nextUrl.pathname}${req.nextUrl.search}`;
  if (!req.cookies.get(SESSION_COOKIE)?.value) {
    // Not `req.url`: NextRequest rewrites 127.0.0.1 to localhost, which would lose the cookie's host.
    let origin = req.nextUrl.origin;
    try {
      origin = appOrigin(req.headers, req.nextUrl, process.env.APP_URL);
    } catch {
      // Malformed Host or APP_URL: fall back to the request URL.
    }
    const url = new URL("/login", origin);
    url.searchParams.set("next", path);
    return NextResponse.redirect(url);
  }
  const headers = new Headers(req.headers);
  headers.set(PATH_HEADER, path);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Not for API routes (they answer 401 themselves), static assets, the public privacy page, the
  // email-link pages (forgot/reset password, confirm email), or the sign-in pages, which decide "already signed in" from a validated session so a stale cookie can never loop.
  matcher: [
    "/((?!api(?:/|$)|_next/static|_next/image|favicon\\.ico$|login(?:/|$)|register(?:/|$)|privacy(?:/|$)|forgot-password(?:/|$)|reset-password(?:/|$)|verify-email(?:/|$)).*)",
  ],
};
