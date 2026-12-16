import { prisma, withWriteLock } from "@/server/db";
import { getSettings } from "@/server/settings/service";
import { dayKey } from "@/lib/time";
import { recomputeVocabularyProgress } from "./service";

/**
 * Progress rows are recomputed after every review and attempt, but two inputs change without one:
 * estimated retrievability decays with time, and the learner can change the classification rules.
 * These helpers refresh every introduced entry of ONE user (in small transactions, under the write
 * lock). The "refreshed today" marker is per user and uses that user's timezone.
 */

const MARKER_KEY = "progress.refreshedDay";
const BATCH = 50;

export async function refreshAllProgress(userId: string, now = new Date()): Promise<number> {
  const ids = (
    await prisma.vocabularyProgress.findMany({ where: { userId, introducedAt: { not: null } }, select: { vocabularyId: true } })
  ).map((v) => v.vocabularyId);
  for (let i = 0; i < ids.length; i += BATCH) {
    const batch = ids.slice(i, i + BATCH);
    await withWriteLock(() =>
      prisma.$transaction(async (tx) => {
        for (const id of batch) await recomputeVocabularyProgress(tx, userId, id, now);
      }),
    );
  }
  const settings = await getSettings(userId);
  const value = dayKey(now, settings.timezone);
  await withWriteLock(() =>
    prisma.setting.upsert({
      where: { userId_key: { userId, key: MARKER_KEY } },
      create: { userId, key: MARKER_KEY, value },
      update: { value },
    }),
  );
  return ids.length;
}

/** Refresh at most once per learning day of this user (cheap check otherwise). Returns true when a refresh ran. */
export async function refreshProgressIfStale(userId: string, now = new Date()): Promise<boolean> {
  const settings = await getSettings(userId);
  const today = dayKey(now, settings.timezone);
  const marker = await prisma.setting.findUnique({ where: { userId_key: { userId, key: MARKER_KEY } } });
  if (marker?.value === today) return false;
  await refreshAllProgress(userId, now);
  return true;
}
