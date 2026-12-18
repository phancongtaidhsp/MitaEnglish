import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/db", () => ({ prisma: {}, withWriteLock: <T>(fn: () => T) => fn() }));

const { clientIp, hashKey, retryAfterSeconds, THROTTLE_LIMITS } = await import("@/server/auth/throttle");

describe("hashKey", () => {
  it("is a stable SHA-256 hex digest that never contains the input", () => {
    const h = hashKey("someone@example.com");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(hashKey("someone@example.com"));
    expect(h).not.toContain("someone");
    expect(hashKey("a")).not.toBe(hashKey("b"));
  });
});

describe("clientIp", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses the last X-Forwarded-For entry when no proxy is trusted", () => {
    const h = new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" });
    expect(clientIp(h)).toBe("10.0.0.1");
  });

  it("behind one load balancer, takes the address it appended, not what the client sent", () => {
    vi.stubEnv("TRUST_PROXY_HOPS", "1");
    // Next.js never appends; the load balancer appends the real client after the spoofed value.
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("203.0.113.9");
  });

  it("behind two trusted proxies, takes the second entry from the right", () => {
    vi.stubEnv("TRUST_PROXY_HOPS", "2");
    const h = new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9, 10.0.0.1" });
    expect(clientIp(h)).toBe("203.0.113.9");
  });

  it("falls back to the left-most entry when there are fewer entries than hops", () => {
    vi.stubEnv("TRUST_PROXY_HOPS", "3");
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.9" }))).toBe("203.0.113.9");
  });

  it("returns 'unknown' without the header and ignores a bad hop count", () => {
    vi.stubEnv("TRUST_PROXY_HOPS", "abc");
    expect(clientIp(new Headers())).toBe("unknown");
    expect(clientIp(new Headers({ "x-forwarded-for": " 192.0.2.1 " }))).toBe("192.0.2.1");
  });
});

describe("retryAfterSeconds", () => {
  const now = new Date("2026-12-18T10:00:00Z");
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

  it("is zero below the limit", () => {
    expect(retryAfterSeconds([minutesAgo(1), minutesAgo(2)], THROTTLE_LIMITS.LOGIN_PAIR, now)).toBe(0);
  });

  it("waits until the oldest attempt that keeps the count at the limit leaves the window", () => {
    // 5 failures in 15 minutes: the 5th most recent (10 min ago) leaves the window in 5 minutes.
    const attempts = [1, 2, 3, 4, 10, 14].map(minutesAgo);
    expect(retryAfterSeconds(attempts, THROTTLE_LIMITS.LOGIN_PAIR, now)).toBe(5 * 60);
  });

  it("ignores attempts outside the window", () => {
    const attempts = [1, 2, 3, 4, 16, 20].map(minutesAgo);
    expect(retryAfterSeconds(attempts, THROTTLE_LIMITS.LOGIN_PAIR, now)).toBe(0);
  });

  it("defines the documented limits", () => {
    expect(THROTTLE_LIMITS).toEqual({
      LOGIN_PAIR: { max: 5, windowMs: 15 * 60_000 },
      LOGIN_EMAIL: { max: 50, windowMs: 15 * 60_000 },
      LOGIN_IP: { max: 20, windowMs: 15 * 60_000 },
      REGISTER_IP: { max: 10, windowMs: 60 * 60_000 },
      SETUP_CODE_IP: { max: 5, windowMs: 15 * 60_000 },
      RESET_EMAIL: { max: 5, windowMs: 60 * 60_000 },
      RESET_IP: { max: 10, windowMs: 60 * 60_000 },
      VERIFY_SEND_EMAIL: { max: 5, windowMs: 60 * 60_000 },
    });
  });
});
