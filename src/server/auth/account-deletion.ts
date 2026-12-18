import "server-only";
import { prisma, withWriteLock } from "@/server/db";
import { AppError, notFound } from "@/server/errors";
import { logger } from "@/server/logger";
import { removeLegacySafetyBackupFiles } from "@/server/backup/service";
import { normalizeEmail } from "./email";
import { verifyPassword } from "./password";
import type { AuthUser } from "./types";

/**
 * Immediate, permanent account deletion (phase 2a). Deleting the `User` row cascades to every
 * per-user table and to the user's private vocabulary; `AIUsageLog` rows are kept with
 * `userId = null` so system-wide AI budgets still count their cost. Private tags (scoped by id,
 * without a foreign key) and the user's safety-backup folder are removed explicitly. The shared
 * library is not touched (shared entries have no owner).
 */

/** How the user confirms: their password, or (Google-only accounts) their email typed again. */
export interface DeletionConfirmation {
  password?: string;
  email?: string;
}

/**
 * Check the confirmation for `user`'s own deletion. Throws 400 `INVALID_PASSWORD` for a wrong or
 * missing password, 400 `CONFIRMATION_MISMATCH` when a Google-only user types another email.
 */
export async function assertDeletionConfirmed(user: AuthUser, confirm: DeletionConfirmation): Promise<void> {
  if (user.hasPassword) {
    const row = await prisma.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
    const ok = await verifyPassword(confirm.password ?? "", row?.passwordHash ?? null);
    if (!ok) throw new AppError("INVALID_PASSWORD", "The password is incorrect.", 400);
    return;
  }
  if (!confirm.email || normalizeEmail(confirm.email) !== user.email) {
    throw new AppError("CONFIRMATION_MISMATCH", "Type the email address of this account to confirm.", 400);
  }
}

/**
 * Delete a claimed user and everything they own. Throws 404 for an unknown or unclaimed user and
 * 409 `LAST_ADMIN` when the user is the last enabled, claimed administrator.
 */
export async function deleteUserAccount(userId: string, opts: { actorId: string }): Promise<void> {
  await withWriteLock(async () => {
    const user = await prisma.user.findFirst({
      where: { id: userId, claimedAt: { not: null } },
      select: { id: true, role: true, disabledAt: true },
    });
    if (!user) throw notFound("User");
    if (user.role === "ADMIN" && user.disabledAt === null) {
      const others = await prisma.user.count({
        where: { id: { not: userId }, role: "ADMIN", disabledAt: null, claimedAt: { not: null } },
      });
      if (others === 0) {
        throw new AppError(
          "LAST_ADMIN",
          "You are the last administrator. Make someone else an administrator before deleting this account.",
          409,
        );
      }
    }
    await prisma.$transaction(async (tx) => {
      await tx.tag.deleteMany({ where: { ownerScope: userId } });
      await tx.user.delete({ where: { id: userId } });
    });
  });
  // Ids only (never emails): who deleted which account, for the operator's audit trail.
  logger.info("account.deleted", { userId, actorId: opts.actorId, self: opts.actorId === userId });
  // Files last: the database deletion is what matters; a leftover folder is only logged.
  try {
    removeLegacySafetyBackupFiles(userId);
  } catch (error) {
    logger.warn("account.delete.backups", { errorName: error instanceof Error ? error.name : typeof error });
  }
}

/** An administrator deleting someone else's account. Deleting yourself goes through the account page. */
export async function adminDeleteUser(adminId: string, userId: string): Promise<void> {
  if (adminId === userId) {
    throw new AppError("DELETE_SELF", "Use Account → Delete account to delete your own account.", 409);
  }
  await deleteUserAccount(userId, { actorId: adminId });
}
