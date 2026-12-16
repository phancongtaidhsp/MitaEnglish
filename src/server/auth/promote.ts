import type { PrismaClient } from "@/generated/prisma/client";
import { normalizeEmail } from "./email";

/**
 * Make an existing account an admin (`pnpm admin:promote <email>`): role ADMIN, re-enabled, and
 * marked claimed if it was not. Takes the client as a parameter because the script runs outside
 * Next.js (no `server-only`, no shared client). Returns null when the email is unknown.
 */
export async function promoteAdmin(db: PrismaClient, rawEmail: string, now: Date = new Date()) {
  const email = normalizeEmail(rawEmail);
  const user = await db.user.findUnique({ where: { email }, select: { id: true, claimedAt: true } });
  if (!user) return null;
  return db.user.update({
    where: { id: user.id },
    data: { role: "ADMIN", disabledAt: null, ...(user.claimedAt ? {} : { claimedAt: now }) },
    select: { id: true, email: true, role: true, claimedAt: true, disabledAt: true },
  });
}
