import path from "node:path";

/**
 * How the server sends email (phase 2b, decision #38):
 * - `smtp`: a real SMTP server (Amazon SES in phase 3, or any provider). Needs `SMTP_HOST`,
 *   `EMAIL_FROM` and `APP_URL` (links in emails must never be built from a request's Host header);
 * - `outbox`: each email is written as a text file to `EMAIL_OUTBOX_DIR` (default `data/outbox`),
 *   for development and QA without an email account;
 * - `memory`: kept in memory for tests;
 * - `off`: nothing can be sent; the app hides email features (forgot password, confirmation banner).
 *
 * `EMAIL_TRANSPORT` picks one explicitly. Without it: `smtp` when `SMTP_HOST` is set, otherwise
 * `outbox` outside production and `off` in production.
 */
export type EmailTransportKind = "smtp" | "outbox" | "memory" | "off";

export interface SmtpConfig {
  host: string;
  port: number;
  /** TLS from the first byte (port 465); otherwise STARTTLS is used when the server offers it. */
  secure: boolean;
  user: string | null;
  pass: string | null;
}

export interface EmailConfig {
  transport: EmailTransportKind;
  from: string;
  /** Origin of `APP_URL`, used for links; null when unset (then only outbox/memory may fall back to the request). */
  appOrigin: string | null;
  smtp: SmtpConfig | null;
  outboxDir: string;
  /** Why email is off although it was asked for (bad or missing settings); null otherwise. */
  problem: string | null;
}

const KINDS = new Set<EmailTransportKind>(["smtp", "outbox", "memory", "off"]);
export const DEFAULT_FROM = "VocabFlow <no-reply@vocabflow.invalid>";

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

export function readEmailConfig(env: NodeJS.ProcessEnv = process.env): EmailConfig {
  const explicit = env.EMAIL_TRANSPORT?.trim().toLowerCase();
  const host = env.SMTP_HOST?.trim() || null;
  const appOrigin = originOf(env.APP_URL);
  const from = env.EMAIL_FROM?.trim() || DEFAULT_FROM;
  const outboxDir = path.resolve(/* turbopackIgnore: true */ process.cwd(), env.EMAIL_OUTBOX_DIR?.trim() || "data/outbox");
  if (explicit && !KINDS.has(explicit as EmailTransportKind)) {
    return { transport: "off", from, appOrigin, smtp: null, outboxDir, problem: "EMAIL_TRANSPORT must be smtp, outbox, memory or off" };
  }
  if (explicit === "memory" && env.NODE_ENV === "production") {
    return { transport: "off", from, appOrigin, smtp: null, outboxDir, problem: "EMAIL_TRANSPORT=memory is for tests only" };
  }
  let transport: EmailTransportKind = explicit
    ? (explicit as EmailTransportKind)
    : host
      ? "smtp"
      : env.NODE_ENV === "production"
        ? "off"
        : "outbox";
  let problem: string | null = null;

  let smtp: SmtpConfig | null = null;
  if (transport === "smtp") {
    const port = Number(env.SMTP_PORT?.trim() || 587);
    const user = env.SMTP_USER?.trim() || null;
    const pass = env.SMTP_PASSWORD || null;
    const missing = [!host && "SMTP_HOST", !env.EMAIL_FROM?.trim() && "EMAIL_FROM", !appOrigin && "APP_URL"].filter(Boolean);
    if (missing.length > 0) problem = `SMTP needs ${missing.join(", ")}`;
    else if (!Number.isInteger(port) || port < 1 || port > 65535) problem = "SMTP_PORT is not a valid port";
    else if ((user === null) !== (pass === null)) problem = "SMTP_USER and SMTP_PASSWORD must be set together";
    if (problem) transport = "off";
    else smtp = { host: host!, port, secure: env.SMTP_SECURE?.trim() === "true" || port === 465, user, pass };
  }
  return { transport, from, appOrigin, smtp, outboxDir, problem };
}

/** Whether this server can send email at all (the forgot-password link and the banner depend on it). */
export function emailEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return readEmailConfig(env).transport !== "off";
}

/**
 * The origin links in emails point to: `APP_URL`. Only the local transports (outbox, memory) may
 * fall back to the request's own origin, because a real email must never carry a link built from
 * a Host header an attacker can set.
 */
export function emailLinkOrigin(requestOrigin: () => string, env: NodeJS.ProcessEnv = process.env): string {
  const cfg = readEmailConfig(env);
  if (cfg.appOrigin) return cfg.appOrigin;
  if (cfg.transport === "outbox" || cfg.transport === "memory") return requestOrigin();
  throw new Error("APP_URL is required to send email");
}
