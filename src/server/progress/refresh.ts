import { prisma, withWriteLock } from "@/server/db";
import { getSettings } from "@/server/settings/service";
import { dayKey } from "@/lib/time";
import { recomputeVocabularyProgress } from "./service";

/**
 * Progress rows are recomputed after every review and attempt, but two inputs change without one:
 * estimated retrievability decays with time, and the learner can change the classification rules.
 * These helpers refresh every introduced entry (in small transactions, under the write lock).
 */

const MARKER_KEY = "progress.refreshedDay";
const BATCH = 50;

export async function refreshAllProgress(now = new Date()): Promise<number> {
  const ids = (await prisma.vocabulary.findMany({ where: { introducedAt: { not: null } }, select: { id: true } })).map((v) => v.id);
  for (let i = 0; i < ids.length; i += BATCH) {
    const batch = ids.slice(i, i + BATCH);
    await withWriteLock(() =>
      prisma.$transaction(async (tx) => {
        for (const id of batch) await recomputeVocabularyProgress(tx, id, now);
      }),
    );
  }
  const settings = await getSettings();
  await withWriteLock(() =>
    prisma.setting.upsert({
      where: { key: MARKER_KEY },
      create: { key: MARKER_KEY, value: dayKey(now, settings.timezone) },
      update: { value: dayKey(now, settings.timezone) },
    }),
  );
  return ids.length;
}

/** Refresh at most once per learning day (cheap check otherwise). Returns true when a refresh ran. */
export async function refreshProgressIfStale(now = new Date()): Promise<boolean> {
  const settings = await getSettings();
  const today = dayKey(now, settings.timezone);
  const marker = await prisma.setting.findUnique({ where: { key: MARKER_KEY } });
  if (marker?.value === today) return false;
  await refreshAllProgress(now);
  return true;
}
