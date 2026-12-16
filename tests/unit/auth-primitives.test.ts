import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { isSameOriginWrite } from "@/server/auth/origin";
import { safeNextPath } from "@/server/auth/redirect";

describe("password", () => {
  it("hashes in the documented format and verifies", async () => {
    const h = await hashPassword("correct horse 1");
    expect(h).toMatch(/^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(await verifyPassword("correct horse 1", h)).toBe(true);
    expect(await verifyPassword("wrong horse 1", h)).toBe(false);
    expect(await verifyPassword("anything", null)).toBe(false);
  });

  it("same password hashes differently (salted)", async () => {
    expect(await hashPassword("abcdefghij")).not.toBe(await hashPassword("abcdefghij"));
  });

  it("rejects malformed stored hashes", async () => {
    expect(await verifyPassword("x", "garbage")).toBe(false);
    expect(await verifyPassword("x", "scrypt$1$2$3$a$b")).toBe(false);
  });
});

describe("isSameOriginWrite", () => {
  it.each([
    ["GET", null, true],
    ["get", null, true],
    ["HEAD", null, true],
    ["OPTIONS", null, true],
    ["POST", "http://127.0.0.1:3000", true],
    ["POST", null, false],
    ["POST", "https://evil.com", false],
    ["DELETE", "http://127.0.0.1:3000.evil.com", false],
  ])("origin %s %s -> %s", (method, origin, ok) => {
    const h = new Headers(origin ? { origin } : {});
    expect(isSameOriginWrite(method, h, new URL("http://127.0.0.1:3000/api/x"), undefined)).toBe(ok);
  });

  it("compares with the Host header, not NextRequest's loopback-normalized URL", () => {
    // NextRequest rewrites 127.0.0.1 to localhost in nextUrl; the browser still sends the real origin.
    const normalized = new URL("http://localhost:3000/api/x");
    const h = new Headers({ origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" });
    expect(isSameOriginWrite("POST", h, normalized, undefined)).toBe(true);
    const evil = new Headers({ origin: "https://evil.com", host: "127.0.0.1:3000" });
    expect(isSameOriginWrite("POST", evil, normalized, undefined)).toBe(false);
  });

  it("uses APP_URL when given", () => {
    const h = new Headers({ origin: "https://vocab.example.com" });
    expect(isSameOriginWrite("POST", h, new URL("http://10.0.0.5:3000/api/x"), "https://vocab.example.com")).toBe(true);
    expect(
      isSameOriginWrite(
        "POST",
        new Headers({ origin: "http://10.0.0.5:3000" }),
        new URL("http://10.0.0.5:3000/api/x"),
        "https://vocab.example.com",
      ),
    ).toBe(false);
  });
});

describe("safeNextPath", () => {
  it.each([
    ["/learn", "/learn"],
    ["/library?q=a", "/library?q=a"],
    ["//evil.com", "/"],
    ["https://evil.com", "/"],
    ["/\\evil.com", "/"],
    ["javascript:alert(1)", "/"],
    [null, "/"],
    [undefined, "/"],
    ["", "/"],
    ["/login", "/"],
    ["/login?x=1", "/"],
    ["/register", "/"],
    ["/register#h", "/"],
    ["/a\\b", "/"],
    ["/a\nb", "/"],
    ["/loginx", "/loginx"],
  ])("safeNextPath(%s) = %s", (input, out) => expect(safeNextPath(input)).toBe(out));
});
