import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeEmail } from "@/server/auth/email";
import { createGoogleAuthorization, exchangeGoogleCode, googleConfigured, googleRedirectUri } from "@/server/auth/google";
import { promoteAdmin } from "@/server/auth/promote";

const CLIENT_ID = "client-123.apps.googleusercontent.com";
const NOW_S = () => Math.floor(Date.now() / 1000);

/** Hand-built unsigned ID token (header.payload.signature), as Google's token endpoint returns it. */
function idToken(claims: Record<string, unknown>): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "RS256", typ: "JWT" })}.${enc(claims)}.c2lnbmF0dXJl`;
}

const goodClaims = () => ({
  iss: "https://accounts.google.com",
  aud: CLIENT_ID,
  exp: NOW_S() + 3600,
  iat: NOW_S(),
  sub: "1234567890",
  email: "Person@Example.com",
  email_verified: true,
  name: "Person Example",
  picture: "https://lh3.googleusercontent.com/a/photo",
});

function stubTokenEndpoint(body: unknown, status = 200) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
  process.env.GOOGLE_CLIENT_SECRET = "secret-xyz";
  delete process.env.APP_URL;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.APP_URL;
});

describe("normalizeEmail", () => {
  it("normalizes emails", () => expect(normalizeEmail("  A@Example.COM ")).toBe("a@example.com"));
});

describe("googleConfigured", () => {
  it("needs both the client id and secret", () => {
    expect(googleConfigured()).toBe(true);
    process.env.GOOGLE_CLIENT_SECRET = "";
    expect(googleConfigured()).toBe(false);
    process.env.GOOGLE_CLIENT_SECRET = "s";
    delete process.env.GOOGLE_CLIENT_ID;
    expect(googleConfigured()).toBe(false);
  });
});

describe("googleRedirectUri", () => {
  it("uses APP_URL when set, otherwise the request origin", () => {
    expect(googleRedirectUri("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000/api/auth/google/callback");
    process.env.APP_URL = "https://vocab.example.com/";
    expect(googleRedirectUri("http://127.0.0.1:3000")).toBe("https://vocab.example.com/api/auth/google/callback");
  });
});

describe("createGoogleAuthorization", () => {
  it("builds the authorization URL with PKCE S256", () => {
    const { url, state, codeVerifier } = createGoogleAuthorization("http://127.0.0.1:3000");
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const p = url.searchParams;
    expect(p.get("response_type")).toBe("code");
    expect(p.get("client_id")).toBe(CLIENT_ID);
    expect(p.get("redirect_uri")).toBe("http://127.0.0.1:3000/api/auth/google/callback");
    expect(p.get("scope")).toBe("openid email profile");
    expect(p.get("state")).toBe(state);
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("code_challenge")).toBe(createHash("sha256").update(codeVerifier).digest("base64url"));
    // 32 random bytes, base64url without padding.
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state).not.toBe(codeVerifier);
    expect(createGoogleAuthorization("http://127.0.0.1:3000").state).not.toBe(state);
  });
});

describe("exchangeGoogleCode", () => {
  it("posts the code with the PKCE verifier and returns the identity", async () => {
    const fetchMock = stubTokenEndpoint({ id_token: idToken(goodClaims()), access_token: "at" });
    const id = await exchangeGoogleCode("auth-code", "the-verifier", "http://127.0.0.1:3000");
    expect(id).toEqual({
      sub: "1234567890",
      email: "Person@Example.com",
      emailVerified: true,
      name: "Person Example",
      picture: "https://lh3.googleusercontent.com/a/photo",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://oauth2.googleapis.com/token");
    expect(init.method).toBe("POST");
    const body = new URLSearchParams(String(init.body));
    expect(Object.fromEntries(body)).toEqual({
      code: "auth-code",
      client_id: CLIENT_ID,
      client_secret: "secret-xyz",
      redirect_uri: "http://127.0.0.1:3000/api/auth/google/callback",
      grant_type: "authorization_code",
      code_verifier: "the-verifier",
    });
  });

  it("accepts the issuer without scheme and reports email_verified=false as is", async () => {
    stubTokenEndpoint({ id_token: idToken({ ...goodClaims(), iss: "accounts.google.com", email_verified: false, name: undefined }) });
    const id = await exchangeGoogleCode("c", "v", "http://127.0.0.1:3000");
    expect(id.emailVerified).toBe(false);
    expect(id.name).toBeNull();
  });

  it.each([
    ["wrong issuer", { iss: "https://evil.example.com" }],
    ["wrong audience", { aud: "someone-else" }],
    ["expired token", { exp: NOW_S() - 10 }],
    ["missing sub", { sub: undefined }],
    ["missing email", { email: undefined }],
  ])("rejects an ID token with %s", async (_label, override) => {
    stubTokenEndpoint({ id_token: idToken({ ...goodClaims(), ...override }) });
    await expect(exchangeGoogleCode("c", "v", "http://127.0.0.1:3000")).rejects.toThrow();
  });

  it("rejects a malformed ID token, a missing one, and a failed token request", async () => {
    stubTokenEndpoint({ id_token: "not-a-jwt" });
    await expect(exchangeGoogleCode("c", "v", "http://127.0.0.1:3000")).rejects.toThrow();
    stubTokenEndpoint({ access_token: "only" });
    await expect(exchangeGoogleCode("c", "v", "http://127.0.0.1:3000")).rejects.toThrow();
    stubTokenEndpoint({ error: "invalid_grant" }, 400);
    await expect(exchangeGoogleCode("c", "v", "http://127.0.0.1:3000")).rejects.toThrow();
  });
});

describe("promoteAdmin", () => {
  type Row = { id: string; email: string; claimedAt: Date | null };
  function fakeDb(row: Row | null) {
    const update = vi.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => ({
      id: args.where.id,
      email: row!.email,
      role: "ADMIN",
      claimedAt: (args.data.claimedAt as Date | undefined) ?? row!.claimedAt,
      disabledAt: null,
    }));
    const findUnique = vi.fn(async () => row);
    return { db: { user: { findUnique, update } } as unknown as Parameters<typeof promoteAdmin>[0], update, findUnique };
  }

  it("refuses the unclaimed legacy owner without writing", async () => {
    for (const row of [
      { id: "legacy-owner", email: "owner@vocabflow.invalid", claimedAt: null },
      { id: "legacy-owner", email: "someone@example.com", claimedAt: null },
      { id: "other", email: "x@host.invalid", claimedAt: null },
    ]) {
      const { db, update } = fakeDb(row);
      expect(await promoteAdmin(db, row.email)).toEqual({ status: "legacy_unclaimed" });
      expect(update).not.toHaveBeenCalled();
    }
  });

  it("promotes a claimed user, normalizing the email, and reports unknown emails", async () => {
    const { db, update, findUnique } = fakeDb({ id: "u1", email: "a@example.com", claimedAt: new Date("2026-12-01T00:00:00Z") });
    expect(await promoteAdmin(db, "  A@Example.com ")).toMatchObject({ status: "promoted", user: { id: "u1", role: "ADMIN" } });
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { email: "a@example.com" } }));
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: { role: "ADMIN", disabledAt: null } }));
    expect(await promoteAdmin(fakeDb(null).db, "ghost@example.com")).toEqual({ status: "not_found" });
  });
});
