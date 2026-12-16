const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF guard: mutating requests must carry an Origin header equal to the app origin
 * (the origin of `appUrl` when set, otherwise the request's own origin).
 *
 * The request's own origin is taken from the Host header when present: NextRequest's
 * `nextUrl` rewrites loopback hosts (127.0.0.1, [::1]) to "localhost", while the browser
 * sends the origin it actually used.
 */
export function isSameOriginWrite(method: string, headers: Headers, requestUrl: URL, appUrl?: string): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  const origin = headers.get("origin");
  if (!origin) return false;
  let expected: string;
  try {
    const host = headers.get("host");
    expected = appUrl ? new URL(appUrl).origin : host ? new URL(`${requestUrl.protocol}//${host}`).origin : requestUrl.origin;
  } catch {
    return false;
  }
  return origin === expected;
}
