import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { SESSION_COOKIE, createSession, validateSessionToken } from "@/server/auth/session";
import { verifyPassword } from "@/server/auth/password";
import {
  changePassword,
  loginWithPassword,
  normalizeEmail,
  registerWithPassword,
  signInWithGoogle,
  type GoogleIdentity,
} from "@/server/auth/accounts";
import { LEGACY_OWNER_EMAIL, LEGACY_OWNER_ID } from "@/server/auth/constants";
import { SETUP_CODE_KEY, ensureSetupCode, isLegacyOwnerUnclaimed, verifySetupCode } from "@/server/auth/setup-code";
import { ensureUserDefaults } from "@/server/auth/defaults";
import { promoteAdmin } from "@/server/auth/promote";
import { exchangeGoogleCode } from "@/server/auth/google";
import { POST as registerPOST } from "@/app/api/auth/register/route";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { POST as logoutPOST } from "@/app/api/auth/logout/route";
import { GET as meGET, PATCH as mePATCH } from "@/app/api/auth/me/route";
import { PUT as passwordPUT } from "@/app/api/auth/password/route";
import { GET as googleGET, POST as googlePOST } from "@/app/api/auth/google/route";
import { GET as callbackGET } from "@/app/api/auth/google/callback/route";
import { GET as sessionsGET } from "@/app/api/auth/sessions/route";
import { DELETE as sessionDELETE } from "@/app/api/auth/sessions/[id]/route";
import { appSettingsSchema } from "@/lib/settings-schema";
import { TEST_ORIGIN, TEST_USER_PASSWORD, authedRequest, createTestUser, resetDatabase } from "./helpers";

vi.mock("@/server/auth/google", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/google")>();
  return { ...actual, exchangeGoogleCode: vi.fn() };
});
const exchangeMock = vi.mocked(exchangeGoogleCode);

type Handler<P extends Record<string, string> = Record<string, string>> = (
  req: NextRequest,
  ctx: { params: Promise<P> },
) => Promise<Response>;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const PASSWORD = "correct-horse-battery";
const BAD_CREDENTIALS = "Email or password is incorrect.";

/** Same-origin request without a session; `cookies` adds a Cookie header. */
function publicRequest(method: string, path: string, body?: unknown, cookies: Record<string, string> = {}): NextRequest {
  const headers: Record<string, string> = { origin: TEST_ORIGIN, host: new URL(TEST_ORIGIN).host, "user-agent": "vitest-agent" };
  const cookie = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`${TEST_ORIGIN}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function call<P extends Record<string, string>>(handler: Handler<P>, req: NextRequest, params = {} as P) {
  const res = await handler(req, { params: Promise.resolve(params) });
  const text = await res.text();
  const body = (text ? JSON.parse(text) : null) as Record<string, unknown> | null;
  return { status: res.status, body, res };
}

/** The value of a Set-Cookie for `name`, plus its attributes, or undefined. */
function setCookie(res: Response, name: string): { value: string; attrs: string } | undefined {
  const raw = res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
  if (!raw) return undefined;
  const [pair, ...rest] = raw.split(";");
  return { value: decodeURIComponent(pair!.slice(name.length + 1)), attrs: rest.join(";").toLowerCase() };
}

async function register(body: Record<string, unknown>) {
  return call(registerPOST, publicRequest("POST", "/api/auth/register", body));
}

async function login(email: string, password: string) {
  return call(loginPOST, publicRequest("POST", "/api/auth/login", { email, password }));
}

const googleId = (over: Partial<GoogleIdentity> = {}): GoogleIdentity => ({
  sub: "google-sub-1",
  email: "gina@example.com",
  emailVerified: true,
  name: "Gina",
  picture: "https://lh3.googleusercontent.com/a/gina",
  ...over,
});

beforeEach(async () => {
  await resetDatabase();
  exchangeMock.mockReset();
  delete process.env.ADMIN_EMAIL;
  delete process.env.APP_URL;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
});

afterEach(() => {
  delete process.env.ADMIN_EMAIL;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
});

describe("email + password", () => {
  it("normalizes emails", () => expect(normalizeEmail("  A@Example.COM ")).toBe("a@example.com"));

  it("register + login works with case-variant email; duplicate → 409", async () => {
    const r = await register({ email: " A@Example.COM ", password: PASSWORD, name: "  Anna " });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ claimedLegacy: false });
    const cookie = setCookie(r.res, SESSION_COOKIE);
    expect(cookie?.attrs).toContain("httponly");
    expect(cookie?.attrs).toContain("samesite=lax");
    const user = await validateSessionToken(cookie!.value);
    expect(user).toMatchObject({ email: "a@example.com", name: "Anna", role: "USER", hasPassword: true });

    const row = await prisma.user.findUniqueOrThrow({ where: { email: "a@example.com" } });
    expect(row.claimedAt).not.toBeNull();
    expect(row.emailVerified).toBeNull();
    expect(row.lastLoginAt).not.toBeNull();
    const session = await prisma.authSession.findUniqueOrThrow({ where: { id: user!.sessionId } });
    expect(session.userAgent).toBe("vitest-agent");

    const dup = await register({ email: "a@example.com", password: PASSWORD });
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ error: { code: "CONFLICT" } });

    for (const variant of ["A@EXAMPLE.com", " a@example.com "]) {
      const l = await login(variant, PASSWORD);
      expect(l.status).toBe(200);
      expect(await validateSessionToken(setCookie(l.res, SESSION_COOKIE)!.value)).toMatchObject({ id: row.id });
    }
    expect(await loginWithPassword("A@example.COM", PASSWORD)).toBe(row.id);
  });

  it("bad credentials: one generic 401 for unknown email, wrong password and disabled user", async () => {
    await registerWithPassword({ email: "bob@example.com", password: PASSWORD });
    for (const [email, pw] of [
      ["bob@example.com", "wrong-password-123"],
      ["nobody@example.com", PASSWORD],
    ]) {
      const l = await login(email!, pw!);
      expect(l.status).toBe(401);
      expect(l.body).toMatchObject({ error: { message: BAD_CREDENTIALS } });
      expect(setCookie(l.res, SESSION_COOKIE)).toBeUndefined();
    }
    await prisma.user.update({ where: { email: "bob@example.com" }, data: { disabledAt: new Date() } });
    const l = await login("bob@example.com", PASSWORD);
    expect(l.status).toBe(401);
    expect(l.body).toMatchObject({ error: { message: BAD_CREDENTIALS } });
    expect(await loginWithPassword("bob@example.com", PASSWORD)).toBeNull();
  });

  it("rejects .invalid emails and passwords shorter than 10 or longer than 128", async () => {
    for (const body of [
      { email: "x@vocabflow.invalid", password: PASSWORD },
      { email: "X@Something.INVALID ", password: PASSWORD },
      { email: "not-an-email", password: PASSWORD },
      { email: "short@example.com", password: "123456789" },
      { email: "long@example.com", password: "x".repeat(129) },
    ]) {
      const r = await register(body);
      expect(r.status, JSON.stringify(body)).toBe(422);
    }
    expect((await register({ email: "edge@example.com", password: "x".repeat(10) })).status).toBe(201);
    expect((await register({ email: "edge2@example.com", password: "x".repeat(128) })).status).toBe(201);
    await expect(registerWithPassword({ email: "y@a.invalid", password: PASSWORD })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("new users get profile and settings defaults", async () => {
    const { userId } = await registerWithPassword({ email: "fresh@example.com", password: PASSWORD });
    expect(await prisma.userProfile.findUnique({ where: { userId } })).toMatchObject({ displayName: "Learner" });
    const setting = await prisma.setting.findUniqueOrThrow({ where: { userId_key: { userId, key: "app" } } });
    expect(setting.value).toEqual(JSON.parse(JSON.stringify(appSettingsSchema.parse({}))));
  });

  it("ensureUserDefaults never overwrites existing rows", async () => {
    const u = await createTestUser();
    await ensureUserDefaults(u.id);
    await prisma.userProfile.update({ where: { userId: u.id }, data: { displayName: "Custom" } });
    await prisma.setting.update({ where: { userId_key: { userId: u.id, key: "app" } }, data: { value: { dailyNewTarget: 3 } } });
    await ensureUserDefaults(u.id);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: u.id } })).displayName).toBe("Custom");
    expect((await prisma.setting.findUniqueOrThrow({ where: { userId_key: { userId: u.id, key: "app" } } })).value).toEqual({
      dailyNewTarget: 3,
    });
  });
});

describe("setup code and legacy owner", () => {
  beforeEach(async () => {
    await resetDatabase({ claimLegacy: false });
  });

  it("generates a single code, stores only its hash, and rotates it", async () => {
    expect(await isLegacyOwnerUnclaimed()).toBe(true);
    const code = (await ensureSetupCode())!;
    expect(code).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    const row = await prisma.systemSetting.findUniqueOrThrow({ where: { key: SETUP_CODE_KEY } });
    expect(JSON.stringify(row.value)).not.toContain(code.replace("-", ""));
    expect(row.value).toBe(sha256(code.replace("-", "")));

    expect(await verifySetupCode(code, "any@example.com")).toBe(true);
    expect(await verifySetupCode(code.toLowerCase().replace("-", ""), "any@example.com")).toBe(true);
    expect(await verifySetupCode("AAAA-AAAA", "any@example.com")).toBe(false);
    expect(await verifySetupCode("", "any@example.com")).toBe(false);

    const next = (await ensureSetupCode())!;
    expect(next).not.toBe(code);
    expect(await verifySetupCode(code, "any@example.com")).toBe(false);
    expect(await verifySetupCode(next, "any@example.com")).toBe(true);
  });

  it("first sign-up without setup code becomes a normal USER; legacy owner stays unclaimed", async () => {
    await ensureSetupCode();
    const r = await register({ email: "first@example.com", password: PASSWORD });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ claimedLegacy: false });
    const u = await prisma.user.findUniqueOrThrow({ where: { email: "first@example.com" } });
    expect(u.id).not.toBe(LEGACY_OWNER_ID);
    expect(u.role).toBe("USER");
    expect(await isLegacyOwnerUnclaimed()).toBe(true);
    const me = await call(meGET, publicRequest("GET", "/api/auth/me"));
    expect(me.body).toEqual({ user: null, googleEnabled: false, setupPending: true, emailEnabled: true });
  });

  it("sign-up with the right setup code claims legacy-owner (ADMIN, keeps data), code is single-use", async () => {
    await prisma.collection.create({ data: { userId: LEGACY_OWNER_ID, name: "Old words" } });
    await prisma.setting.create({ data: { userId: LEGACY_OWNER_ID, key: "app", value: { dailyNewTarget: 7 } } });
    const code = (await ensureSetupCode())!;

    const r = await register({ email: " Owner@Example.com ", password: PASSWORD, name: "Owner", setupCode: code.toLowerCase() });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ claimedLegacy: true });
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: LEGACY_OWNER_ID } });
    expect(owner).toMatchObject({ email: "owner@example.com", role: "ADMIN", name: "Owner", emailVerified: null });
    expect(owner.claimedAt).not.toBeNull();
    expect(await verifyPassword(PASSWORD, owner.passwordHash)).toBe(true);
    expect(await validateSessionToken(setCookie(r.res, SESSION_COOKIE)!.value)).toMatchObject({ id: LEGACY_OWNER_ID, role: "ADMIN" });
    expect(await prisma.collection.count({ where: { userId: LEGACY_OWNER_ID } })).toBe(1);
    expect(await prisma.systemSetting.findUnique({ where: { key: SETUP_CODE_KEY } })).toBeNull();
    expect(await isLegacyOwnerUnclaimed()).toBe(false);
    // Defaults filled in without overwriting the migrated settings.
    expect(await prisma.userProfile.findUnique({ where: { userId: LEGACY_OWNER_ID } })).not.toBeNull();
    expect((await prisma.setting.findUniqueOrThrow({ where: { userId_key: { userId: LEGACY_OWNER_ID, key: "app" } } })).value).toEqual({
      dailyNewTarget: 7,
    });

    // Code already used: a second sign-up with it is refused and creates nothing.
    const again = await register({ email: "second@example.com", password: PASSWORD, setupCode: code });
    expect(again.status).toBe(422);
    expect(again.body).toMatchObject({ error: { code: "INVALID_SETUP_CODE", message: "The setup code is not valid." } });
    expect(setCookie(again.res, SESSION_COOKIE)).toBeUndefined();
    expect(await prisma.user.count({ where: { email: "second@example.com" } })).toBe(0);
    // No new code once the owner is claimed.
    expect(await ensureSetupCode()).toBeNull();
    expect(await (await call(meGET, publicRequest("GET", "/api/auth/me"))).body).toMatchObject({ setupPending: false });
  });

  it("only one of two racing claims wins", async () => {
    const code = (await ensureSetupCode())!;
    const results = await Promise.allSettled([
      registerWithPassword({ email: "race1@example.com", password: PASSWORD, setupCode: code }),
      registerWithPassword({ email: "race2@example.com", password: PASSWORD, setupCode: code }),
    ]);
    const won = results.filter((r) => r.status === "fulfilled");
    expect(won).toHaveLength(1);
    expect(won[0]!.value).toEqual({ userId: LEGACY_OWNER_ID, claimedLegacy: true });
    const lost = results.find((r) => r.status === "rejected");
    expect(lost?.reason).toMatchObject({ code: "INVALID_SETUP_CODE", status: 422 });
    // The loser created nothing.
    expect(await prisma.user.count()).toBe(1);
  });

  it("wrong code → 422 and nothing created; ADMIN_EMAIL set and different email → code rejected", async () => {
    const code = (await ensureSetupCode())!;
    const wrong = await register({ email: "wrong@example.com", password: PASSWORD, setupCode: "ZZZZ-ZZZZ" });
    expect(wrong.status).toBe(422);
    expect(wrong.body).toMatchObject({ error: { code: "INVALID_SETUP_CODE" } });
    expect(await prisma.user.count({ where: { email: "wrong@example.com" } })).toBe(0);
    expect(await isLegacyOwnerUnclaimed()).toBe(true);

    // A blank code is the same as none: a normal user.
    const blank = await registerWithPassword({ email: "blank@example.com", password: PASSWORD, setupCode: "   " });
    expect(blank.claimedLegacy).toBe(false);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: blank.userId } })).toMatchObject({ role: "USER" });

    process.env.ADMIN_EMAIL = " Boss@Example.com ";
    expect(await verifySetupCode(code, "other@example.com")).toBe(false);
    await expect(registerWithPassword({ email: "other@example.com", password: PASSWORD, setupCode: code })).rejects.toMatchObject({
      code: "INVALID_SETUP_CODE",
      status: 422,
    });
    expect(await prisma.user.count({ where: { email: "other@example.com" } })).toBe(0);
    expect(await isLegacyOwnerUnclaimed()).toBe(true);

    expect(await verifySetupCode(code, "boss@example.com")).toBe(true);
    const boss = await registerWithPassword({ email: "BOSS@example.com", password: PASSWORD, setupCode: code });
    expect(boss).toEqual({ userId: LEGACY_OWNER_ID, claimedLegacy: true });
  });

  it("Google sign-up with the setup code claims legacy-owner", async () => {
    const code = (await ensureSetupCode())!;
    const r = await signInWithGoogle(googleId({ email: "Owner@Gmail.com" }), code);
    expect(r).toMatchObject({ userId: LEGACY_OWNER_ID, claimedLegacy: true });
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: LEGACY_OWNER_ID }, include: { oauthAccounts: true } });
    expect(owner).toMatchObject({ email: "owner@gmail.com", role: "ADMIN", passwordHash: null });
    expect(owner.emailVerified).not.toBeNull();
    expect(owner.claimedAt).not.toBeNull();
    expect(owner.oauthAccounts.map((a) => [a.provider, a.providerAccountId])).toEqual([["google", "google-sub-1"]]);
    expect(await prisma.systemSetting.findUnique({ where: { key: SETUP_CODE_KEY } })).toBeNull();
    // Signing in again resolves through the OAuthAccount.
    expect(await signInWithGoogle(googleId({ email: "Owner@Gmail.com" }), code)).toMatchObject({
      userId: LEGACY_OWNER_ID,
      claimedLegacy: false,
      created: false,
    });
  });

  it("Google sign-up with a wrong code is refused and creates nothing", async () => {
    await ensureSetupCode();
    await expect(signInWithGoogle(googleId(), "ZZZZ-ZZZZ")).rejects.toMatchObject({ code: "INVALID_SETUP_CODE", status: 422 });
    expect(await prisma.user.count({ where: { email: "gina@example.com" } })).toBe(0);
    expect(await prisma.oAuthAccount.count()).toBe(0);
    expect(await isLegacyOwnerUnclaimed()).toBe(true);
    // A blank code is the same as none.
    expect(await signInWithGoogle(googleId(), "  ")).toMatchObject({ created: true, claimedLegacy: false });
  });

  it("unclaimed legacy owner cannot log in by any route", async () => {
    // Even with a password hash forced onto the row.
    const forced = await createTestUser({ email: "probe@example.com" });
    const hash = (await prisma.user.findUniqueOrThrow({ where: { id: forced.id } })).passwordHash;
    await prisma.user.update({ where: { id: LEGACY_OWNER_ID }, data: { passwordHash: hash } });

    expect(await loginWithPassword(LEGACY_OWNER_EMAIL, TEST_USER_PASSWORD)).toBeNull();
    const l = await login(LEGACY_OWNER_EMAIL, TEST_USER_PASSWORD);
    expect(l.status).toBe(401);
    expect((await register({ email: LEGACY_OWNER_EMAIL, password: PASSWORD })).status).toBe(422);
    await expect(signInWithGoogle(googleId({ email: LEGACY_OWNER_EMAIL }))).rejects.toMatchObject({ status: 403 });
    expect(await prisma.oAuthAccount.count()).toBe(0);
    const { token } = await createSession(LEGACY_OWNER_ID, null);
    expect(await validateSessionToken(token)).toBeNull();
    expect(await isLegacyOwnerUnclaimed()).toBe(true);
  });
});

describe("signInWithGoogle", () => {
  it("Google: new identity creates user with profile + settings defaults", async () => {
    const r = await signInWithGoogle(googleId({ email: "Gina@Example.com" }));
    expect(r).toMatchObject({ created: true, linked: false, claimedLegacy: false });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: r.userId } });
    expect(u).toMatchObject({ email: "gina@example.com", name: "Gina", image: googleId().picture, passwordHash: null, role: "USER" });
    expect(u.emailVerified).not.toBeNull();
    expect(u.claimedAt).not.toBeNull();
    expect(await prisma.userProfile.findUnique({ where: { userId: r.userId } })).not.toBeNull();
    expect(await prisma.setting.findUnique({ where: { userId_key: { userId: r.userId, key: "app" } } })).not.toBeNull();
  });

  it("Google: existing OAuthAccount signs in the same user", async () => {
    const first = await signInWithGoogle(googleId());
    // Same Google account, even if its email changed at Google.
    const second = await signInWithGoogle(googleId({ email: "renamed@example.com" }));
    expect(second).toEqual({ userId: first.userId, created: false, linked: false, claimedLegacy: false });
    expect(await prisma.user.count({ where: { email: "renamed@example.com" } })).toBe(0);
  });

  it("Google: same email links, sets emailVerified, and wipes an unverified passwordHash + sessions", async () => {
    const r = await register({ email: "squat@example.com", password: PASSWORD });
    const oldToken = setCookie(r.res, SESSION_COOKIE)!.value;
    const userId = (await prisma.user.findUniqueOrThrow({ where: { email: "squat@example.com" } })).id;

    const g = await signInWithGoogle(googleId({ email: "Squat@Example.com", sub: "real-owner" }));
    expect(g).toEqual({ userId, created: false, linked: true, claimedLegacy: false });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { oauthAccounts: true } });
    expect(u.passwordHash).toBeNull();
    expect(u.emailVerified).not.toBeNull();
    expect(u.oauthAccounts).toHaveLength(1);
    expect(await validateSessionToken(oldToken)).toBeNull();
    expect(await prisma.authSession.count({ where: { userId } })).toBe(0);
    expect(await loginWithPassword("squat@example.com", PASSWORD)).toBeNull();
  });

  it("Google: same email with already-verified password account keeps the password", async () => {
    const u = await createTestUser({ email: "kept@example.com" });
    const verifiedAt = new Date("2026-12-01T00:00:00.000Z");
    await prisma.user.update({ where: { id: u.id }, data: { emailVerified: verifiedAt } });
    const g = await signInWithGoogle(googleId({ email: "kept@example.com", sub: "second-google" }));
    expect(g).toMatchObject({ userId: u.id, linked: true });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(await verifyPassword(TEST_USER_PASSWORD, row.passwordHash)).toBe(true);
    expect(row.emailVerified?.getTime()).toBe(verifiedAt.getTime());
    expect(await validateSessionToken(u.token)).not.toBeNull();
  });

  it("Google: emailVerified=false is refused with 403", async () => {
    await expect(signInWithGoogle(googleId({ emailVerified: false }))).rejects.toMatchObject({ status: 403 });
    expect(await prisma.user.count({ where: { email: "gina@example.com" } })).toBe(0);
  });

  it("Google: never attaches a second Google identity to a user", async () => {
    const first = await signInWithGoogle(googleId({ sub: "first-sub" }));
    const before = await prisma.user.findUniqueOrThrow({ where: { id: first.userId } });
    await expect(signInWithGoogle(googleId({ sub: "second-sub" }))).rejects.toMatchObject({ status: 403, code: "GOOGLE_ACCOUNT_MISMATCH" });
    expect((await prisma.oAuthAccount.findMany({ where: { userId: first.userId } })).map((a) => a.providerAccountId)).toEqual([
      "first-sub",
    ]);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: first.userId } })).toEqual(before);

    // Through the callback it goes back to the login page.
    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    exchangeMock.mockResolvedValue(googleId({ sub: "second-sub" }));
    const r = await call(
      callbackGET,
      publicRequest("GET", "/api/auth/google/callback?code=c&state=abc", undefined, { vf_oauth_state: "abc", vf_oauth_verifier: "ver" }),
    );
    expect(r.res.headers.get("location")).toBe(`${TEST_ORIGIN}/login?error=google`);
    expect(setCookie(r.res, SESSION_COOKIE)).toBeUndefined();
    expect(await prisma.oAuthAccount.count({ where: { userId: first.userId } })).toBe(1);
  });

  it("Google: rule 1 refuses a disabled user with an existing OAuthAccount", async () => {
    const first = await signInWithGoogle(googleId());
    await prisma.user.update({ where: { id: first.userId }, data: { disabledAt: new Date() } });
    await expect(signInWithGoogle(googleId())).rejects.toMatchObject({ status: 403, code: "ACCOUNT_DISABLED" });
  });

  it("Google: disabled users are refused", async () => {
    const u = await createTestUser({ email: "gina@example.com" });
    await prisma.user.update({ where: { id: u.id }, data: { disabledAt: new Date() } });
    await expect(signInWithGoogle(googleId())).rejects.toMatchObject({ status: 403 });
  });
});

describe("Google routes", () => {
  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
  });

  it("returns 404 when Google is not configured", async () => {
    delete process.env.GOOGLE_CLIENT_SECRET;
    expect((await call(googleGET, publicRequest("GET", "/api/auth/google"))).status).toBe(404);
    expect((await call(callbackGET, publicRequest("GET", "/api/auth/google/callback?code=c&state=s"))).status).toBe(404);
  });

  it("start route redirects to Google and stores state, verifier and a safe next", async () => {
    const r = await call(googleGET, publicRequest("GET", "/api/auth/google?next=%2Freview%3Fx%3D1"));
    expect(r.status).toBe(307);
    const location = new URL(r.res.headers.get("location")!);
    expect(location.origin + location.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(location.searchParams.get("redirect_uri")).toBe(`${TEST_ORIGIN}/api/auth/google/callback`);
    const state = setCookie(r.res, "vf_oauth_state")!;
    expect(state.value).toBe(location.searchParams.get("state"));
    expect(state.attrs).toContain("httponly");
    expect(state.attrs).toContain("max-age=600");
    expect(setCookie(r.res, "vf_oauth_verifier")?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(setCookie(r.res, "vf_oauth_next")?.value).toBe("/review?x=1");

    const evil = await call(googleGET, publicRequest("GET", "/api/auth/google?next=%2F%2Fevil.com"));
    expect(setCookie(evil.res, "vf_oauth_next")?.value).toBe("/");
  });

  it("POST start keeps the setup code out of the URL", async () => {
    const r = await call(googlePOST, publicRequest("POST", "/api/auth/google", { next: "/stats", setupCode: "ABCD-EFGH" }));
    expect(r.status).toBe(200);
    expect(new URL(r.body!.url as string).searchParams.get("setupCode")).toBeNull();
    expect(setCookie(r.res, "vf_oauth_setup")?.value).toBe("ABCD-EFGH");
    expect(setCookie(r.res, "vf_oauth_next")?.value).toBe("/stats");
  });

  it("callback rejects a state mismatch and a missing verifier cookie", async () => {
    const mismatch = await call(
      callbackGET,
      publicRequest("GET", "/api/auth/google/callback?code=c&state=abc", undefined, { vf_oauth_state: "xyz", vf_oauth_verifier: "v" }),
    );
    expect(mismatch.status).toBe(307);
    expect(mismatch.res.headers.get("location")).toBe(`${TEST_ORIGIN}/login?error=google`);

    const noVerifier = await call(
      callbackGET,
      publicRequest("GET", "/api/auth/google/callback?code=c&state=abc", undefined, { vf_oauth_state: "abc" }),
    );
    expect(noVerifier.res.headers.get("location")).toBe(`${TEST_ORIGIN}/login?error=google`);

    const denied = await call(
      callbackGET,
      publicRequest("GET", "/api/auth/google/callback?error=access_denied&state=abc", undefined, {
        vf_oauth_state: "abc",
        vf_oauth_verifier: "v",
      }),
    );
    expect(denied.res.headers.get("location")).toBe(`${TEST_ORIGIN}/login?error=google`);
    expect(exchangeMock).not.toHaveBeenCalled();
    expect(setCookie(mismatch.res, SESSION_COOKIE)).toBeUndefined();
  });

  it("callback signs in, sets the session cookie, clears the OAuth cookies and redirects to next", async () => {
    exchangeMock.mockResolvedValue(googleId());
    const r = await call(
      callbackGET,
      publicRequest("GET", "/api/auth/google/callback?code=the-code&state=abc", undefined, {
        vf_oauth_state: "abc",
        vf_oauth_verifier: "ver",
        vf_oauth_next: encodeURIComponent("/review?x=1"),
      }),
    );
    expect(r.status).toBe(307);
    expect(r.res.headers.get("location")).toBe(`${TEST_ORIGIN}/review?x=1`);
    expect(exchangeMock).toHaveBeenCalledWith("the-code", "ver", TEST_ORIGIN);
    const user = await validateSessionToken(setCookie(r.res, SESSION_COOKIE)!.value);
    expect(user).toMatchObject({ email: "gina@example.com" });
    for (const name of ["vf_oauth_state", "vf_oauth_verifier", "vf_oauth_next"]) {
      expect(setCookie(r.res, name)?.attrs).toContain("max-age=0");
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user!.id } })).lastLoginAt).not.toBeNull();
  });

  it("callback with an unverified Google email or a failed exchange goes back to login", async () => {
    exchangeMock.mockResolvedValueOnce(googleId({ emailVerified: false }));
    const cookies = { vf_oauth_state: "abc", vf_oauth_verifier: "ver" };
    const r = await call(callbackGET, publicRequest("GET", "/api/auth/google/callback?code=c&state=abc", undefined, cookies));
    expect(r.res.headers.get("location")).toBe(`${TEST_ORIGIN}/login?error=google`);
    exchangeMock.mockRejectedValueOnce(new Error("boom"));
    const f = await call(callbackGET, publicRequest("GET", "/api/auth/google/callback?code=c&state=abc", undefined, cookies));
    expect(f.res.headers.get("location")).toBe(`${TEST_ORIGIN}/login?error=google`);
    expect(await prisma.user.count({ where: { email: "gina@example.com" } })).toBe(0);
  });

  it("me reports googleEnabled", async () => {
    expect((await call(meGET, publicRequest("GET", "/api/auth/me"))).body).toMatchObject({ googleEnabled: true });
  });
});

describe("signed-in account routes", () => {
  it("logout deletes the session and clears the cookie", async () => {
    const u = await createTestUser();
    const r = await call(logoutPOST, authedRequest(u, "POST", "/api/auth/logout"));
    expect(r.status).toBe(200);
    const c = setCookie(r.res, SESSION_COOKIE)!;
    expect(c.value).toBe("");
    expect(c.attrs).toContain("max-age=0");
    expect(await prisma.authSession.findUnique({ where: { id: u.sessionId } })).toBeNull();
    expect(await validateSessionToken(u.token)).toBeNull();
    // Signing out again with the stale cookie still succeeds and clears it.
    const again = await call(logoutPOST, authedRequest(u, "POST", "/api/auth/logout"));
    expect(again.status).toBe(200);
    expect(setCookie(again.res, SESSION_COOKIE)!.attrs).toContain("max-age=0");
  });

  it("logout with an expired session, or a disabled account, deletes the row and clears the cookie", async () => {
    const expired = await createTestUser();
    await prisma.authSession.update({ where: { id: expired.sessionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const r = await call(logoutPOST, authedRequest(expired, "POST", "/api/auth/logout"));
    expect(r.status).toBe(200);
    expect(setCookie(r.res, SESSION_COOKIE)).toMatchObject({ value: "" });
    expect(setCookie(r.res, SESSION_COOKIE)!.attrs).toContain("max-age=0");
    expect(await prisma.authSession.findUnique({ where: { id: expired.sessionId } })).toBeNull();

    const disabled = await createTestUser();
    await prisma.user.update({ where: { id: disabled.id }, data: { disabledAt: new Date() } });
    const d = await call(logoutPOST, authedRequest(disabled, "POST", "/api/auth/logout"));
    expect(d.status).toBe(200);
    expect(setCookie(d.res, SESSION_COOKIE)!.attrs).toContain("max-age=0");
    expect(await prisma.authSession.findUnique({ where: { id: disabled.sessionId } })).toBeNull();

    // No cookie at all: still 200 and a cleared cookie; a cross-site sign-out is refused.
    const anon = await call(logoutPOST, publicRequest("POST", "/api/auth/logout"));
    expect(anon.status).toBe(200);
    expect(setCookie(anon.res, SESSION_COOKIE)!.attrs).toContain("max-age=0");
    const cross = new NextRequest(`${TEST_ORIGIN}/api/auth/logout`, {
      method: "POST",
      headers: { origin: "https://evil.example", host: new URL(TEST_ORIGIN).host, cookie: `${SESSION_COOKIE}=${disabled.token}` },
    });
    expect((await call(logoutPOST, cross)).status).toBe(403);
  });

  it("me returns the user without the session id and renames", async () => {
    const u = await createTestUser({ email: "me@example.com" });
    const me = await call(meGET, authedRequest(u, "GET", "/api/auth/me"));
    expect(me.body).toMatchObject({ user: { id: u.id, email: "me@example.com", hasPassword: true }, setupPending: false });
    expect((me.body!.user as Record<string, unknown>).sessionId).toBeUndefined();

    const renamed = await call(mePATCH, authedRequest(u, "PATCH", "/api/auth/me", { name: "  New Name " }));
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ user: { name: "New Name" } });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).name).toBe("New Name");
    expect((await call(mePATCH, authedRequest(u, "PATCH", "/api/auth/me", { name: "   " }))).status).toBe(422);
    expect((await call(mePATCH, authedRequest(u, "PATCH", "/api/auth/me", { name: "x".repeat(81) }))).status).toBe(422);
    const anon = await call(mePATCH, publicRequest("PATCH", "/api/auth/me", { name: "x" }));
    expect(anon.status).toBe(401);
  });

  it("changing the password needs the current one and signs out other sessions", async () => {
    const u = await createTestUser();
    const other = await createSession(u.id, "phone");
    const put = (body: unknown) => call(passwordPUT, authedRequest(u, "PUT", "/api/auth/password", body));

    expect((await put({ next: "brand-new-password" })).status).toBe(400);
    expect((await put({ current: "wrong-password-1", next: "brand-new-password" })).status).toBe(400);
    expect((await put({ current: TEST_USER_PASSWORD, next: "short" })).status).toBe(422);
    expect(await validateSessionToken(other.token)).not.toBeNull();

    const ok = await put({ current: TEST_USER_PASSWORD, next: "brand-new-password" });
    expect(ok.status).toBe(200);
    expect(await validateSessionToken(other.token)).toBeNull();
    expect(await validateSessionToken(u.token)).not.toBeNull();
    expect(await loginWithPassword(u.email, "brand-new-password")).toBe(u.id);
    expect(await loginWithPassword(u.email, TEST_USER_PASSWORD)).toBeNull();
  });

  it("a Google-only user sets a first password without a current one", async () => {
    const u = await createTestUser({ password: null });
    await changePassword(u.id, null, "first-password-1", u.sessionId);
    expect(await loginWithPassword(u.email, "first-password-1")).toBe(u.id);
  });

  it("lists the caller's sessions without exposing session ids", async () => {
    const u = await createTestUser();
    const other = await createSession(u.id, "Phone Browser");
    const stranger = await createTestUser();
    const r = await call(sessionsGET, authedRequest(u, "GET", "/api/auth/sessions"));
    expect(r.status).toBe(200);
    const sessions = r.body!.sessions as { id: string; current: boolean; userAgent: string | null }[];
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    const text = JSON.stringify(r.body);
    for (const secret of [u.sessionId, sha256(other.token), other.token, u.token, stranger.sessionId]) expect(text).not.toContain(secret);
    expect(sessions.find((s) => !s.current)?.userAgent).toBe("Phone Browser");
  });

  it("DELETE /api/auth/sessions/:id of another user's session → 404", async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    const bSecond = await createSession(b.id, "b-phone");
    const bList = await call(sessionsGET, authedRequest(b, "GET", "/api/auth/sessions"));
    const bHandles = (bList.body!.sessions as { id: string }[]).map((s) => s.id);

    for (const id of [...bHandles, b.sessionId, "nonexistent"]) {
      const r = await call(sessionDELETE, authedRequest(a, "DELETE", `/api/auth/sessions/${id}`), { id });
      expect(r.status).toBe(404);
    }
    expect(await validateSessionToken(b.token)).not.toBeNull();
    expect(await validateSessionToken(bSecond.token)).not.toBeNull();

    // B can sign out its own other device.
    const phone = (bList.body!.sessions as { id: string; current: boolean }[]).find((s) => !s.current)!;
    const del = await call(sessionDELETE, authedRequest(b, "DELETE", `/api/auth/sessions/${phone.id}`), { id: phone.id });
    expect(del.status).toBe(200);
    expect(await validateSessionToken(bSecond.token)).toBeNull();
    expect(await validateSessionToken(b.token)).not.toBeNull();
  });
});

describe("admin:promote", () => {
  it("promotes a known email and refuses an unknown one", async () => {
    const u = await createTestUser({ email: "promote@example.com" });
    await prisma.user.update({ where: { id: u.id }, data: { disabledAt: new Date() } });
    const r = await promoteAdmin(prisma, "  PROMOTE@example.com ");
    expect(r).toMatchObject({ status: "promoted", user: { id: u.id, email: "promote@example.com", role: "ADMIN" } });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row).toMatchObject({ role: "ADMIN", disabledAt: null });
    expect(await promoteAdmin(prisma, "ghost@example.com")).toEqual({ status: "not_found" });
  });

  it("refuses the unclaimed legacy owner and changes nothing", async () => {
    await resetDatabase({ claimLegacy: false });
    expect(await promoteAdmin(prisma, LEGACY_OWNER_EMAIL)).toEqual({ status: "legacy_unclaimed" });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: LEGACY_OWNER_ID } })).toMatchObject({ claimedAt: null, role: "ADMIN" });
    expect(await isLegacyOwnerUnclaimed()).toBe(true);
  });
});

describe("signing in again", () => {
  it("login, register and the Google callback delete the session the old cookie pointed to", async () => {
    await registerWithPassword({ email: "next@example.com", password: PASSWORD });
    const a = await createTestUser();
    const viaLogin = await call(
      loginPOST,
      publicRequest("POST", "/api/auth/login", { email: "next@example.com", password: PASSWORD }, { [SESSION_COOKIE]: a.token }),
    );
    expect(viaLogin.status).toBe(200);
    expect(await prisma.authSession.findUnique({ where: { id: a.sessionId } })).toBeNull();
    expect(await validateSessionToken(setCookie(viaLogin.res, SESSION_COOKIE)!.value)).not.toBeNull();

    const b = await createTestUser();
    const viaRegister = await call(
      registerPOST,
      publicRequest("POST", "/api/auth/register", { email: "third@example.com", password: PASSWORD }, { [SESSION_COOKIE]: b.token }),
    );
    expect(viaRegister.status).toBe(201);
    expect(await validateSessionToken(b.token)).toBeNull();
    expect(await prisma.authSession.count({ where: { userId: b.id } })).toBe(0);

    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    exchangeMock.mockResolvedValue(googleId());
    const c = await createTestUser();
    const viaGoogle = await call(
      callbackGET,
      publicRequest("GET", "/api/auth/google/callback?code=c&state=abc", undefined, {
        vf_oauth_state: "abc",
        vf_oauth_verifier: "ver",
        [SESSION_COOKIE]: c.token,
      }),
    );
    expect(viaGoogle.status).toBe(307);
    expect(await validateSessionToken(c.token)).toBeNull();
    expect(await validateSessionToken(setCookie(viaGoogle.res, SESSION_COOKIE)!.value)).toMatchObject({ email: "gina@example.com" });

    // An unknown or garbage cookie is simply ignored.
    const junk = await call(
      loginPOST,
      publicRequest("POST", "/api/auth/login", { email: "next@example.com", password: PASSWORD }, { [SESSION_COOKIE]: "garbage" }),
    );
    expect(junk.status).toBe(200);
  });
});
