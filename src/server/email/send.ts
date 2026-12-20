import "server-only";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import nodemailer, { type Transporter } from "nodemailer";
import { AppError } from "@/server/errors";
import { logger } from "@/server/logger";
import { readEmailConfig, type SmtpConfig } from "./config";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** What an email is for; the only detail about it that is ever logged. */
export type EmailKind = "verify-email" | "reset-password";

const memoryOutbox: (EmailMessage & { kind: EmailKind })[] = [];
let smtpCache: { key: string; transporter: Transporter } | null = null;

function smtpTransporter(cfg: SmtpConfig): Transporter {
  const key = JSON.stringify(cfg);
  if (smtpCache?.key !== key) {
    smtpCache = {
      key,
      transporter: nodemailer.createTransport({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        // Without implicit TLS, refuse to send the password or the email over a plain connection.
        requireTLS: !cfg.secure,
        ...(cfg.user && cfg.pass ? { auth: { user: cfg.user, pass: cfg.pass } } : {}),
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      }),
    };
  }
  return smtpCache.transporter;
}

/** Error text without email addresses (SMTP servers like to quote the rejected recipient). */
function scrub(message: string): string {
  return message.replace(/[^\s<>@"']+@[^\s<>@"']+/g, "[address]").slice(0, 300);
}

/** Send now; throws 503 `EMAIL_DISABLED` when this server cannot send email. */
export async function sendEmail(kind: EmailKind, message: EmailMessage): Promise<void> {
  const cfg = readEmailConfig();
  switch (cfg.transport) {
    case "off":
      throw new AppError("EMAIL_DISABLED", "Email is not set up on this server.", 503);
    case "memory":
      memoryOutbox.push({ ...message, kind });
      return;
    case "outbox": {
      await mkdir(cfg.outboxDir, { recursive: true });
      const file = `${new Date().toISOString().replace(/[:.]/g, "-")}-${kind}-${randomBytes(3).toString("hex")}.txt`;
      const body = `From: ${cfg.from}\nTo: ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n`;
      await writeFile(path.join(cfg.outboxDir, file), body, { mode: 0o600 });
      logger.info("email.outbox", { kind, file });
      return;
    }
    case "smtp":
      await smtpTransporter(cfg.smtp!).sendMail({
        from: cfg.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      logger.info("email.sent", { kind });
      return;
  }
}

/**
 * Send now and wait for the mail server, so an email is never lost when the server restarts and two
 * quick re-sends cannot arrive out of order. A failure is logged with the kind and a scrubbed error
 * (no address) and reported as 502 `EMAIL_FAILED`; 503 `EMAIL_DISABLED` passes through.
 */
export async function deliverEmail(kind: EmailKind, message: EmailMessage): Promise<void> {
  try {
    await sendEmail(kind, message);
  } catch (error) {
    if (error instanceof AppError) throw error;
    logger.warn("email.failed", {
      kind,
      errorName: error instanceof Error ? error.name : "error",
      errorMessage: scrub(error instanceof Error ? error.message : String(error)),
    });
    throw new AppError("EMAIL_FAILED", "The email could not be sent. Please try again in a moment.", 502);
  }
}

/** Tests (`EMAIL_TRANSPORT=memory`): the emails sent so far, oldest first. */
export function sentEmails(): readonly (EmailMessage & { kind: EmailKind })[] {
  return memoryOutbox;
}

export function clearSentEmails(): void {
  memoryOutbox.length = 0;
}
