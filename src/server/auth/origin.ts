const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * The origin the app is served from: the origin of `appUrl` when set, otherwise the request's
 * own origin.
 *
 * The request's own origin is taken from the Host header when present: NextRequest's
 * `nextUrl` rewrites loopback hosts (127.0.0.1, [::1]) to "localhost", while the browser
 * uses (and sends) the origin it actually typed. Throws on a malformed `appUrl` or Host.
 */
export function appOrigin(headers: Headers, requestUrl: URL, appUrl?: string): string {
  if (appUrl) return new URL(appUrl).origin;
  const host = headers.get("host");
  return host ? new URL(`${requestUrl.protocol}//${host}`).origin : requestUrl.origin;
}

/**
 * CSRF guard: mutating requests must carry an Origin header equal to the app origin
 * (see `appOrigin`).
 */
export function isSameOriginWrite(method: string, headers: Headers, requestUrl: URL, appUrl?: string): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  const origin = headers.get("origin");
  if (!origin) return false;
  let expected: string;
  try {
    expected = appOrigin(headers, requestUrl, appUrl);
  } catch {
    return false;
  }
  return origin === expected;
}
