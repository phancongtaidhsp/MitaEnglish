import { NextRequest } from "next/server";
import { getRedirectUrl, unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "@/proxy";

const nextConfig = {};
const matches = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig, url });

describe("proxy matcher", () => {
  it("runs on pages and skips API routes, assets, the sign-in, email-link and privacy pages", () => {
    for (const url of [
      "/",
      "/stats",
      "/library/abc?tab=1",
      "/admin",
      "/account",
      "/session/x",
      "/review/session",
      "/loginx",
      "/registers",
      "/privacyx",
      "/forgot-passwords",
      "/verify-emailx",
    ]) {
      expect(matches(url), url).toBe(true);
    }
    for (const url of [
      "/api/auth/me",
      "/api/admin/users",
      "/_next/static/chunk.js",
      "/_next/image?url=x",
      "/favicon.ico",
      "/login",
      "/login?next=%2F",
      "/register",
      "/privacy",
      "/forgot-password",
      "/reset-password",
      "/verify-email",
    ]) {
      expect(matches(url), url).toBe(false);
    }
  });
});

describe("proxy", () => {
  it("redirects to /login with the path and query when there is no session cookie", () => {
    // Like a browser on http://127.0.0.1:3000: the Host header keeps the loopback address.
    const res = proxy(new NextRequest("http://127.0.0.1:3000/library?q=risk&page=2", { headers: { host: "127.0.0.1:3000" } }));
    expect(getRedirectUrl(res)).toBe("http://127.0.0.1:3000/login?next=%2Flibrary%3Fq%3Drisk%26page%3D2");
  });

  it("passes the real path in x-vf-path, overwriting a client-sent value", () => {
    const req = new NextRequest("http://127.0.0.1:3000/stats?range=30d", {
      headers: { cookie: "vf_session=abc", "x-vf-path": "//evil.com" },
    });
    const res = proxy(req);
    expect(getRedirectUrl(res)).toBeNull();
    expect(res.headers.get("x-middleware-request-x-vf-path")).toBe("/stats?range=30d");
  });
});
