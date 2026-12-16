import "server-only";
import { z } from "zod";
import { prisma, withWriteLock } from "@/server/db";
import { AppError, conflict, forbidden, notFound } from "@/server/errors";
import { ensureUserDefaults } from "./defaults";
import { isReservedEmail, normalizeEmail } from "./email";
import type { GoogleIdentity } from "./google";
import { hashPassword, verifyPassword } from "./password";
import { LEGACY_OWNER_ID } from "./constants";
import { claimLegacyOwner, verifySetupCode } from "./setup-code";

export { normalizeEmail } from "./email";
export type { GoogleIdentity } from "./google";

const GOOGLE = "google";

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

export const emailInput = z
  .string()
  .max(320)
  .transform(normalizeEmail)
  .pipe(z.email("Enter a valid email address."))
  .refine((e) => !isReservedEmail(e), "This email address cannot be used.");

export const passwordInput = z
  .string()
  .min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters.`)
  .max(PASSWORD_MAX, `Password must be at most ${PASSWORD_MAX} characters.`);

export const nameInput = z.string().trim().min(1, "Name cannot be empty.").max(80, "Name must be at most 80 characters.");

export const registerInputSchema = z.object({
  email: emailInput,
  password: passwordInput,
  // An empty name is the same as no name.
  name: z
    .string()
    .trim()
    .max(80, "Name must be at most 80 characters.")
    .optional()
    .transform((v) => v || null),
  // An empty or blank setup code is the same as none.
  setupCode: z
    .string()
    .max(64)
    .optional()
    .transform((v) => v?.trim() || undefined),
});

export type RegisterInput = z.input<typeof registerInputSchema>;

const duplicateEmail = () => conflict("An account with this email already exists.");
/** A setup code was given but is wrong, already used, or not allowed for this email (ADMIN_EMAIL). */
const invalidSetupCode = () => new AppError("INVALID_SETUP_CODE", "The setup code is not valid.", 422);

/**
 * Open sign-up with email + password (spec §7.5). With the right setup code (§7.6) the account
 * claims the legacy owner instead of creating a new user; a non-empty code that does not verify
 * creates nothing and throws 422 `INVALID_SETUP_CODE`. Throws 409 for a duplicate email and a
 * ZodError (422) for an invalid or `.invalid` email or a password outside 10–128 characters.
 */
export async function registerWithPassword(input: RegisterInput): Promise<{ userId: string; claimedLegacy: boolean }> {
  const data = registerInputSchema.parse(input);
  // scrypt is slow: hash before taking the write lock.
  const passwordHash = await hashPassword(data.password);
  return withWriteLock(async () => {
    if (await prisma.user.findUnique({ where: { email: data.email }, select: { id: true } })) throw duplicateEmail();
    if (data.setupCode && !(await verifySetupCode(data.setupCode, data.email))) throw invalidSetupCode();
    const now = new Date();
    return prisma.$transaction(async (tx) => {
      if (data.setupCode) {
        // Throwing rolls the transaction back, so a lost claim race creates nothing.
        const claimed = await claimLegacyOwner(tx, { email: data.email, name: data.name, passwordHash, emailVerified: null }, now);
        if (!claimed) throw invalidSetupCode();
        await ensureUserDefaults(LEGACY_OWNER_ID, tx);
        return { userId: LEGACY_OWNER_ID, claimedLegacy: true };
      }
      const user = await tx.user.create({ data: { email: data.email, name: data.name, passwordHash, claimedAt: now } });
      await ensureUserDefaults(user.id, tx);
      return { userId: user.id, claimedLegacy: false };
    });
  });
}

/**
 * Returns the user id, or null for an unknown email, a wrong password, a disabled user or the
 * unclaimed legacy owner. Always runs one scrypt verification so all failures take as long.
 */
export async function loginWithPassword(email: string, password: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { email: normalizeEmail(email) },
    select: { id: true, passwordHash: true, disabledAt: true, claimedAt: true },
  });
  const ok = await verifyPassword(password, user?.passwordHash ?? null);
  if (!user || !ok || user.disabledAt !== null || user.claimedAt === null) return null;
  return user.id;
}

function assertCanSignIn(user: { disabledAt: Date | null; claimedAt: Date | null }) {
  if (user.disabledAt !== null) throw forbidden("ACCOUNT_DISABLED", "This account has been disabled.");
  if (user.claimedAt === null) throw forbidden();
}

/**
 * Google sign-in, following the linking rules of spec §7.5 in order:
 * 1. a known `OAuthAccount(google, sub)` signs in its user;
 * 2. a user with the same email gets the Google account linked and `emailVerified` set; if that
 *    email was never verified, its password is removed and all its sessions are revoked (blocks
 *    an account squatted by someone who registered another person's email first). A user that
 *    already has a different Google identity is refused: a second one is never attached;
 * 3. otherwise a new user is created (or, with a setup code, the legacy owner is claimed; a
 *    non-empty code that does not verify creates nothing and throws 422 `INVALID_SETUP_CODE`).
 * The setup code is ignored by rules 1 and 2 (signing in, not signing up).
 * Throws 403 when Google has not verified the email, the user is disabled, or (rule 2) the
 * user is linked to another Google account.
 */
export async function signInWithGoogle(
  id: GoogleIdentity,
  setupCode?: string,
): Promise<{ userId: string; created: boolean; linked: boolean; claimedLegacy: boolean }> {
  if (id.emailVerified !== true) throw forbidden("GOOGLE_EMAIL_UNVERIFIED", "Your Google email address is not verified.");
  const email = normalizeEmail(id.email);
  if (isReservedEmail(email) || !z.email().safeParse(email).success) {
    throw forbidden("GOOGLE_EMAIL_REJECTED", "This Google account cannot be used to sign in.");
  }

  return withWriteLock(async () => {
    const now = new Date();
    const account = await prisma.oAuthAccount.findUnique({
      where: { provider_providerAccountId: { provider: GOOGLE, providerAccountId: id.sub } },
      include: { user: { select: { id: true, disabledAt: true, claimedAt: true } } },
    });
    if (account) {
      assertCanSignIn(account.user);
      return { userId: account.user.id, created: false, linked: false, claimedLegacy: false };
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      assertCanSignIn(existing);
      if (await prisma.oAuthAccount.findFirst({ where: { userId: existing.id, provider: GOOGLE }, select: { id: true } })) {
        throw forbidden("GOOGLE_ACCOUNT_MISMATCH", "This email is already linked to a different Google account.");
      }
      const unverified = existing.emailVerified === null;
      await prisma.$transaction(async (tx) => {
        await tx.oAuthAccount.create({ data: { userId: existing.id, provider: GOOGLE, providerAccountId: id.sub } });
        await tx.user.update({
          where: { id: existing.id },
          data: {
            emailVerified: existing.emailVerified ?? now,
            name: existing.name ?? id.name,
            image: existing.image ?? id.picture,
            ...(unverified ? { passwordHash: null } : {}),
          },
        });
        if (unverified) await tx.authSession.deleteMany({ where: { userId: existing.id } });
      });
      return { userId: existing.id, created: false, linked: true, claimedLegacy: false };
    }

    const code = setupCode?.trim();
    if (code && !(await verifySetupCode(code, email))) throw invalidSetupCode();
    return prisma.$transaction(async (tx) => {
      if (code) {
        const claimed = await claimLegacyOwner(tx, { email, name: id.name, emailVerified: now, image: id.picture }, now);
        if (!claimed) throw invalidSetupCode();
        await tx.oAuthAccount.create({ data: { userId: LEGACY_OWNER_ID, provider: GOOGLE, providerAccountId: id.sub } });
        await ensureUserDefaults(LEGACY_OWNER_ID, tx);
        return { userId: LEGACY_OWNER_ID, created: false, linked: false, claimedLegacy: true };
      }
      const user = await tx.user.create({
        data: {
          email,
          emailVerified: now,
          name: id.name,
          image: id.picture,
          claimedAt: now,
          oauthAccounts: { create: { provider: GOOGLE, providerAccountId: id.sub } },
        },
      });
      await ensureUserDefaults(user.id, tx);
      return { userId: user.id, created: true, linked: false, claimedLegacy: false };
    });
  });
}

/**
 * Set a new password. `current` is required (and checked) when the user already has one; a
 * Google-only user sets a first password without it. Every other session is signed out.
 */
export async function changePassword(userId: string, current: string | null, next: string, keepSessionId: string): Promise<void> {
  const password = passwordInput.parse(next);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  if (!user) throw notFound("User");
  if (user.passwordHash !== null && !(current && (await verifyPassword(current, user.passwordHash)))) {
    throw new AppError("INVALID_PASSWORD", "Current password is incorrect.", 400);
  }
  const passwordHash = await hashPassword(password);
  await withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      await tx.authSession.deleteMany({ where: { userId, id: { not: keepSessionId } } });
    }),
  );
}

export async function renameUser(userId: string, name: string): Promise<void> {
  const value = nameInput.parse(name);
  await withWriteLock(() => prisma.user.update({ where: { id: userId }, data: { name: value } }));
}
