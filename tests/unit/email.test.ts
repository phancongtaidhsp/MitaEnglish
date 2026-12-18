import { describe, expect, it } from "vitest";
import { DEFAULT_FROM, emailLinkOrigin, readEmailConfig } from "@/server/email/config";
import { resetPasswordMessage, verifyEmailMessage } from "@/server/email/templates";

const smtpEnv = {
  NODE_ENV: "production",
  SMTP_HOST: "email-smtp.eu-west-1.amazonaws.com",
  SMTP_USER: "user",
  SMTP_PASSWORD: "secret",
  EMAIL_FROM: "VocabFlow <no-reply@example.com>",
  APP_URL: "https://vocab.example.com/app",
} as unknown as NodeJS.ProcessEnv;

const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv;

describe("email settings", () => {
  it("refuses the in-memory transport in production", () => {
    expect(readEmailConfig(env({ NODE_ENV: "production", EMAIL_TRANSPORT: "memory" }))).toMatchObject({ transport: "off" });
  });

  it("writes to the outbox in development and is off in production without SMTP", () => {
    expect(readEmailConfig(env({ NODE_ENV: "development" }))).toMatchObject({ transport: "outbox", from: DEFAULT_FROM, problem: null });
    expect(readEmailConfig(env({ NODE_ENV: "production" }))).toMatchObject({ transport: "off", problem: null });
  });

  it("uses SMTP with STARTTLS on 587 and implicit TLS on 465", () => {
    expect(readEmailConfig(smtpEnv)).toMatchObject({
      transport: "smtp",
      appOrigin: "https://vocab.example.com",
      smtp: { host: "email-smtp.eu-west-1.amazonaws.com", port: 587, secure: false, user: "user", pass: "secret" },
    });
    expect(readEmailConfig({ ...smtpEnv, SMTP_PORT: "465" }).smtp).toMatchObject({ port: 465, secure: true });
  });

  it("turns SMTP off, saying why, when a required setting is missing or wrong", () => {
    expect(readEmailConfig({ ...smtpEnv, APP_URL: "" })).toMatchObject({ transport: "off", problem: "SMTP needs APP_URL" });
    expect(readEmailConfig({ ...smtpEnv, EMAIL_FROM: "", APP_URL: "" })).toMatchObject({ problem: "SMTP needs EMAIL_FROM, APP_URL" });
    expect(readEmailConfig({ ...smtpEnv, SMTP_PORT: "99999" })).toMatchObject({ transport: "off" });
    expect(readEmailConfig({ ...smtpEnv, SMTP_PASSWORD: "" })).toMatchObject({ transport: "off" });
    expect(readEmailConfig({ ...smtpEnv, EMAIL_TRANSPORT: "carrier-pigeon" })).toMatchObject({ transport: "off" });
    // The reason never contains a setting's value.
    expect(readEmailConfig({ ...smtpEnv, APP_URL: "" }).problem).not.toContain("secret");
  });

  it("builds links from APP_URL; only local transports fall back to the request", () => {
    expect(emailLinkOrigin(() => "http://evil.example", smtpEnv)).toBe("https://vocab.example.com");
    expect(emailLinkOrigin(() => "http://127.0.0.1:3001", env({ NODE_ENV: "development" }))).toBe("http://127.0.0.1:3001");
    expect(() => emailLinkOrigin(() => "http://evil.example", env({ NODE_ENV: "production", EMAIL_TRANSPORT: "off" }))).toThrow();
  });
});

describe("email messages", () => {
  const link = "https://vocab.example.com/verify-email#token=abc_DEF-123";

  it("carry the link in text and HTML, and no name", () => {
    const m = verifyEmailMessage("a@example.com", link);
    expect(m).toMatchObject({ to: "a@example.com", subject: "Confirm your VocabFlow email address" });
    expect(m.text).toContain(link);
    expect(m.text).toContain("24 hours");
    expect(m.html).toContain(`href="${link}"`);
    expect(m.text.startsWith("Hi,\n")).toBe(true);
    expect(m.text).toContain("signed in");
  });

  it("say a reset link works once for an hour", () => {
    const m = resetPasswordMessage("a@example.com", link);
    expect(m.subject).toBe("Reset your VocabFlow password");
    expect(m.text.startsWith("Hi,")).toBe(true);
    expect(m.text).toContain("1 hour and only once");
  });
});
