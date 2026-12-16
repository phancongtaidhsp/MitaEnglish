import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { loginWithPassword } from "@/server/auth/accounts";
import { adminResetPassword, listUsers, updateUser } from "@/server/auth/admin";
import { createSession, validateSessionToken } from "@/server/auth/session";
import { getSystemSettings } from "@/server/settings/system";
import { GET as usersGET } from "@/app/api/admin/users/route";
import { PATCH as userPATCH } from "@/app/api/admin/users/[id]/route";
import { POST as passwordPOST } from "@/app/api/admin/users/[id]/password/route";
import { GET as settingsGET, PUT as settingsPUT } from "@/app/api/admin/settings/route";
import {
  LEGACY_OWNER_ID,
  TEST_ADMIN_PASSWORD,
  TEST_ORIGIN,
  TEST_USER_PASSWORD,
  authedRequest,
  createTestUser,
  resetDatabase,
} from "./helpers";

type Handler<P extends Record<string, string> = Record<string, string>> = (
  req: NextRequest,
  ctx: { params: Promise<P> },
) => Promise<Response>;
const call = <P extends Record<string, string>>(h: Handler<P>, req: NextRequest, params: P = {} as P) =>
  h(req, { params: Promise.resolve(params) });

/** A session for the claimed legacy owner (the admin fixture of `resetDatabase`). */
async function legacyAdmin() {
  const { token } = await createSession(LEGACY_OWNER_ID, "vitest");
  const user = await validateSessionToken(token);
  if (!user) throw new Error("legacy admin session did not validate");
  return { ...user, token };
}

beforeEach(async () => {
  process.env.AI_PROVIDER = "mock";
  await resetDatabase();
});

describe("listUsers", () => {
  it("excludes the legacy owner while it is unclaimed", async () => {
    await resetDatabase({ claimLegacy: false });
    const a = await createTestUser({ email: "alice@example.com" });
    const { users, total } = await listUsers({});
    expect(users.map((u) => u.id)).toEqual([a.id]);
    expect(total).toBe(1);
  });

  it("lists the claimed legacy owner and never returns password hashes", async () => {
    const a = await createTestUser({ email: "bob@example.com", aiAccess: true });
    const g = await createTestUser({ email: "gina@example.com", password: null });
    await prisma.oAuthAccount.create({ data: { userId: g.id, provider: "google", providerAccountId: "sub-g" } });
    const { users, total } = await listUsers({});
    expect(total).toBe(3);
    expect(users.map((u) => u.id).sort()).toEqual([LEGACY_OWNER_ID, a.id, g.id].sort());
    const bob = users.find((u) => u.id === a.id)!;
    expect(bob).toMatchObject({
      email: "bob@example.com",
      role: "USER",
      aiAccess: true,
      disabled: false,
      hasPassword: true,
      hasGoogle: false,
    });
    expect(users.find((u) => u.id === g.id)).toMatchObject({ hasPassword: false, hasGoogle: true });
    expect(JSON.stringify(users)).not.toContain("scrypt$");
    for (const u of users)
      expect(Object.keys(u).sort()).toEqual(
        ["aiAccess", "createdAt", "disabled", "email", "hasGoogle", "hasPassword", "id", "lastLoginAt", "name", "role"].sort(),
      );
  });

  it("searches by email or name and paginates", async () => {
    await createTestUser({ email: "carol@example.com" });
    for (let i = 0; i < 25; i++) await createTestUser({ email: `bulk-${String(i).padStart(2, "0")}@example.com` });
    expect((await listUsers({ q: "CAROL" })).users.map((u) => u.email)).toEqual(["carol@example.com"]);
    const p1 = await listUsers({ q: "bulk-" });
    const p2 = await listUsers({ q: "bulk-", page: 2 });
    expect(p1.total).toBe(25);
    expect(p1.users).toHaveLength(20);
    expect(p2.users).toHaveLength(5);
    expect(new Set([...p1.users, ...p2.users].map((u) => u.id)).size).toBe(25);
  });
});

describe("updateUser", () => {
  it("refuses to demote or disable the last enabled, claimed admin (409)", async () => {
    await expect(updateUser(LEGACY_OWNER_ID, LEGACY_OWNER_ID, { role: "USER" })).rejects.toMatchObject({ status: 409 });
    await expect(updateUser(LEGACY_OWNER_ID, LEGACY_OWNER_ID, { disabled: true })).rejects.toMatchObject({ status: 409 });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: LEGACY_OWNER_ID } });
    expect(row.role).toBe("ADMIN");
    expect(row.disabledAt).toBeNull();
  });

  it("does not count a disabled admin or the unclaimed legacy owner as remaining", async () => {
    const other = await createTestUser({ role: "ADMIN" });
    await prisma.user.update({ where: { id: other.id }, data: { disabledAt: new Date() } });
    await expect(updateUser(LEGACY_OWNER_ID, LEGACY_OWNER_ID, { role: "USER" })).rejects.toMatchObject({ status: 409 });

    await resetDatabase({ claimLegacy: false });
    const only = await createTestUser({ role: "ADMIN" });
    await expect(updateUser(only.id, only.id, { disabled: true })).rejects.toMatchObject({ status: 409 });
  });

  it("allows demoting an admin while another enabled admin remains", async () => {
    const other = await createTestUser({ role: "ADMIN" });
    const row = await updateUser(other.id, LEGACY_OWNER_ID, { role: "USER" });
    expect(row.role).toBe("USER");
    await expect(updateUser(other.id, other.id, { role: "USER" })).rejects.toMatchObject({ status: 409 });
  });

  it("grants and revokes AI access and promotes users", async () => {
    const u = await createTestUser();
    expect((await updateUser(LEGACY_OWNER_ID, u.id, { aiAccess: true })).aiAccess).toBe(true);
    expect((await updateUser(LEGACY_OWNER_ID, u.id, { role: "ADMIN" })).role).toBe("ADMIN");
    expect((await updateUser(LEGACY_OWNER_ID, u.id, { aiAccess: false })).aiAccess).toBe(false);
  });

  it("disabling a user signs them out everywhere; re-enabling does not restore sessions", async () => {
    const u = await createTestUser();
    await createSession(u.id, "second device");
    const row = await updateUser(LEGACY_OWNER_ID, u.id, { disabled: true });
    expect(row.disabled).toBe(true);
    expect(await prisma.authSession.count({ where: { userId: u.id } })).toBe(0);
    expect(await validateSessionToken(u.token)).toBeNull();
    expect(await loginWithPassword(u.email, TEST_USER_PASSWORD)).toBeNull();
    await updateUser(LEGACY_OWNER_ID, u.id, { disabled: false });
    expect(await validateSessionToken(u.token)).toBeNull();
    expect(await loginWithPassword(u.email, TEST_USER_PASSWORD)).toBe(u.id);
  });

  it("reports unknown users and the unclaimed legacy owner as not found", async () => {
    await expect(updateUser(LEGACY_OWNER_ID, "nope", { aiAccess: true })).rejects.toMatchObject({ status: 404 });
    await resetDatabase({ claimLegacy: false });
    const admin = await createTestUser({ role: "ADMIN" });
    await expect(updateUser(admin.id, LEGACY_OWNER_ID, { aiAccess: true })).rejects.toMatchObject({ status: 404 });
    await expect(adminResetPassword(admin.id, LEGACY_OWNER_ID)).rejects.toMatchObject({ status: 404 });
  });
});

describe("adminResetPassword", () => {
  it("returns a working 16-character temporary password once and signs the user out", async () => {
    const u = await createTestUser();
    const { temporaryPassword } = await adminResetPassword(LEGACY_OWNER_ID, u.id);
    expect(temporaryPassword).toHaveLength(16);
    expect(await validateSessionToken(u.token)).toBeNull();
    expect(await loginWithPassword(u.email, TEST_USER_PASSWORD)).toBeNull();
    expect(await loginWithPassword(u.email, temporaryPassword)).toBe(u.id);
    const again = await adminResetPassword(LEGACY_OWNER_ID, u.id);
    expect(again.temporaryPassword).not.toBe(temporaryPassword);
  });

  it("gives a Google-only account a password", async () => {
    const g = await createTestUser({ password: null });
    const { temporaryPassword } = await adminResetPassword(LEGACY_OWNER_ID, g.id);
    expect(await loginWithPassword(g.email, temporaryPassword)).toBe(g.id);
    expect((await listUsers({ q: g.email })).users[0]!.hasPassword).toBe(true);
  });
});

describe("admin routes", () => {
  function adminRouteFiles(dir = path.join(process.cwd(), "src/app/api/admin")): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return adminRouteFiles(full);
      return name === "route.ts" ? [full] : [];
    });
  }

  it("answers 403 to a USER and 401 without a session on every api/admin route", async () => {
    const u = await createTestUser({ aiAccess: true });
    const files = adminRouteFiles();
    expect(files.length).toBeGreaterThanOrEqual(4);
    let checked = 0;
    for (const file of files) {
      const rel = path.relative(path.join(process.cwd(), "src/app"), file).replace(/\\/g, "/");
      const mod = (await import(/* @vite-ignore */ file)) as Record<string, Handler>;
      const urlPath = `/${path.dirname(rel)}`.replace(/\[id\]/g, LEGACY_OWNER_ID);
      for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
        const handler = mod[method];
        if (!handler) continue;
        const body = method === "GET" || method === "DELETE" ? undefined : {};
        const res = await call(handler, authedRequest(u, method, urlPath, body), { id: LEGACY_OWNER_ID });
        expect(res.status, `${method} ${urlPath}`).toBe(403);
        const anon = new NextRequest(`${TEST_ORIGIN}${urlPath}`, {
          method,
          headers: { origin: TEST_ORIGIN, host: new URL(TEST_ORIGIN).host, ...(body ? { "content-type": "application/json" } : {}) },
          ...(body ? { body: "{}" } : {}),
        });
        expect((await call(handler, anon, { id: LEGACY_OWNER_ID })).status, `anon ${method} ${urlPath}`).toBe(401);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(5);
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: LEGACY_OWNER_ID } });
    expect(owner.role).toBe("ADMIN");
  });

  it("lets an admin list, update and reset users through the API", async () => {
    const admin = await legacyAdmin();
    const u = await createTestUser({ email: "dave@example.com" });

    const list = await call(usersGET, authedRequest(admin, "GET", "/api/admin/users?q=dave&page=1"));
    expect(list.status).toBe(200);
    const listed = await list.json();
    expect(listed.total).toBe(1);
    expect(listed.users[0]).toMatchObject({ id: u.id, email: "dave@example.com" });
    expect(listed.pageSize).toBe(20);

    const patched = await call(userPATCH, authedRequest(admin, "PATCH", `/api/admin/users/${u.id}`, { aiAccess: true }), { id: u.id });
    expect(patched.status).toBe(200);
    expect((await patched.json()).aiAccess).toBe(true);

    const bad = await call(userPATCH, authedRequest(admin, "PATCH", `/api/admin/users/${u.id}`, { role: "ROOT" }), { id: u.id });
    expect(bad.status).toBe(422);

    const last = await call(userPATCH, authedRequest(admin, "PATCH", `/api/admin/users/${LEGACY_OWNER_ID}`, { role: "USER" }), {
      id: LEGACY_OWNER_ID,
    });
    expect(last.status).toBe(409);
    expect((await last.json()).error.code).toBe("CONFLICT");

    const reset = await call(passwordPOST, authedRequest(admin, "POST", `/api/admin/users/${u.id}/password`, {}), { id: u.id });
    expect(reset.status).toBe(200);
    const { temporaryPassword } = await reset.json();
    expect(await loginWithPassword("dave@example.com", temporaryPassword)).toBe(u.id);
    // The admin's own session is untouched by resetting someone else.
    expect(await loginWithPassword("admin@example.com", TEST_ADMIN_PASSWORD)).toBe(LEGACY_OWNER_ID);
    expect(await validateSessionToken(admin.token)).not.toBeNull();
  });

  it("reads and updates system AI settings for admins", async () => {
    const admin = await legacyAdmin();
    const get = await call(settingsGET, authedRequest(admin, "GET", "/api/admin/settings"));
    expect(get.status).toBe(200);
    expect((await get.json()).aiMaxOutputTokens).toBe(4000);
    const put = await call(settingsPUT, authedRequest(admin, "PUT", "/api/admin/settings", { aiDailyBudgetUsd: 2, aiModel: "gpt-x" }));
    expect(put.status).toBe(200);
    const saved = await getSystemSettings();
    expect(saved.aiDailyBudgetUsd).toBe(2);
    expect(saved.aiModel).toBe("gpt-x");
    // A partial update keeps the other fields.
    await call(settingsPUT, authedRequest(admin, "PUT", "/api/admin/settings", { aiTimeoutSeconds: 30 }));
    expect((await getSystemSettings()).aiDailyBudgetUsd).toBe(2);
    const invalid = await call(settingsPUT, authedRequest(admin, "PUT", "/api/admin/settings", { aiTimeoutSeconds: 1 }));
    expect(invalid.status).toBe(422);
  });
});
