import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { AppError, notFound } from "@/server/errors";
import { logger } from "@/server/logger";
import { emailEnabled, emailLinkOrigin } from "@/server/email/config";
import { deliverEmail } from "@/server/email/send";
import { resetPasswordMessage, verifyEmailMessage } from "@/server/email/templates";
import { passwordInput } from "./accounts";
import { isReservedEmail, normalizeEmail } from "./email";
import { appOrigin } from "./origin";
import { reserveAttempts } from "./throttle";
import { hashPassword } from "./password";

/**
 * Email confirmation and password reset by email (phase 2b, decisions #38–#40).
 *
 * A confirmation link only works for the signed-in account it was sent for. Otherwise someone could
 * register another person's address, the real owner (or a mail scanner) would open the link and
 * mark the squatter's account as confirmed, and Google linking would then keep the squatter's
 * password (it only strips the password of unconfirmed accounts, see `signInWithGoogle`).
 *
 * Emails carry no text chosen at sign-up (such as the name): an account's name may have been
 * written by someone squatting the address, and must not end up in mail to its real owner.
 *
 * A link carries a random 32-byte token in the URL fragment (`/verify-email#token=…`), which
 * browsers never send to the server, so it stays out of request logs and Referer headers; the page
 * posts it back. Only its SHA-256 is stored (`EmailToken`). A token is single-use, tied to the
 * address it was sent to, and replaced when a newer link of the same purpose is sent.
 */
export type EmailLinkPurpose = "VERIFY_EMAIL" | "RESET_PASSWORD";

export const LINK_TTL_MS: Record<EmailLinkPurpose, number> = {
  VERIFY_EMAIL: 24 * 60 * 60_000,
  RESET_PASSWORD: 60 * 60_000,
};

const PAGE: Record<EmailLinkPurpose, string> = { VERIFY_EMAIL: "/verify-email", RESET_PASSWORD: "/reset-password" };

const invalidLink = () => new AppError("INVALID_LINK", "This link is invalid or has expired. Ask for a new one.", 400);

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Create a token (dropping the user's older ones of this purpose and every expired one). */
async function issueToken(userId: string, email: string, purpose: EmailLinkPurpose, now: Date): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await withWriteLock(() =>
    prisma.$transaction([
      prisma.emailToken.deleteMany({ where: { OR: [{ userId, purpose }, { expiresAt: { lte: now } }] } }),
      prisma.emailToken.create({
        data: { id: hashToken(token), userId, purpose, email, createdAt: now, expiresAt: new Date(now.getTime() + LINK_TTL_MS[purpose]) },
      }),
    ]),
  );
  return token;
}

/** The origin for links sent in reply to this request (see `emailLinkOrigin`). */
export function linkOriginFor(headers: Headers, requestUrl: URL): string {
  return emailLinkOrigin(() => appOrigin(headers, requestUrl));
}

function linkFor(origin: string, purpose: EmailLinkPurpose, token: string): string {
  return `${origin}${PAGE[purpose]}#token=${token}`;
}

/**
 * The user a token belongs to, or a 400 `INVALID_LINK` for an unknown, expired, already used or
 * superseded token, a changed email address, or a disabled or unclaimed account.
 * Call inside the write lock when the result is acted on.
 */
async function tokenUser(tx: Prisma.TransactionClient | typeof prisma, token: string, purpose: EmailLinkPurpose, now: Date) {
  if (!token || token.length > 128) throw invalidLink();
  const row = await tx.emailToken.findUnique({
    where: { id: hashToken(token) },
    include: { user: { select: { id: true, email: true, disabledAt: true, claimedAt: true, emailVerified: true } } },
  });
  if (!row || row.purpose !== purpose || row.expiresAt.getTime() <= now.getTime()) throw invalidLink();
  const u = row.user;
  if (u.email !== row.email || u.disabledAt !== null || u.claimedAt === null) throw invalidLink();
  return { tokenId: row.id, user: u };
}

/**
 * Send (or re-send) the confirmation link to a user's own address, at most 5 per address per hour
 * (429 `TOO_MANY_ATTEMPTS`, sign-ups included). Returns `alreadyVerified` without sending or
 * counting when there is nothing to confirm. Waits for the mail server (502 `EMAIL_FAILED` on failure).
 */
export async function sendVerificationEmail(userId: string, origin: string, now = new Date()): Promise<{ alreadyVerified: boolean }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true, claimedAt: true },
  });
  if (!user || user.claimedAt === null) throw notFound("User");
  if (user.emailVerified !== null) return { alreadyVerified: true };
  await reserveAttempts([{ kind: "VERIFY_SEND_EMAIL", value: user.email }], now);
  const token = await issueToken(userId, user.email, "VERIFY_EMAIL", now);
  await deliverEmail("verify-email", verifyEmailMessage(user.email, linkFor(origin, "VERIFY_EMAIL", token)));
  return { alreadyVerified: false };
}

/**
 * After an email + password sign-up: send the first confirmation link when this server can send
 * email. Never fails the sign-up; a problem (including the per-address limit) is logged and the user
 * can ask for a new link.
 */
export async function sendWelcomeVerification(userId: string, headers: Headers, requestUrl: URL): Promise<void> {
  if (!emailEnabled()) return;
  try {
    await sendVerificationEmail(userId, linkOriginFor(headers, requestUrl));
  } catch (error) {
    logger.warn("email.verify_not_sent", { userId, errorName: error instanceof Error ? error.name : "error" });
  }
}

/**
 * Mark the signed-in user's address as confirmed. A link sent for another account is refused as
 * invalid and stays usable by its own account. The token is used up.
 */
export async function confirmEmail(userId: string, token: string, now = new Date()): Promise<void> {
  await withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      const { tokenId, user } = await tokenUser(tx, token, "VERIFY_EMAIL", now);
      if (user.id !== userId) throw invalidLink();
      await tx.emailToken.delete({ where: { id: tokenId } });
      if (user.emailVerified === null) await tx.user.update({ where: { id: user.id }, data: { emailVerified: now } });
    }),
  );
  logger.info("auth.email_confirmed");
}

/**
 * Send a reset link when `rawEmail` belongs to an active account; do nothing otherwise. The caller
 * answers the same way in both cases. Google-only accounts may use it to set a first password.
 */
export async function requestPasswordReset(rawEmail: string, origin: string, now = new Date()): Promise<void> {
  const email = normalizeEmail(rawEmail);
  if (isReservedEmail(email)) return;
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, disabledAt: true, claimedAt: true } });
  if (!user || user.disabledAt !== null || user.claimedAt === null) return;
  const token = await issueToken(user.id, email, "RESET_PASSWORD", now);
  await deliverEmail("reset-password", resetPasswordMessage(email, linkFor(origin, "RESET_PASSWORD", token)));
}

/** Whether a reset token is currently usable (the page checks this before asking for a password). */
export async function checkResetToken(token: string, now = new Date()): Promise<void> {
  await tokenUser(prisma, token, "RESET_PASSWORD", now);
}

/**
 * Set a new password with a reset link. Opening the link also proves the address, so it is marked
 * confirmed. Every session is signed out and every reset link of the user stops working.
 */
export async function resetPassword(token: string, password: string, now = new Date()): Promise<void> {
  const value = passwordInput.parse(password);
  // Reject bad links before the slow hash, and again inside the lock in case it was used meanwhile.
  await tokenUser(prisma, token, "RESET_PASSWORD", now);
  const passwordHash = await hashPassword(value);
  const userId = await withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      const { user } = await tokenUser(tx, token, "RESET_PASSWORD", now);
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, emailVerified: user.emailVerified ?? now } });
      await tx.emailToken.deleteMany({ where: { userId: user.id, purpose: "RESET_PASSWORD" } });
      await tx.authSession.deleteMany({ where: { userId: user.id } });
      return user.id;
    }),
  );
  logger.info("auth.password_reset", { userId });
}
