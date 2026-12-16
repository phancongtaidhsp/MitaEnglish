import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { DEFAULT_PROFILE, userSettingsSchema } from "@/lib/settings-schema";

const APP_SETTINGS_KEY = "app";

/**
 * Give a user the rows every learner needs: a `UserProfile` and the `Setting(userId, "app")` row.
 * Idempotent and fill-only: existing rows (e.g. the migrated legacy owner's) are never changed.
 * Pass `tx` to run inside the caller's transaction (the caller then holds the write lock).
 */
export async function ensureUserDefaults(userId: string, tx?: Prisma.TransactionClient): Promise<void> {
  const write = async (db: Prisma.TransactionClient) => {
    await db.userProfile.upsert({ where: { userId }, create: { userId, ...DEFAULT_PROFILE }, update: {} });
    await db.setting.upsert({
      where: { userId_key: { userId, key: APP_SETTINGS_KEY } },
      create: { userId, key: APP_SETTINGS_KEY, value: userSettingsSchema.parse({}) },
      update: {},
    });
  };
  if (tx) return write(tx);
  await withWriteLock(() => prisma.$transaction((t) => write(t)));
}
