import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { prisma, withWriteLock } from "@/server/db";
import { notFound } from "@/server/errors";
import { SESSION_COOKIE } from "./constants";
import type { AuthUser, Role } from "./types";

export { SESSION_COOKIE };
export const SESSION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_MS = SESSION_DAYS * DAY_MS;
/** Sessions with fewer than this many milliseconds left are extended to a full SESSION_DAYS. */
const RENEW_BELOW_MS = 15 * DAY_MS;
/** `lastSeenAt` is written at most once per this interval per session. */
const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;
const USER_AGENT_MAX = 200;

/** The DB only ever stores this hash; the raw token lives in the cookie. */
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(
  userId: string,
  userAgent: string | null,
  now: Date = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_MS);
  await withWriteLock(() =>
    prisma.authSession.create({
      data: {
        id: hashToken(token),
        userId,
        createdAt: now,
        lastSeenAt: now,
        expiresAt,
        userAgent: userAgent ? userAgent.slice(0, USER_AGENT_MAX) : null,
      },
    }),
  );
  return { token, expiresAt };
}

export interface ValidatedSession {
  user: AuthUser;
  expiresAt: Date;
  /** True when this call extended `expiresAt`, so the cookie should be re-sent. */
  renewed: boolean;
}

export interface ValidateOptions {
  /**
   * Extend the session when fewer than 15 days remain (default true). Pass false where the
   * caller cannot re-send the cookie (pages), so the renewal is left to the next API call,
   * whose route wrapper refreshes the cookie with the new expiry.
   */
  renew?: boolean;
}

/**
 * Resolve a session token to its user. Returns null when the session is missing or expired
 * (an expired row is deleted), or when the user is disabled or is the unclaimed legacy owner.
 * Extends the session when fewer than 15 days remain (unless `renew: false`) and throttles
 * `lastSeenAt` writes.
 */
export async function validateSession(token: string, now: Date = new Date(), opts: ValidateOptions = {}): Promise<ValidatedSession | null> {
  if (!token) return null;
  const id = hashToken(token);
  const session = await prisma.authSession.findUnique({ where: { id }, include: { user: true } });
  if (!session) return null;

  if (session.expiresAt.getTime() <= now.getTime()) {
    await withWriteLock(() => prisma.authSession.deleteMany({ where: { id } }));
    return null;
  }
  const u = session.user;
  if (u.disabledAt !== null || u.claimedAt === null) return null;

  let expiresAt = session.expiresAt;
  const renewed = (opts.renew ?? true) && expiresAt.getTime() - now.getTime() < RENEW_BELOW_MS;
  const touch = now.getTime() - session.lastSeenAt.getTime() >= LAST_SEEN_THROTTLE_MS;
  if (renewed || touch) {
    if (renewed) expiresAt = new Date(now.getTime() + SESSION_MS);
    // updateMany: the row may have been deleted concurrently (logout in another tab).
    await withWriteLock(() =>
      prisma.authSession.updateMany({ where: { id }, data: { lastSeenAt: now, ...(renewed ? { expiresAt } : {}) } }),
    );
  }

  return {
    user: {
      id: u.id,
      email: u.email,
      name: u.name,
      image: u.image,
      role: u.role as Role,
      aiAccess: u.aiAccess,
      hasPassword: u.passwordHash !== null,
      emailVerified: u.emailVerified !== null,
      sessionId: id,
    },
    expiresAt,
    renewed,
  };
}

export async function validateSessionToken(token: string, now: Date = new Date(), opts: ValidateOptions = {}): Promise<AuthUser | null> {
  return (await validateSession(token, now, opts))?.user ?? null;
}

export async function invalidateSession(sessionId: string): Promise<void> {
  await withWriteLock(() => prisma.authSession.deleteMany({ where: { id: sessionId } }));
}

/** Delete the session a raw cookie token refers to, whoever it belongs to (no-op when unknown). */
export async function invalidateSessionToken(token: string): Promise<void> {
  if (!token) return;
  await invalidateSession(hashToken(token));
}

/** Sign the user out everywhere, optionally keeping the session the request came from. */
export async function invalidateUserSessions(userId: string, exceptSessionId?: string): Promise<void> {
  await withWriteLock(() =>
    prisma.authSession.deleteMany({
      where: { userId, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
    }),
  );
}

/**
 * Opaque, non-reversible handle for a session row. The row id is the token hash, which is never
 * sent to the browser; the account page addresses sessions by this handle instead.
 */
export function sessionHandle(sessionId: string): string {
  return createHash("sha256").update(`${sessionId}:handle`).digest("hex").slice(0, 16);
}

export interface SessionSummary {
  /** `sessionHandle(row id)`, never the row id itself. */
  id: string;
  createdAt: Date;
  lastSeenAt: Date;
  userAgent: string | null;
  current: boolean;
}

/** The user's unexpired sessions, most recently used first. */
export async function listUserSessions(userId: string, currentSessionId: string, now: Date = new Date()): Promise<SessionSummary[]> {
  const rows = await prisma.authSession.findMany({
    where: { userId, expiresAt: { gt: now } },
    orderBy: { lastSeenAt: "desc" },
    select: { id: true, createdAt: true, lastSeenAt: true, userAgent: true },
  });
  return rows.map((r) => ({
    id: sessionHandle(r.id),
    createdAt: r.createdAt,
    lastSeenAt: r.lastSeenAt,
    userAgent: r.userAgent,
    current: r.id === currentSessionId,
  }));
}

/**
 * Sign out one of the user's own sessions by its handle. Sessions of other users are never
 * matched, so their handles are reported as not found. Returns whether it was the caller's own.
 */
export async function revokeUserSession(userId: string, handle: string, currentSessionId: string): Promise<{ current: boolean }> {
  const rows = await prisma.authSession.findMany({ where: { userId }, select: { id: true } });
  const match = rows.find((r) => sessionHandle(r.id) === handle);
  if (!match) throw notFound("Session");
  await withWriteLock(() => prisma.authSession.deleteMany({ where: { id: match.id, userId } }));
  return { current: match.id === currentSessionId };
}

export interface SessionCookieOptions {
  httpOnly: true;
  sameSite: "lax";
  path: "/";
  secure: boolean;
  expires: Date;
}

/** Options for `response.cookies.set(SESSION_COOKIE, token, options)`. */
export function sessionCookieOptions(expiresAt: Date): SessionCookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: (process.env.APP_URL ?? "").startsWith("https://"),
    expires: expiresAt,
  };
}
