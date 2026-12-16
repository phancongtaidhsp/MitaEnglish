import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { normalizeEmail } from "./email";

/** Pre-created by the multi-user migration; owns all pre-existing learner data until claimed. */
export const LEGACY_OWNER_ID = "legacy-owner";
export const LEGACY_OWNER_EMAIL = "owner@vocabflow.invalid";
/** `SystemSetting` key holding the SHA-256 (hex) of the current setup code; never the code itself. */
export const SETUP_CODE_KEY = "auth.setupCodeHash";

// RFC 4648 base32 alphabet: 32 symbols, so `byte & 31` picks one without bias.
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Uppercase, without the dash or whitespace: "abcd-efgh" and "ABCDEFGH" are the same code. */
function normalizeSetupCode(code: string): string {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

const hashSetupCode = (normalized: string) => createHash("sha256").update(normalized).digest("hex");

export async function isLegacyOwnerUnclaimed(): Promise<boolean> {
  const owner = await prisma.user.findUnique({ where: { id: LEGACY_OWNER_ID }, select: { claimedAt: true } });
  return owner !== null && owner.claimedAt === null;
}

/**
 * Called once per server start (`src/instrumentation.ts`). While the legacy owner is unclaimed,
 * generates a fresh single-use code `XXXX-XXXX` (replacing any previous one), stores only its
 * hash and returns the plaintext to the caller, which prints it to the server console.
 * Returns null (and drops any stale hash) once the owner is claimed.
 */
export async function ensureSetupCode(): Promise<string | null> {
  return withWriteLock(async () => {
    if (!(await isLegacyOwnerUnclaimed())) {
      await prisma.systemSetting.deleteMany({ where: { key: SETUP_CODE_KEY } });
      return null;
    }
    const chars = Array.from(randomBytes(8), (b) => ALPHABET[b & 31]).join("");
    const value = hashSetupCode(chars);
    await prisma.systemSetting.upsert({ where: { key: SETUP_CODE_KEY }, create: { key: SETUP_CODE_KEY, value }, update: { value } });
    return `${chars.slice(0, 4)}-${chars.slice(4)}`;
  });
}

/**
 * True when `code` is the current setup code, the legacy owner is still unclaimed and, when
 * `ADMIN_EMAIL` is set, `email` is that address. Constant-time comparison of the hashes.
 */
export async function verifySetupCode(code: string, email: string): Promise<boolean> {
  const adminEmail = process.env.ADMIN_EMAIL?.trim();
  if (adminEmail && normalizeEmail(adminEmail) !== normalizeEmail(email)) return false;
  const normalized = normalizeSetupCode(code);
  if (normalized.length === 0) return false;
  if (!(await isLegacyOwnerUnclaimed())) return false;
  const row = await prisma.systemSetting.findUnique({ where: { key: SETUP_CODE_KEY } });
  if (typeof row?.value !== "string") return false;
  const expected = Buffer.from(row.value, "hex");
  const actual = Buffer.from(hashSetupCode(normalized), "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * Claim the legacy owner inside the caller's transaction. Re-checks `claimedAt IS NULL` in the
 * update itself, so of two racing claims only one succeeds; returns false for the loser, which
 * then signs up as a normal user. Deletes the setup code on success.
 */
export async function claimLegacyOwner(
  tx: Prisma.TransactionClient,
  data: { email: string; name: string | null; passwordHash?: string; emailVerified: Date | null; image?: string | null },
  now: Date,
): Promise<boolean> {
  const { count } = await tx.user.updateMany({
    where: { id: LEGACY_OWNER_ID, claimedAt: null },
    data: { ...data, claimedAt: now },
  });
  if (count !== 1) return false;
  await tx.systemSetting.deleteMany({ where: { key: SETUP_CODE_KEY } });
  return true;
}
