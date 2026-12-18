import { assertNotThrottled, clientIp } from "@/server/auth/throttle";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { setOAuthCookies } from "@/server/auth/cookies";
import { createGoogleAuthorization, googleConfigured } from "@/server/auth/google";
import { appOrigin } from "@/server/auth/origin";
import { safeNextPath } from "@/server/auth/redirect";
import { notFound } from "@/server/errors";
import { publicRoute, readJson } from "@/server/http";

function startAuthorization(req: NextRequest, next: string | null | undefined, setupCode?: string) {
  if (!googleConfigured()) throw notFound("Page");
  const { url, state, codeVerifier } = createGoogleAuthorization(appOrigin(req.headers, req.nextUrl, process.env.APP_URL));
  return { url, cookies: { state, codeVerifier, next: safeNextPath(next), setupCode } };
}

/** `GET /api/auth/google?next=/path`: redirect to Google's consent screen. */
export const GET = publicRoute(async (req) => {
  const { url, cookies } = startAuthorization(req, req.nextUrl.searchParams.get("next"));
  const res = NextResponse.redirect(url);
  setOAuthCookies(res, cookies);
  return res;
});

const postSchema = z.object({ next: z.string().max(2048).optional(), setupCode: z.string().max(64).optional() });

/**
 * `POST /api/auth/google` `{ next?, setupCode? }` → `{ url }`: same as GET, for the register page,
 * so the setup code travels in an httpOnly cookie instead of a URL. The page then navigates to `url`.
 */
export const POST = publicRoute(async (req) => {
  const body = await readJson(req, postSchema);
  const setupCode = body.setupCode?.trim() || undefined;
  if (setupCode) await assertNotThrottled([{ kind: "SETUP_CODE_IP", value: clientIp(req.headers) }]);
  const { url, cookies } = startAuthorization(req, body.next, setupCode);
  const res = NextResponse.json({ url: url.toString() });
  setOAuthCookies(res, cookies);
  return res;
});
