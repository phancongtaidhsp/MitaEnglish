import "server-only";
import { createHash } from "node:crypto";
import { prisma, withWriteLock } from "@/server/db";
import { AppError } from "@/server/errors";

/**
 * Throttling for sign-in, sign-up and the admin setup code (phase 2a), and for emails (phase 2b).
 *
 * Attempts are `AuthAttempt` rows keyed by a SHA-256 of the normalized email, the client IP, or the
 * (email, IP) pair; no raw emails or addresses are stored. A key is blocked while it has `max` or
 * more attempts inside its sliding window, and the block lifts on its own.
 *
 * The tight limit is on the (email, IP) pair: someone guessing a password from one address is
 * stopped after 5 tries, while the real owner signing in from their own address is not affected.
 * The email-only limit is a looser backstop against guessing from many addresses; keeping a person
 * out of their account that way takes a sustained flood rather than 5 wrong passwords.
 */
export const THROTTLE_LIMITS = {
  LOGIN_PAIR: { max: 5, windowMs: 15 * 60_000 },
  LOGIN_EMAIL: { max: 50, windowMs: 15 * 60_000 },
  LOGIN_IP: { max: 20, windowMs: 15 * 60_000 },
  REGISTER_IP: { max: 10, windowMs: 60 * 60_000 },
  SETUP_CODE_IP: { max: 5, windowMs: 15 * 60_000 },
  // Emails (phase 2b): every request counts, sent or not, so nobody can flood an inbox.
  RESET_EMAIL: { max: 5, windowMs: 60 * 60_000 },
  RESET_IP: { max: 10, windowMs: 60 * 60_000 },
  // Confirmation emails per address: also covers sign-up → delete → sign-up loops aimed at one inbox.
  VERIFY_SEND_EMAIL: { max: 5, windowMs: 60 * 60_000 },
} as const;

export type AttemptKind = keyof typeof THROTTLE_LIMITS;
export interface ThrottleKey {
  kind: AttemptKind;
  /** The raw email, IP or "email|ip" pair; hashed before it touches the database. */
  value: string;
}

/** Rows older than this are deleted whenever an attempt is recorded. */
const RETENTION_MS = 24 * 60 * 60_000;
/**
 * Hard cap on stored attempts: a flood from spoofed addresses could otherwise grow the table without
 * limit inside the 24 hours. Past it the oldest rows go first; the newest (the ones limits use) stay.
 */
export const MAX_ATTEMPT_ROWS = 100_000;

/** Delete the oldest attempts beyond `max` rows. Call inside the write lock. */
export async function pruneAttempts(max = MAX_ATTEMPT_ROWS): Promise<number> {
  const total = await prisma.authAttempt.count();
  if (total <= max) return 0;
  const overflow = await prisma.authAttempt.findMany({
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: total - max,
    select: { id: true },
  });
  const { count } = await prisma.authAttempt.deleteMany({ where: { id: { in: overflow.map((r) => r.id) } } });
  return count;
}

export function hashKey(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** The three sign-in keys for a password check by `email` (normalized) from `ip`. */
export function signInKeys(email: string, ip: string): ThrottleKey[] {
  return [
    { kind: "LOGIN_PAIR", value: `${email}|${ip}` },
    { kind: "LOGIN_EMAIL", value: email },
    { kind: "LOGIN_IP", value: ip },
  ];
}

/**
 * The client address from `X-Forwarded-For`. Next.js fills the header with the socket address only
 * when it is absent and never appends to it. A trusted proxy (e.g. an AWS load balancer) appends the
 * address it saw, so with `TRUST_PROXY_HOPS` = N the client is the N-th entry from the right.
 * With 0 (no proxy) the last entry is used: the socket address, or whatever the client sent, so
 * the per-IP limits can be dodged (or aimed at someone else's address) without a trusted proxy.
 */
export function clientIp(headers: Headers): string {
  const entries = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (entries.length === 0) return "unknown";
  const parsed = Number.parseInt(process.env.TRUST_PROXY_HOPS ?? "0", 10);
  const hops = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  return entries[Math.max(0, entries.length - hops)]!;
}

/**
 * Seconds until fewer than `max` of `attempts` are inside the window (0 = not blocked).
 * `attempts` may be in any order and may include attempts outside the window.
 */
export function retryAfterSeconds(attempts: Date[], limit: { max: number; windowMs: number }, now = new Date()): number {
  const inWindow = attempts
    .map((d) => d.getTime())
    .filter((t) => t > now.getTime() - limit.windowMs)
    .sort((a, b) => b - a);
  if (inWindow.length < limit.max) return 0;
  const releasing = inWindow[limit.max - 1]!;
  return Math.max(1, Math.ceil((releasing + limit.windowMs - now.getTime()) / 1000));
}

/** Throws 429 `TOO_MANY_ATTEMPTS` (with `details.retryAfterSeconds`) when any key is blocked. */
export async function assertNotThrottled(keys: ThrottleKey[], now = new Date()): Promise<void> {
  let wait = 0;
  for (const { kind, value } of keys) {
    const limit = THROTTLE_LIMITS[kind];
    const rows = await prisma.authAttempt.findMany({
      where: { kind, key: hashKey(value), createdAt: { gt: new Date(now.getTime() - limit.windowMs) } },
      select: { createdAt: true },
      orderBy: { createdAt: "desc" },
      take: limit.max,
    });
    wait = Math.max(
      wait,
      retryAfterSeconds(
        rows.map((r) => r.createdAt),
        limit,
        now,
      ),
    );
  }
  if (wait > 0) {
    const minutes = Math.ceil(wait / 60);
    throw new AppError("TOO_MANY_ATTEMPTS", `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`, 429, {
      retryAfterSeconds: wait,
    });
  }
}

async function insertAttempts(keys: ThrottleKey[], now: Date): Promise<string[]> {
  const rows = await prisma.$transaction([
    ...keys.map(({ kind, value }) =>
      prisma.authAttempt.create({ data: { kind, key: hashKey(value), createdAt: now }, select: { id: true } }),
    ),
    prisma.authAttempt.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - RETENTION_MS) } } }),
  ]);
  await pruneAttempts();
  return (rows.slice(0, keys.length) as { id: string }[]).map((r) => r.id);
}

/**
 * Check the keys and, in the same write-locked step, record one attempt for each, so parallel
 * requests cannot all pass the check before any of them is counted. Returns the new row ids (in
 * key order): call `releaseAttempts` with the ones that turned out not to be failures.
 */
export async function reserveAttempts(keys: ThrottleKey[], now = new Date()): Promise<string[]> {
  return withWriteLock(async () => {
    await assertNotThrottled(keys, now);
    return insertAttempts(keys, now);
  });
}

/** Undo reserved attempts that were not failures (e.g. the password was right). */
export async function releaseAttempts(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await withWriteLock(() => prisma.authAttempt.deleteMany({ where: { id: { in: ids } } }));
}

/** Record one attempt for each key without checking (for failures found after a redirect). */
export async function recordAttempts(keys: ThrottleKey[], now = new Date()): Promise<void> {
  if (keys.length === 0) return;
  await withWriteLock(() => insertAttempts(keys, now));
}

/** Forget the attempts of one key (e.g. an (email, IP) pair after a successful sign-in). */
export async function clearAttempts(key: ThrottleKey): Promise<void> {
  await withWriteLock(() => prisma.authAttempt.deleteMany({ where: { kind: key.kind, key: hashKey(key.value) } }));
}
