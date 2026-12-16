import type { PrismaClient } from "@/generated/prisma/client";
import { LEGACY_OWNER_ID } from "./constants";
import { isReservedEmail, normalizeEmail } from "./email";

type PromoteDb = Pick<PrismaClient, "user">;

export type PromoteResult =
  | { status: "promoted"; user: { id: string; email: string; role: string; claimedAt: Date | null; disabledAt: Date | null } }
  | { status: "not_found" }
  /** The legacy owner is still unclaimed: it must be claimed with the setup code, not promoted. */
  | { status: "legacy_unclaimed" };

/**
 * Make an existing account an admin (`pnpm admin:promote <email>`): role ADMIN, re-enabled, and
 * marked claimed if it was not. Refuses the unclaimed legacy owner (changing nothing): promoting it
 * would leave an account nobody can sign in to and stop the setup code from being issued.
 * Takes the client as a parameter because the script runs outside Next.js (no `server-only`).
 */
export async function promoteAdmin(db: PromoteDb, rawEmail: string, now: Date = new Date()): Promise<PromoteResult> {
  const email = normalizeEmail(rawEmail);
  const user = await db.user.findUnique({ where: { email }, select: { id: true, email: true, claimedAt: true } });
  if (!user) return { status: "not_found" };
  if (user.claimedAt === null && (user.id === LEGACY_OWNER_ID || isReservedEmail(user.email))) return { status: "legacy_unclaimed" };
  const updated = await db.user.update({
    where: { id: user.id },
    data: { role: "ADMIN", disabledAt: null, ...(user.claimedAt ? {} : { claimedAt: now }) },
    select: { id: true, email: true, role: true, claimedAt: true, disabledAt: true },
  });
  return { status: "promoted", user: updated };
}
