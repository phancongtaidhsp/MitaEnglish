import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { prisma } from "@/server/db";
import { LEGACY_OWNER_EMAIL, LEGACY_OWNER_ID } from "@/server/auth/constants";
import { hashPassword } from "@/server/auth/password";
import { SESSION_COOKIE, createSession, validateSessionToken } from "@/server/auth/session";
import type { AuthUser, Role } from "@/server/auth/types";
import { getSessionState, performItemAction } from "@/server/session/service";
import type { ItemPayload } from "@/server/session/types";
import { TABLES } from "@/server/backup/service";
import { seedReferenceData, seedVocabulary } from "@/server/seed/run-seed";
import { loadSeedEntries } from "@/server/seed/load-seed";

export { LEGACY_OWNER_ID };
/** Test-only credentials of the claimed legacy owner, the admin fixture of integration tests. */
export const TEST_ADMIN_EMAIL = "admin@example.com";
export const TEST_ADMIN_PASSWORD = "admin-test-password";
export const TEST_USER_PASSWORD = "user-test-password";
export const TEST_ORIGIN = "http://127.0.0.1:3000";

// scrypt is deliberately slow: hash each fixed test password once per test file.
const hashCache = new Map<string, Promise<string>>();
const cachedHash = (password: string) => {
  if (!hashCache.has(password)) hashCache.set(password, hashPassword(password));
  return hashCache.get(password)!;
};

/**
 * Wipe every table in the isolated integration database, including the auth tables, then
 * re-create `legacy-owner`. By default it is a claimed admin (TEST_ADMIN_EMAIL /
 * TEST_ADMIN_PASSWORD); `claimLegacy: false` leaves it unclaimed exactly as the migration does.
 */
export async function resetDatabase(opts: { claimLegacy?: boolean } = {}) {
  for (const t of [...TABLES].reverse()) {
    await (prisma as unknown as Record<string, { deleteMany: () => Promise<unknown> }>)[t.name]!.deleteMany();
  }
  await prisma.aIResponseCache.deleteMany();
  await prisma.authSession.deleteMany();
  await prisma.authAttempt.deleteMany();
  await prisma.emailToken.deleteMany();
  await prisma.oAuthAccount.deleteMany();
  await prisma.systemSetting.deleteMany();
  // Cascades to every remaining per-user row (e.g. UserCategoryPref).
  await prisma.user.deleteMany();
  const claimed = opts.claimLegacy ?? true;
  await prisma.user.create({
    data: claimed
      ? {
          id: LEGACY_OWNER_ID,
          email: TEST_ADMIN_EMAIL,
          role: "ADMIN",
          passwordHash: await cachedHash(TEST_ADMIN_PASSWORD),
          claimedAt: new Date(),
        }
      : { id: LEGACY_OWNER_ID, email: LEGACY_OWNER_EMAIL, role: "ADMIN" },
  });
}

let userCounter = 0;

/**
 * Create a claimed user with an open session. `password: null` makes a Google-only account;
 * otherwise the password defaults to TEST_USER_PASSWORD.
 */
export async function createTestUser(
  opts: { email?: string; role?: Role; aiAccess?: boolean; password?: string | null } = {},
): Promise<AuthUser & { token: string }> {
  const password = opts.password === undefined ? TEST_USER_PASSWORD : opts.password;
  const row = await prisma.user.create({
    data: {
      email: opts.email ?? `user-${Date.now()}-${++userCounter}@example.com`,
      role: opts.role ?? "USER",
      aiAccess: opts.aiAccess ?? false,
      passwordHash: password === null ? null : await cachedHash(password),
      claimedAt: new Date(),
    },
  });
  const { token } = await createSession(row.id, "vitest");
  const user = await validateSessionToken(token);
  if (!user) throw new Error("createTestUser: session did not validate");
  return { ...user, token };
}

/** Same-origin API request carrying the user's session cookie. */
export function authedRequest(user: { token: string }, method: string, path: string, body?: unknown): NextRequest {
  // Like a browser: Host + Origin of the real address (NextRequest rewrites 127.0.0.1 to localhost in nextUrl).
  const headers: Record<string, string> = {
    cookie: `${SESSION_COOKIE}=${user.token}`,
    origin: TEST_ORIGIN,
    host: new URL(TEST_ORIGIN).host,
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`${TEST_ORIGIN}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

/** Reset and seed reference data plus `count` seed vocabulary entries. */
export async function seedTestData(count = 24) {
  await resetDatabase();
  await seedReferenceData(prisma);
  const all = loadSeedEntries();
  // Always include the reference entry "mitigate", then fill up to `count`.
  const entries = [all.find((e) => e.doc?.headword === "mitigate")!, ...all.filter((e) => e.doc?.headword !== "mitigate")].slice(0, count);
  await seedVocabulary(prisma, entries);
  return entries;
}

export async function vocabId(headword: string) {
  const v = await prisma.vocabulary.findFirstOrThrow({ where: { headword } });
  return v.id;
}

let counter = 0;
export const requestId = (prefix = "req") => `${prefix}-${Date.now()}-${++counter}`;

/** Answer the current item using the stored answer key; `wrong` answers objective items incorrectly. */
export async function answerCurrent(userId: string, sessionId: string, wrong = false) {
  const state = await getSessionState(userId, sessionId);
  const current = state.current;
  if (!current) return false;
  const item = await prisma.learningSessionItem.findUniqueOrThrow({ where: { id: current.id } });
  const payload = item.payload as unknown as ItemPayload;
  if (payload.kind === "INTRODUCE") {
    await performItemAction(userId, sessionId, item.id, { action: "complete" });
  } else if (payload.kind === "FLASHCARD") {
    await performItemAction(userId, sessionId, item.id, { action: "review", rating: wrong ? 1 : 3, clientRequestId: requestId() });
  } else if (payload.kind === "REVIEW_BLOCK") {
    const block = (current as { reviewBlock?: { done: boolean; card?: { cardId: string } } }).reviewBlock!;
    if (block.done || !block.card) await performItemAction(userId, sessionId, item.id, { action: "finish-block" });
    else
      await performItemAction(userId, sessionId, item.id, {
        action: "review",
        rating: 3,
        cardId: block.card.cardId,
        clientRequestId: requestId(),
      });
  } else {
    const p = payload.exercise.private;
    if (p.kind === "subjective") {
      if (item.optional) await performItemAction(userId, sessionId, item.id, { action: "skip" });
      else await performItemAction(userId, sessionId, item.id, { action: "self", correct: !wrong, clientRequestId: requestId() });
      return true;
    }
    const answer =
      p.kind === "choice"
        ? wrong
          ? (p.correctIndex + 1) % 4
          : p.correctIndex
        : p.kind === "text"
          ? wrong
            ? "zzzz"
            : p.accepted[0]
          : p.kind === "blanks"
            ? p.accepted.map((a) => (wrong ? "zzzz" : a[0]))
            : p.kind === "sentence"
              ? wrong
                ? "zzzz"
                : p.accepted[0]
              : p.pairs;
    await performItemAction(userId, sessionId, item.id, { action: "answer", answer, clientRequestId: requestId() });
  }
  return true;
}

// ───────────────────────── Route discovery ─────────────────────────

export const API_DIR = path.join(process.cwd(), "src/app/api");
export const HTTP_METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
export type RouteHandler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;

/** Every `route.ts` below `dir` (default: all of src/app/api), as absolute paths. */
export function routeFiles(dir = API_DIR): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return routeFiles(full);
      return name === "route.ts" ? [full] : [];
    });
}

/** URL pattern of a route file: `src/app/api/collections/[id]/route.ts` → `/api/collections/[id]`. */
export function routePattern(file: string): string {
  const rel = path.relative(path.join(process.cwd(), "src/app"), path.dirname(file)).replace(/\\/g, "/");
  return `/${rel}`;
}

/** The route module behind a URL pattern (`/api/collections/[id]`). */
export async function routeModule(pattern: string): Promise<Partial<Record<HttpMethod, RouteHandler>>> {
  return (await import(/* @vite-ignore */ path.join(process.cwd(), "src/app", pattern, "route.ts"))) as Partial<
    Record<HttpMethod, RouteHandler>
  >;
}

/** The HTTP methods a route file exports. */
export async function exportedMethods(file: string): Promise<HttpMethod[]> {
  const mod = await routeModule(routePattern(file));
  return HTTP_METHODS.filter((m) => typeof mod[m] === "function");
}
