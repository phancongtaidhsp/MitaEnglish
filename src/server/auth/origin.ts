const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF guard: mutating requests must carry an Origin header equal to the app origin
 * (the origin of `appUrl` when set, otherwise the request's own origin).
 */
export function isSameOriginWrite(method: string, headers: Headers, requestUrl: URL, appUrl?: string): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  const origin = headers.get("origin");
  if (!origin) return false;
  let expected: string;
  try {
    expected = appUrl ? new URL(appUrl).origin : requestUrl.origin;
  } catch {
    return false;
  }
  return origin === expected;
}
