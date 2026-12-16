/**
 * Email normalization shared by the app and the `admin:promote` script (which runs without the
 * `react-server` condition, so this module must not import `server-only` or the Prisma client).
 */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** `.invalid` is reserved for the pre-created legacy owner and can never be signed up. */
export function isReservedEmail(normalized: string): boolean {
  return normalized.endsWith(".invalid");
}
