import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as forgotPOST } from "@/app/api/auth/forgot-password/route";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { GET as meGET } from "@/app/api/auth/me/route";
import { POST as registerPOST } from "@/app/api/auth/register/route";
import { POST as resetPOST } from "@/app/api/auth/reset-password/route";
import { POST as verifyPOST } from "@/app/api/auth/verify-email/route";
import { POST as resendPOST } from "@/app/api/auth/verify-email/resend/route";
import { prisma } from "@/server/db";
import { signInWithGoogle } from "@/server/auth/accounts";
import { adminResetPassword } from "@/server/auth/admin";
import { checkResetToken, LINK_TTL_MS } from "@/server/auth/email-links";
import { validateSessionToken } from "@/server/auth/session";
import { clearSentEmails, sentEmails } from "@/server/email/send";
import { authedRequest, createTestUser, LEGACY_OWNER_ID, resetDatabase } from "./helpers";

const ORIGIN = "http://127.0.0.1:3000";
const PASSWORD = "correct-horse-battery";
const NEW_PASSWORD = "a-brand-new-password";

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

function request(path: string, body: unknown, opts: { ip?: string; origin?: string; host?: string } = {}): NextRequest {
  const origin = opts.origin ?? ORIGIN;
  return new NextRequest(`${origin}${path}`, {
    method: "POST",
    headers: {
      origin,
      host: opts.host ?? new URL(origin).host,
      "content-type": "application/json",
      "x-forwarded-for": opts.ip ?? "203.0.113.10",
    },
    body: JSON.stringify(body),
  });
}

async function call(handler: Handler, req: NextRequest) {
  const res = await handler(req, { params: Promise.resolve({}) });
  const body = (await res.json().catch(() => null)) as ({ error?: { code: string; message: string } } & Record<string, unknown>) | null;
  return { status: res.status, body, res };
}

/** Sign up with email + password; returns the new session (like the browser's cookie). */
async function register(email: string, ip?: string) {
  const r = await call(registerPOST as Handler, request("/api/auth/register", { email, password: PASSWORD }, { ip }));
  const cookie = r.res.headers.getSetCookie().find((c) => c.startsWith("vf_session="));
  return { status: r.status, token: cookie ? cookie.slice("vf_session=".length).split(";")[0]! : "" };
}
const forgot = (email: string, opts?: Parameters<typeof request>[2]) =>
  call(forgotPOST as Handler, request("/api/auth/forgot-password", { email }, opts));
const reset = (token: string, password?: string) =>
  call(resetPOST as Handler, request("/api/auth/reset-password", password === undefined ? { token } : { token, password }));
/** Open a confirmation link as `as` (signed in), or signed out. */
const verify = (token: string, as?: { token: string }) =>
  call(
    verifyPOST as Handler,
    as ? authedRequest(as, "POST", "/api/auth/verify-email", { token }) : request("/api/auth/verify-email", { token }),
  );
const login = (email: string, password: string) => call(loginPOST as Handler, request("/api/auth/login", { email, password }));

/** The emails sent so far (sending is awaited by the request). */
async function outbox() {
  return sentEmails();
}

function tokenOf(email: { text: string } | undefined): string {
  const match = email?.text.match(/#token=([A-Za-z0-9_-]+)/);
  if (!match) throw new Error("no link in the email");
  return match[1]!;
}

beforeEach(async () => {
  await resetDatabase();
  clearSentEmails();
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("confirming an email address", () => {
  it("sends a link after sign-up; the link confirms the address once, for its own signed-in account", async () => {
    const session = await register("new@example.com");
    expect(session.status).toBe(201);
    const [mail, ...rest] = await outbox();
    expect(rest).toHaveLength(0);
    expect(mail).toMatchObject({ kind: "verify-email", to: "new@example.com", subject: "Confirm your VocabFlow email address" });
    expect(mail!.text).toContain(`${ORIGIN}/verify-email#token=`);
    expect(mail!.html).toContain(`${ORIGIN}/verify-email#token=`);
    expect(mail!.text).not.toContain(PASSWORD);
    expect(mail!.text.startsWith("Hi,\n")).toBe(true);

    const user = await prisma.user.findUniqueOrThrow({ where: { email: "new@example.com" } });
    expect(user.emailVerified).toBeNull();
    const token = tokenOf(mail);
    // Only the hash is stored.
    expect(JSON.stringify(await prisma.emailToken.findMany())).not.toContain(token);

    expect((await verify(token)).status).toBe(401); // signed out: nothing happens
    expect((await verify(token, session)).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified).not.toBeNull();
    const again = await verify(token, session);
    expect(again.status).toBe(400);
    expect(again.body?.error?.code).toBe("INVALID_LINK");
  });

  it("tells the app whether the user is confirmed and whether email works", async () => {
    const u = await createTestUser({ email: "me@example.com" });
    const res = await (meGET as Handler)(authedRequest(u, "GET", "/api/auth/me"), { params: Promise.resolve({}) });
    expect(await res.json()).toMatchObject({ user: { email: "me@example.com", emailVerified: false }, emailEnabled: true });
  });

  it("re-sends a link; only the newest one works, an expired one never does", async () => {
    const u = await createTestUser({ email: "slow@example.com" });
    const resend = () => call(resendPOST as Handler, authedRequest(u, "POST", "/api/auth/verify-email/resend"));
    expect((await resend()).body).toMatchObject({ ok: true, alreadyVerified: false });
    expect((await resend()).status).toBe(200);
    const [first, second] = await outbox();
    expect((await verify(tokenOf(first), u)).status).toBe(400);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + LINK_TTL_MS.VERIFY_EMAIL + 1000);
    try {
      expect((await verify(tokenOf(second), u)).status).toBe(400);
    } finally {
      vi.useRealTimers();
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).emailVerified).toBeNull();
  });

  it("does not send to a confirmed address and limits confirmation emails to 5 per address an hour", async () => {
    const u = await createTestUser({ email: "busy@example.com" });
    const resend = () => call(resendPOST as Handler, authedRequest(u, "POST", "/api/auth/verify-email/resend"));
    for (let i = 0; i < 5; i++) expect((await resend()).status).toBe(200);
    const blocked = await resend();
    expect(blocked.status).toBe(429);
    expect(blocked.body?.error?.code).toBe("TOO_MANY_ATTEMPTS");

    const done = await createTestUser({ email: "done@example.com" });
    await prisma.user.update({ where: { id: done.id }, data: { emailVerified: new Date() } });
    clearSentEmails();
    const res = await call(resendPOST as Handler, authedRequest(done, "POST", "/api/auth/verify-email/resend"));
    expect(res.body).toMatchObject({ ok: true, alreadyVerified: true });
    expect(await outbox()).toHaveLength(0);
  });

  it("counts sign-up emails per address, so sign-up → delete → sign-up cannot flood an inbox", async () => {
    for (let i = 0; i < 6; i++) {
      expect((await register("target@example.com", `198.51.100.${i}`)).status).toBe(201);
      await prisma.user.delete({ where: { email: "target@example.com" } });
    }
    expect(await outbox()).toHaveLength(5);
  });

  it("stops a link working when the account is disabled", async () => {
    const session = await register("gone@example.com");
    const token = tokenOf((await outbox())[0]);
    await prisma.user.update({ where: { email: "gone@example.com" }, data: { disabledAt: new Date() } });
    expect((await verify(token, session)).status).toBe(401);
    expect((await prisma.user.findUniqueOrThrow({ where: { email: "gone@example.com" } })).emailVerified).toBeNull();
  });

  it("never confirms a squatted address for the squatter, so Google sign-in still removes their password", async () => {
    // Someone registers the victim's address; the confirmation email goes to the victim.
    const squatter = await register("victim@example.com");
    const token = tokenOf((await outbox())[0]);
    // The victim (or a mail scanner) opens it signed out, or signed in to their own other account.
    expect((await verify(token)).status).toBe(401);
    const other = await createTestUser({ email: "victim-other@example.com" });
    const foreign = await verify(token, other);
    expect(foreign.status).toBe(400);
    expect(foreign.body?.error?.code).toBe("INVALID_LINK");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).emailVerified).toBeNull();
    const squatted = await prisma.user.findUniqueOrThrow({ where: { email: "victim@example.com" } });
    expect(squatted.emailVerified).toBeNull();

    await signInWithGoogle({ sub: "g-victim", email: "victim@example.com", emailVerified: true, name: null, picture: null });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: squatted.id } })).passwordHash).toBeNull();
    expect(await validateSessionToken(squatter.token)).toBeNull();
  });

  it("keeps the password when Google is linked to an address its own account confirmed", async () => {
    const session = await register("both@example.com");
    expect((await verify(tokenOf((await outbox())[0]), session)).status).toBe(200);
    await signInWithGoogle({ sub: "g-both", email: "both@example.com", emailVerified: true, name: null, picture: null });
    expect((await prisma.user.findUniqueOrThrow({ where: { email: "both@example.com" } })).passwordHash).not.toBeNull();
  });
});

describe("resetting a password by email", () => {
  it("answers the same for unknown addresses and sends nothing", async () => {
    const res = await forgot("nobody@example.com");
    expect({ status: res.status, body: res.body }).toEqual({ status: 200, body: { ok: true } });
    expect(await outbox()).toHaveLength(0);
  });

  it("sets a new password with the link, confirms the address, signs out everywhere and works only once", async () => {
    const u = await createTestUser({ email: "lost@example.com" });
    expect((await forgot(" Lost@Example.com ")).status).toBe(200);
    const [mail] = await outbox();
    expect(mail).toMatchObject({ kind: "reset-password", to: "lost@example.com", subject: "Reset your VocabFlow password" });
    expect(mail!.text).toContain(`${ORIGIN}/reset-password#token=`);
    const token = tokenOf(mail);

    expect((await reset(token)).status).toBe(200); // the page's check does not use the link up
    const short = await reset(token, "short");
    expect(short.status).toBe(422);
    expect((await reset(token, NEW_PASSWORD)).status).toBe(200);

    expect(await validateSessionToken(u.token)).toBeNull();
    expect((await login("lost@example.com", NEW_PASSWORD)).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).emailVerified).not.toBeNull();
    const reused = await reset(token, "yet-another-password");
    expect(reused.status).toBe(400);
    expect(reused.body?.error?.code).toBe("INVALID_LINK");
    expect(await prisma.emailToken.count({ where: { userId: u.id } })).toBe(0);
  });

  it("lets a Google-only account set a first password", async () => {
    const g = await createTestUser({ email: "google@example.com", password: null });
    await forgot("google@example.com");
    expect((await reset(tokenOf((await outbox())[0]), NEW_PASSWORD)).status).toBe(200);
    expect((await login("google@example.com", NEW_PASSWORD)).status).toBe(200);
    expect(g.id).toBeTruthy();
  });

  it("keeps only the newest link, which expires after an hour", async () => {
    await createTestUser({ email: "twice@example.com" });
    await forgot("twice@example.com");
    await forgot("twice@example.com");
    const [first, second] = await outbox();
    expect((await reset(tokenOf(first))).status).toBe(400);
    const token = tokenOf(second);
    await expect(checkResetToken(token, new Date(Date.now() + LINK_TTL_MS.RESET_PASSWORD - 60_000))).resolves.toBeUndefined();
    await expect(checkResetToken(token, new Date(Date.now() + LINK_TTL_MS.RESET_PASSWORD + 1000))).rejects.toMatchObject({
      code: "INVALID_LINK",
    });
  });

  it("uses a link only once when two resets race", async () => {
    await createTestUser({ email: "race@example.com" });
    await forgot("race@example.com");
    const token = tokenOf((await outbox())[0]);
    const results = await Promise.all([reset(token, NEW_PASSWORD), reset(token, "another-new-password")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it("cancels reset links when an administrator sets a temporary password", async () => {
    const u = await createTestUser({ email: "helped@example.com" });
    await forgot("helped@example.com");
    const token = tokenOf((await outbox())[0]);
    await adminResetPassword(LEGACY_OWNER_ID, u.id);
    expect((await reset(token)).status).toBe(400);
  });

  it("sends nothing to a disabled account", async () => {
    const u = await createTestUser({ email: "off@example.com" });
    await prisma.user.update({ where: { id: u.id }, data: { disabledAt: new Date() } });
    expect((await forgot("off@example.com")).status).toBe(200);
    expect(await outbox()).toHaveLength(0);
  });

  it("limits requests to 5 per address an hour and 10 per network address", async () => {
    await createTestUser({ email: "flood@example.com" });
    for (let i = 0; i < 5; i++) expect((await forgot("flood@example.com", { ip: `198.51.100.${i}` })).status).toBe(200);
    expect((await forgot("flood@example.com", { ip: "198.51.100.99" })).status).toBe(429);
    expect(await outbox()).toHaveLength(5);

    for (let i = 0; i < 10; i++) expect((await forgot(`x${i}@example.com`, { ip: "192.0.2.50" })).status).toBe(200);
    const blocked = await forgot("x99@example.com", { ip: "192.0.2.50" });
    expect(blocked.status).toBe(429);
    expect(blocked.body?.error?.code).toBe("TOO_MANY_ATTEMPTS");
  });

  it("builds links from APP_URL, never from the request's Host header", async () => {
    vi.stubEnv("APP_URL", "https://vocab.example.com");
    await createTestUser({ email: "host@example.com" });
    const res = await forgot("host@example.com", { origin: "https://vocab.example.com", host: "evil.example" });
    expect(res.status).toBe(200);
    const [mail] = await outbox();
    expect(mail!.text).toContain("https://vocab.example.com/reset-password#token=");
    expect(mail!.text).not.toContain("evil.example");
  });
});

describe("without email", () => {
  it("refuses reset requests, sends nothing after sign-up and tells the app", async () => {
    vi.stubEnv("EMAIL_TRANSPORT", "off");
    const res = await forgot("someone@example.com");
    expect(res.status).toBe(503);
    expect(res.body?.error?.code).toBe("EMAIL_DISABLED");
    expect((await register("quiet@example.com")).status).toBe(201);
    expect(await outbox()).toHaveLength(0);
    const u = await createTestUser();
    const me = await (meGET as Handler)(authedRequest(u, "GET", "/api/auth/me"), { params: Promise.resolve({}) });
    expect(await me.json()).toMatchObject({ emailEnabled: false });
    expect((await call(resendPOST as Handler, authedRequest(u, "POST", "/api/auth/verify-email/resend"))).status).toBe(503);
  });

  it("reports a mail server failure (502) instead of losing the email", async () => {
    await createTestUser({ email: "down@example.com" });
    vi.stubEnv("EMAIL_TRANSPORT", "smtp");
    vi.stubEnv("SMTP_HOST", "127.0.0.1");
    vi.stubEnv("SMTP_PORT", "1"); // nothing listens: connection refused
    vi.stubEnv("EMAIL_FROM", "VocabFlow <no-reply@example.com>");
    vi.stubEnv("APP_URL", ORIGIN);
    const res = await forgot("down@example.com");
    expect(res.status).toBe(502);
    expect(res.body?.error).toMatchObject({ code: "EMAIL_FAILED", message: "The email could not be sent. Please try again in a moment." });
    expect(JSON.stringify(res.body)).not.toContain("down@example.com");
  });

  it("turns SMTP off when APP_URL is missing", async () => {
    vi.stubEnv("EMAIL_TRANSPORT", "");
    vi.stubEnv("SMTP_HOST", "smtp.example.com");
    vi.stubEnv("EMAIL_FROM", "VocabFlow <no-reply@example.com>");
    vi.stubEnv("APP_URL", "");
    expect((await forgot("someone@example.com")).status).toBe(503);
  });
});
