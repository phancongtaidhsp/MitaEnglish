import { NextResponse, type NextRequest } from "next/server";
import { setOAuthCookies } from "@/server/auth/cookies";
import { createGoogleAuthorization, googleConfigured } from "@/server/auth/google";
import { appOrigin } from "@/server/auth/origin";
import { safeNextPath } from "@/server/auth/redirect";
import { notFound } from "@/server/errors";
import { publicRoute } from "@/server/http";

function startAuthorization(req: NextRequest, next: string | null | undefined) {
  if (!googleConfigured()) throw notFound("Page");
  const { url, state, codeVerifier } = createGoogleAuthorization(appOrigin(req.headers, req.nextUrl, process.env.APP_URL));
  return { url, cookies: { state, codeVerifier, next: safeNextPath(next) } };
}

/** `GET /api/auth/google?next=/path`: redirect to Google's consent screen. */
export const GET = publicRoute(async (req) => {
  const { url, cookies } = startAuthorization(req, req.nextUrl.searchParams.get("next"));
  const res = NextResponse.redirect(url);
  setOAuthCookies(res, cookies);
  return res;
});
