import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import {
  SESSION_COOKIE,
  SESSION_DAYS,
  createSession,
  invalidateSession,
  invalidateUserSessions,
  sessionCookieOptions,
  validateSessionToken,
} from "@/server/auth/session";
import { canUseAi, getUserFromRequest, requirePageAdmin, requirePageUser } from "@/server/auth/current-user";
import { AIError } from "@/server/ai/provider";
import { adminRoute, publicRoute, route } from "@/server/http";
import { verifyPassword } from "@/server/auth/password";
import { authedRequest, createTestUser, resetDatabase, TEST_ADMIN_EMAIL, TEST_ADMIN_PASSWORD } from "./helpers";

const headerStore = new Map<string, string>();
const cookieStore = new Map<string, string>();

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => headerStore.get(name.toLowerCase()) ?? null }),
  cookies: async () => ({
    get: (name: string) => (cookieStore.has(name) ? { name, value: cookieStore.get(name)! } : undefined),
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const DAY = 24 * 60 * 60 * 1000;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const ctx = { params: Promise.resolve({}) };

async function call(handler: (req: NextRequest, c: typeof ctx) => Promise<Response>, req: NextRequest) {
  const res = await handler(req, ctx);
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, res };
}

beforeEach(async () => {
  await resetDatabase();
  headerStore.clear();
  cookieStore.clear();
});

afterEach(() => {
  delete process.env.APP_URL;
});

describe("sessions", () => {
  it("validates a fresh session and rejects a tampered token", async () => {
    const u = await createTestUser({ email: "fresh@example.com" });
    const { token, expiresAt } = await createSession(u.id, "Mozilla/5.0");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan((SESSION_DAYS - 1) * DAY);
    const user = await validateSessionToken(token);
    expect(user).toMatchObject({ id: u.id, email: "fresh@example.com", role: "USER", aiAccess: false, hasPassword: true });
    expect(user!.sessionId).toBe(sha256(token));
    expect(await validateSessionToken(token + "x")).toBeNull();
    expect(await validateSessionToken("")).toBeNull();
  });

  it("stores only the SHA-256 of the token", async () => {
    const u = await createTestUser();
    const { token } = await createSession(u.id, "x".repeat(500));
    expect(await prisma.authSession.findFirst({ where: { id: token } })).toBeNull();
    const row = await prisma.authSession.findUniqueOrThrow({ where: { id: sha256(token) } });
    expect(row.userId).toBe(u.id);
    expect(row.userAgent).toHaveLength(200);
  });

  it("expires after 30 days and renews when < 15 days remain", async () => {
    const u = await createTestUser();
    const t0 = new Date("2026-12-01T00:00:00.000Z");
    const { token, expiresAt } = await createSession(u.id, null, t0);
    expect(expiresAt.getTime()).toBe(t0.getTime() + 30 * DAY);
    const id = sha256(token);

    // 10 days in: 20 days remain, no renewal; lastSeenAt moves (older than 5 min).
    const t10 = new Date(t0.getTime() + 10 * DAY);
    expect(await validateSessionToken(token, t10)).not.toBeNull();
    let row = await prisma.authSession.findUniqueOrThrow({ where: { id } });
    expect(row.expiresAt.getTime()).toBe(expiresAt.getTime());
    expect(row.lastSeenAt.getTime()).toBe(t10.getTime());

    // 16 days in: 14 days remain → renewed to now + 30 days.
    const t16 = new Date(t0.getTime() + 16 * DAY);
    expect(await validateSessionToken(token, t16)).not.toBeNull();
    row = await prisma.authSession.findUniqueOrThrow({ where: { id } });
    expect(row.expiresAt.getTime()).toBe(t16.getTime() + 30 * DAY);

    // Past expiry: rejected and the row is deleted.
    const late = new Date(t16.getTime() + 30 * DAY + 1000);
    expect(await validateSessionToken(token, late)).toBeNull();
    expect(await prisma.authSession.findUnique({ where: { id } })).toBeNull();
  });

  it("writes lastSeenAt at most once every 5 minutes", async () => {
    const u = await createTestUser();
    const t0 = new Date("2026-12-01T00:00:00.000Z");
    const { token } = await createSession(u.id, null, t0);
    const id = sha256(token);
    await validateSessionToken(token, new Date(t0.getTime() + 4 * 60 * 1000));
    expect((await prisma.authSession.findUniqueOrThrow({ where: { id } })).lastSeenAt.getTime()).toBe(t0.getTime());
    const t6 = new Date(t0.getTime() + 6 * 60 * 1000);
    await validateSessionToken(token, t6);
    expect((await prisma.authSession.findUniqueOrThrow({ where: { id } })).lastSeenAt.getTime()).toBe(t6.getTime());
  });

  it("disabled user's open session is rejected on the next request", async () => {
    const u = await createTestUser();
    expect(await validateSessionToken(u.token)).not.toBeNull();
    await prisma.user.update({ where: { id: u.id }, data: { disabledAt: new Date() } });
    expect(await validateSessionToken(u.token)).toBeNull();
    const res = await call(
      route(async () => ({ ok: true })),
      authedRequest(u, "GET", "/api/anything"),
    );
    expect(res.status).toBe(401);
  });

  it("rejects sessions of the unclaimed legacy owner", async () => {
    await resetDatabase({ claimLegacy: false });
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: "legacy-owner" } });
    expect(owner).toMatchObject({ email: "owner@vocabflow.invalid", role: "ADMIN", claimedAt: null, passwordHash: null });
    const { token } = await createSession("legacy-owner", null);
    expect(await validateSessionToken(token)).toBeNull();
  });

  it("changing password invalidates other sessions but not the current one", async () => {
    const u = await createTestUser();
    const other = await createSession(u.id, "phone");
    const stranger = await createTestUser();
    await invalidateUserSessions(u.id, u.sessionId);
    expect(await validateSessionToken(u.token)).not.toBeNull();
    expect(await validateSessionToken(other.token)).toBeNull();
    expect(await validateSessionToken(stranger.token)).not.toBeNull();

    await invalidateUserSessions(u.id);
    expect(await validateSessionToken(u.token)).toBeNull();
  });

  it("invalidateSession deletes one session", async () => {
    const u = await createTestUser();
    const second = await createSession(u.id, null);
    await invalidateSession(u.sessionId);
    expect(await validateSessionToken(u.token)).toBeNull();
    expect(await validateSessionToken(second.token)).not.toBeNull();
  });

  it("cookie options: HttpOnly, Lax, Path=/, Secure only for https APP_URL", () => {
    const exp = new Date("2027-01-01T00:00:00.000Z");
    expect(SESSION_COOKIE).toBe("vf_session");
    expect(sessionCookieOptions(exp)).toEqual({ httpOnly: true, sameSite: "lax", path: "/", secure: false, expires: exp });
    process.env.APP_URL = "https://vocab.example.com";
    expect(sessionCookieOptions(exp).secure).toBe(true);
    process.env.APP_URL = "http://127.0.0.1:3000";
    expect(sessionCookieOptions(exp).secure).toBe(false);
  });
});

describe("test helpers", () => {
  it("resetDatabase() re-creates legacy-owner as a claimed admin", async () => {
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: "legacy-owner" } });
    expect(owner.email).toBe(TEST_ADMIN_EMAIL);
    expect(owner.role).toBe("ADMIN");
    expect(owner.claimedAt).not.toBeNull();
    expect(await verifyPassword(TEST_ADMIN_PASSWORD, owner.passwordHash)).toBe(true);
    const { token } = await createSession("legacy-owner", null);
    expect(await validateSessionToken(token)).toMatchObject({ id: "legacy-owner", role: "ADMIN" });
  });

  it("resetDatabase() clears auth tables", async () => {
    const u = await createTestUser();
    await prisma.oAuthAccount.create({ data: { userId: u.id, provider: "google", providerAccountId: "sub-1" } });
    await prisma.systemSetting.create({ data: { key: "ai", value: { enabled: true } } });
    await resetDatabase();
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.authSession.count()).toBe(0);
    expect(await prisma.oAuthAccount.count()).toBe(0);
    expect(await prisma.systemSetting.count()).toBe(0);
  });
});

describe("route wrappers", () => {
  it("route() returns 401 without a cookie and 403 for cross-origin POST", async () => {
    const u = await createTestUser();
    const seen: string[] = [];
    const handler = route(async (_req, _params, user) => {
      seen.push(user.id);
      return { ok: true };
    });

    const anon = new (await import("next/server")).NextRequest("http://127.0.0.1:3000/api/x");
    const r401 = await call(handler, anon);
    expect(r401.status).toBe(401);
    expect(r401.body).toEqual({ error: { code: "UNAUTHORIZED", message: expect.any(String) } });

    const cross = authedRequest(u, "POST", "/api/x", { a: 1 });
    cross.headers.set("origin", "https://evil.example");
    const r403 = await call(handler, cross);
    expect(r403.status).toBe(403);
    expect((r403.body.error as { code: string }).code).toBe("FORBIDDEN");

    const noOrigin = authedRequest(u, "DELETE", "/api/x");
    noOrigin.headers.delete("origin");
    expect((await call(handler, noOrigin)).status).toBe(403);

    expect(seen).toEqual([]);
    const ok = await call(handler, authedRequest(u, "POST", "/api/x", { a: 1 }));
    expect(ok.status).toBe(200);
    expect(seen).toEqual([u.id]);
  });

  it("route() checks the Origin against APP_URL when set", async () => {
    const u = await createTestUser();
    process.env.APP_URL = "https://vocab.example.com";
    const handler = route(async () => ({ ok: true }));
    expect((await call(handler, authedRequest(u, "POST", "/api/x", {}))).status).toBe(403);
    const req = authedRequest(u, "POST", "/api/x", {});
    req.headers.set("origin", "https://vocab.example.com");
    expect((await call(handler, req)).status).toBe(200);
  });

  it("adminRoute() returns 403 for a USER", async () => {
    const u = await createTestUser();
    const admin = await createTestUser({ role: "ADMIN" });
    const handler = adminRoute(async (_req, _params, user) => ({ id: user.id }));
    const denied = await call(handler, authedRequest(u, "GET", "/api/admin/x"));
    expect(denied.status).toBe(403);
    expect((denied.body.error as { code: string }).code).toBe("FORBIDDEN");
    expect((await call(handler, new (await import("next/server")).NextRequest("http://127.0.0.1:3000/api/admin/x"))).status).toBe(401);
    const ok = await call(handler, authedRequest(admin, "GET", "/api/admin/x"));
    expect(ok).toMatchObject({ status: 200, body: { id: admin.id } });
  });

  it("publicRoute() works with and without a user but still enforces same-origin writes", async () => {
    const u = await createTestUser();
    const handler = publicRoute(async (_req, _params, user) => ({ userId: user?.id ?? null }));
    const { NextRequest } = await import("next/server");
    expect((await call(handler, new NextRequest("http://127.0.0.1:3000/api/auth/me"))).body).toEqual({ userId: null });
    expect((await call(handler, authedRequest(u, "GET", "/api/auth/me"))).body).toEqual({ userId: u.id });
    const cross = new NextRequest("http://127.0.0.1:3000/api/auth/login", { method: "POST", headers: { origin: "https://evil.example" } });
    expect((await call(handler, cross)).status).toBe(403);
  });

  it("route() passes params and keeps the existing error mapping, including AI_NOT_ALLOWED", async () => {
    const u = await createTestUser();
    const echo = route<{ id: string }>(async (_req, params) => params);
    const res = await echo(authedRequest(u, "GET", "/api/x/1"), { params: Promise.resolve({ id: "1" }) });
    expect(await res.json()).toEqual({ id: "1" });

    const ai = route(async () => {
      throw new AIError("AI_NOT_ALLOWED", "Your account has not been granted AI access.");
    });
    const r = await call(ai, authedRequest(u, "POST", "/api/ai/x", {}));
    expect(r).toMatchObject({ status: 403, body: { error: { code: "AI_NOT_ALLOWED" } } });

    const passthrough = route(async () => new NextResponse("raw", { status: 201 }));
    expect((await passthrough(authedRequest(u, "GET", "/api/raw"), ctx)).status).toBe(201);
  });

  it("refreshes the session cookie when the session was renewed", async () => {
    const u = await createTestUser();
    // Make the session look 20 days old so the next request renews it.
    await prisma.authSession.update({ where: { id: u.sessionId }, data: { expiresAt: new Date(Date.now() + 10 * DAY) } });
    const handler = route(async () => ({ ok: true }));
    const { res } = await call(handler, authedRequest(u, "GET", "/api/x"));
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${SESSION_COOKIE}=${u.token}`);
    expect(setCookie.toLowerCase()).toContain("httponly");

    const fresh = await call(handler, authedRequest(u, "GET", "/api/x"));
    expect(fresh.res.headers.get("set-cookie")).toBeNull();
  });
});

describe("session renewal reaches the cookie", () => {
  it("a page validation inside the renewal window does not renew; the next API call renews and sends Set-Cookie", async () => {
    const u = await createTestUser();
    const oldExpiry = new Date(Date.now() + 10 * DAY);
    await prisma.authSession.update({ where: { id: u.sessionId }, data: { expiresAt: oldExpiry } });

    // Page render (server component) first.
    cookieStore.set(SESSION_COOKIE, u.token);
    expect(await requirePageUser()).toMatchObject({ id: u.id });
    expect(await getUserFromRequest(authedRequest(u, "GET", "/"))).toMatchObject({ id: u.id });
    let row = await prisma.authSession.findUniqueOrThrow({ where: { id: u.sessionId } });
    expect(row.expiresAt.getTime()).toBe(oldExpiry.getTime());

    // Then an API call: renewed in the DB and the cookie carries the same new expiry.
    const before = Date.now();
    const { res } = await call(
      route(async () => ({ ok: true })),
      authedRequest(u, "GET", "/api/x"),
    );
    row = await prisma.authSession.findUniqueOrThrow({ where: { id: u.sessionId } });
    expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 30 * DAY);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${SESSION_COOKIE}=${u.token}`);
    const expires = /Expires=([^;]+)/i.exec(setCookie)?.[1];
    expect(expires).toBeDefined();
    // Cookie dates have second precision.
    expect(new Date(expires!).getTime()).toBe(Math.floor(row.expiresAt.getTime() / 1000) * 1000);
  });

  it("validateSessionToken with renew: false still updates lastSeenAt on the throttle", async () => {
    const u = await createTestUser();
    const t0 = new Date("2026-12-01T00:00:00.000Z");
    const { token, expiresAt } = await createSession(u.id, null, t0);
    const t20 = new Date(t0.getTime() + 20 * DAY);
    expect(await validateSessionToken(token, t20, { renew: false })).not.toBeNull();
    const row = await prisma.authSession.findUniqueOrThrow({ where: { id: sha256(token) } });
    expect(row.expiresAt.getTime()).toBe(expiresAt.getTime());
    expect(row.lastSeenAt.getTime()).toBe(t20.getTime());
  });
});

describe("current user helpers", () => {
  it("getUserFromRequest reads the session cookie", async () => {
    const u = await createTestUser({ aiAccess: true });
    expect(await getUserFromRequest(authedRequest(u, "GET", "/"))).toMatchObject({ id: u.id, aiAccess: true });
    const { NextRequest } = await import("next/server");
    expect(await getUserFromRequest(new NextRequest("http://127.0.0.1:3000/"))).toBeNull();
  });

  it("requirePageUser redirects to /login with a safe next path", async () => {
    headerStore.set("x-vf-path", "/library?tab=all");
    await expect(requirePageUser()).rejects.toThrow(`REDIRECT:/login?next=${encodeURIComponent("/library?tab=all")}`);
    headerStore.set("x-vf-path", "//evil.com");
    await expect(requirePageUser()).rejects.toThrow(`REDIRECT:/login?next=${encodeURIComponent("/")}`);
    headerStore.clear();
    await expect(requirePageUser()).rejects.toThrow(`REDIRECT:/login?next=${encodeURIComponent("/")}`);
  });

  it("requirePageUser returns the user; a disabled user is sent to /login on the next page load", async () => {
    const u = await createTestUser();
    cookieStore.set(SESSION_COOKIE, u.token);
    expect(await requirePageUser()).toMatchObject({ id: u.id });
    await prisma.user.update({ where: { id: u.id }, data: { disabledAt: new Date() } });
    await expect(requirePageUser()).rejects.toThrow(/^REDIRECT:\/login/);
  });

  it("requirePageAdmin 404s for non-admins", async () => {
    const u = await createTestUser();
    cookieStore.set(SESSION_COOKIE, u.token);
    await expect(requirePageAdmin()).rejects.toThrow("NOT_FOUND");
    const admin = await createTestUser({ role: "ADMIN" });
    cookieStore.set(SESSION_COOKIE, admin.token);
    expect(await requirePageAdmin()).toMatchObject({ id: admin.id, role: "ADMIN" });
  });

  it("canUseAi: admins always, users only with aiAccess", () => {
    expect(canUseAi({ id: "a", role: "ADMIN", aiAccess: false })).toBe(true);
    expect(canUseAi({ id: "b", role: "USER", aiAccess: true })).toBe(true);
    expect(canUseAi({ id: "c", role: "USER", aiAccess: false })).toBe(false);
  });

  it("createTestUser: password by default, password: null for a Google-only account", async () => {
    const u = await createTestUser({ password: "my-test-password" });
    expect(u.hasPassword).toBe(true);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(await verifyPassword("my-test-password", row.passwordHash)).toBe(true);
    const g = await createTestUser({ email: "google-only@example.com", password: null });
    expect(g.hasPassword).toBe(false);
  });
});
