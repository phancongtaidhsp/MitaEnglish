import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { POST as registerPOST } from "@/app/api/auth/register/route";
import { POST as googlePOST } from "@/app/api/auth/google/route";
import { PUT as passwordPUT } from "@/app/api/auth/password/route";
import { prisma } from "@/server/db";
import { ensureSetupCode } from "@/server/auth/setup-code";
import { hashKey, MAX_ATTEMPT_ROWS, pruneAttempts } from "@/server/auth/throttle";
import { authedRequest, createTestUser, resetDatabase, TEST_USER_PASSWORD } from "./helpers";

const ORIGIN = "http://127.0.0.1:3000";
const PASSWORD = "correct-horse-battery";

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

function request(path: string, body: unknown, ip = "203.0.113.10"): NextRequest {
  return new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      host: "127.0.0.1:3000",
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

async function call(handler: Handler, req: NextRequest) {
  const res = await handler(req, { params: Promise.resolve({}) });
  const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  return { status: res.status, body, res };
}

const login = (email: string, password: string, ip?: string) =>
  call(loginPOST as Handler, request("/api/auth/login", { email, password }, ip));
const register = (body: Record<string, unknown>, ip?: string) => call(registerPOST as Handler, request("/api/auth/register", body, ip));

beforeEach(async () => {
  await resetDatabase();
  vi.useRealTimers();
});

describe("sign-in throttling", () => {
  it("blocks an (email, address) pair after 5 failures, even with the right password, and says when to retry", async () => {
    await register({ email: "victim@example.com", password: PASSWORD }, "198.51.100.1");
    for (let i = 0; i < 5; i++) expect((await login("victim@example.com", "wrong-password", "192.0.2.7")).status).toBe(401);

    const blocked = await login("Victim@Example.com ", PASSWORD, "192.0.2.7");
    expect(blocked.status).toBe(429);
    expect(blocked.body?.error?.code).toBe("TOO_MANY_ATTEMPTS");
    expect(blocked.body?.error?.message).toMatch(/Try again in 15 minutes\./);
    // Counted from the first failure, so a slow machine (5 scrypt checks) can shave off a few seconds.
    const retryAfter = Number(blocked.res.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(870);
    expect(retryAfter).toBeLessThanOrEqual(900);
    expect(blocked.res.headers.getSetCookie().some((c) => c.startsWith("vf_session="))).toBe(false);
  });

  it("does not lock the owner out from their own address when someone guesses from another one", async () => {
    await register({ email: "owner2@example.com", password: PASSWORD }, "198.51.100.3");
    for (let i = 0; i < 5; i++) await login("owner2@example.com", "wrong-password", "6.6.6.6");
    expect((await login("owner2@example.com", PASSWORD, "6.6.6.6")).status).toBe(429);
    expect((await login("owner2@example.com", PASSWORD, "198.51.100.3")).status).toBe(200);
  });

  it("blocks an email after 50 failures spread over many addresses", async () => {
    await register({ email: "spread@example.com", password: PASSWORD }, "198.51.100.4");
    for (let i = 0; i < 50; i++) expect((await login("spread@example.com", "x", `10.0.${Math.floor(i / 4)}.${i}`)).status).toBe(401);
    expect((await login("spread@example.com", PASSWORD, "198.51.100.4")).status).toBe(429);
  });

  it("lets the pair sign in again once the window has passed, and clears its counter on success", async () => {
    await register({ email: "later@example.com", password: PASSWORD });
    for (let i = 0; i < 5; i++) await login("later@example.com", "wrong-password");
    await prisma.authAttempt.updateMany({ data: { createdAt: new Date(Date.now() - 16 * 60_000) } });
    expect((await login("later@example.com", PASSWORD)).status).toBe(200);
    const pairKey = hashKey("later@example.com|203.0.113.10");
    expect(await prisma.authAttempt.count({ where: { kind: "LOGIN_PAIR", key: pairKey } })).toBe(0);
  });

  it("throttles unknown emails the same way (no account enumeration)", async () => {
    for (let i = 0; i < 5; i++) expect((await login("nobody@example.com", "x", "192.0.2.8")).status).toBe(401);
    expect((await login("nobody@example.com", "x", "192.0.2.8")).status).toBe(429);
  });

  it("blocks one IP after 20 failures across different emails", async () => {
    await register({ email: "real@example.com", password: PASSWORD }, "198.51.100.2");
    for (let i = 0; i < 20; i++) expect((await login(`guess${i}@example.com`, "x", "203.0.113.66")).status).toBe(401);
    expect((await login("real@example.com", PASSWORD, "203.0.113.66")).status).toBe(429);
    expect((await login("real@example.com", PASSWORD, "203.0.113.67")).status).toBe(200);
  });

  it("does not let a parallel burst get past the limit", async () => {
    await register({ email: "burst@example.com", password: PASSWORD }, "198.51.100.5");
    const results = await Promise.all(Array.from({ length: 12 }, () => login("burst@example.com", "wrong-password", "192.0.2.9")));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(7);
  });

  it("does not count a successful sign-in as a failure", async () => {
    await register({ email: "fine@example.com", password: PASSWORD });
    for (let i = 0; i < 8; i++) expect((await login("fine@example.com", PASSWORD)).status).toBe(200);
    expect(await prisma.authAttempt.count({ where: { kind: { in: ["LOGIN_PAIR", "LOGIN_EMAIL", "LOGIN_IP"] } } })).toBe(0);
  });

  it("stores only hashes, never the email or the IP", async () => {
    await login("private@example.com", "x", "203.0.113.77");
    const rows = await prisma.authAttempt.findMany();
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r.key).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(r)).not.toMatch(/private@example\.com|203\.0\.113\.77/);
    }
  });

  it("counts a wrong current password on the password-change form against the account", async () => {
    const user = await createTestUser({ email: "changer@example.com" });
    for (let i = 0; i < 5; i++) {
      const res = await call(
        passwordPUT as Handler,
        authedRequest(user, "PUT", "/api/auth/password", { current: "nope-nope-nope", next: "brand-new-password" }),
      );
      expect(res.status).toBe(400);
    }
    const blocked = await call(
      passwordPUT as Handler,
      authedRequest(user, "PUT", "/api/auth/password", { current: TEST_USER_PASSWORD, next: "brand-new-password" }),
    );
    expect(blocked.status).toBe(429);
  });
});

describe("sign-up and setup-code throttling", () => {
  it("allows 10 sign-ups per IP per hour, then refuses", async () => {
    for (let i = 0; i < 10; i++)
      expect((await register({ email: `new${i}@example.com`, password: PASSWORD }, "203.0.113.20")).status).toBe(201);
    const blocked = await register({ email: "new10@example.com", password: PASSWORD }, "203.0.113.20");
    expect(blocked.status).toBe(429);
    expect(await prisma.user.count({ where: { email: "new10@example.com" } })).toBe(0);
    expect((await register({ email: "new10@example.com", password: PASSWORD }, "203.0.113.21")).status).toBe(201);
  });

  it("refuses setup-code guesses from an IP after 5 wrong codes, even the right code", async () => {
    await resetDatabase({ claimLegacy: false });
    const code = await ensureSetupCode();
    for (let i = 0; i < 5; i++) {
      const res = await register({ email: `try${i}@example.com`, password: PASSWORD, setupCode: `WRNG-000${i}` }, "203.0.113.30");
      expect(res.body?.error?.code).toBe("INVALID_SETUP_CODE");
    }
    const blocked = await register({ email: "owner@example.com", password: PASSWORD, setupCode: code! }, "203.0.113.30");
    expect(blocked.status).toBe(429);
    expect(await prisma.user.count({ where: { claimedAt: { not: null } } })).toBe(0);
    // Starting Google sign-in with a setup code is refused from that IP too.
    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    try {
      const google = await call(googlePOST as Handler, request("/api/auth/google", { setupCode: code! }, "203.0.113.30"));
      expect(google.status).toBe(429);
      const elsewhere = await call(googlePOST as Handler, request("/api/auth/google", { setupCode: code! }, "203.0.113.32"));
      expect(elsewhere.status).toBe(200);
    } finally {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
    }
    // Another IP still can claim with the right code.
    expect((await register({ email: "owner@example.com", password: PASSWORD, setupCode: code! }, "203.0.113.31")).status).toBe(201);
  });
});

describe("attempt table cap", () => {
  it("drops the oldest attempts beyond the cap and keeps the newest", async () => {
    expect(MAX_ATTEMPT_ROWS).toBe(100_000);
    const base = Date.now() - 60_000;
    for (let i = 0; i < 7; i++) {
      await prisma.authAttempt.create({ data: { kind: "LOGIN_IP", key: hashKey(`ip-${i}`), createdAt: new Date(base + i * 1000) } });
    }
    expect(await pruneAttempts(5)).toBe(2);
    const left = await prisma.authAttempt.findMany({ orderBy: { createdAt: "asc" }, select: { key: true } });
    expect(left.map((r) => r.key)).toEqual([2, 3, 4, 5, 6].map((i) => hashKey(`ip-${i}`)));
    expect(await pruneAttempts(5)).toBe(0);
  });
});
