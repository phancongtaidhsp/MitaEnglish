import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

/**
 * Hand-written Google OAuth 2.0 + OpenID Connect (authorization code flow with PKCE S256).
 * No library: the authorization URL is built here, the code is exchanged with `fetch`, and the
 * ID token's payload is decoded and its claims checked. The signature is not verified because
 * the token comes straight from Google's token endpoint over TLS (Google's documented guidance
 * for server-side flows).
 */

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
}

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
export const GOOGLE_CALLBACK_PATH = "/api/auth/google/callback";
const TOKEN_TIMEOUT_MS = 10_000;

/** Thrown for every failure of the Google exchange; messages never contain tokens or emails. */
export class GoogleAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleAuthError";
  }
}

export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

/**
 * Redirect URI registered with Google: `${APP_URL}/api/auth/google/callback`. When `APP_URL`
 * is empty (local development) it falls back to `requestOrigin`, the origin the browser used
 * (compute it with `appOrigin()` from `./origin`, which reads the Host header because
 * `req.nextUrl` rewrites 127.0.0.1 to localhost). Both the start and the callback route must
 * pass the same origin, since Google requires the two redirect URIs to match.
 */
export function googleRedirectUri(requestOrigin: string): string {
  const base = process.env.APP_URL ? new URL(process.env.APP_URL).origin : new URL(requestOrigin).origin;
  return `${base}${GOOGLE_CALLBACK_PATH}`;
}

function clientId(): string {
  const id = process.env.GOOGLE_CLIENT_ID;
  if (!id) throw new GoogleAuthError("Google sign-in is not configured");
  return id;
}

const randomToken = () => randomBytes(32).toString("base64url");
const s256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export function createGoogleAuthorization(requestOrigin: string): { url: URL; state: string; codeVerifier: string } {
  const state = randomToken();
  const codeVerifier = randomToken();
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId(),
    redirect_uri: googleRedirectUri(requestOrigin),
    scope: "openid email profile",
    state,
    code_challenge: s256(codeVerifier),
    code_challenge_method: "S256",
  }).toString();
  return { url, state, codeVerifier };
}

const tokenResponseSchema = z.object({ id_token: z.string().min(1) });

const claimsSchema = z.object({
  iss: z.string(),
  aud: z.string(),
  exp: z.number(),
  sub: z.string().min(1),
  email: z.string().min(3),
  // Google sends a boolean; tolerate the string form some OIDC providers use.
  email_verified: z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]).optional(),
  name: z.string().optional(),
  picture: z.string().optional(),
});

/** Decode and check the claims of an ID token received directly from Google's token endpoint. */
export function decodeGoogleIdToken(idToken: string, now: Date = new Date()): GoogleIdentity {
  const parts = idToken.split(".");
  if (parts.length !== 3 || !parts[1]) throw new GoogleAuthError("Malformed ID token");
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new GoogleAuthError("Malformed ID token payload");
  }
  const parsed = claimsSchema.safeParse(payload);
  if (!parsed.success) throw new GoogleAuthError("ID token is missing required claims");
  const c = parsed.data;
  if (!ISSUERS.has(c.iss)) throw new GoogleAuthError("ID token has an unexpected issuer");
  if (c.aud !== clientId()) throw new GoogleAuthError("ID token has an unexpected audience");
  if (c.exp * 1000 <= now.getTime()) throw new GoogleAuthError("ID token has expired");
  return {
    sub: c.sub,
    email: c.email,
    emailVerified: c.email_verified === true,
    name: c.name?.trim() || null,
    picture: c.picture || null,
  };
}

/** Exchange the authorization code (with its PKCE verifier) for the user's Google identity. */
export async function exchangeGoogleCode(code: string, codeVerifier: string, requestOrigin: string): Promise<GoogleIdentity> {
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  if (!secret) throw new GoogleAuthError("Google sign-in is not configured");
  let res: Response;
  try {
    res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        code,
        client_id: clientId(),
        client_secret: secret,
        redirect_uri: googleRedirectUri(requestOrigin),
        grant_type: "authorization_code",
        code_verifier: codeVerifier,
      }).toString(),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch {
    throw new GoogleAuthError("Google token request failed");
  }
  if (!res.ok) throw new GoogleAuthError(`Google token request failed with status ${res.status}`);
  const body = tokenResponseSchema.safeParse(await res.json().catch(() => null));
  if (!body.success) throw new GoogleAuthError("Google token response has no ID token");
  return decodeGoogleIdToken(body.data.id_token);
}
