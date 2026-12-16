import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings/service";
import { createScheduler, isConfidentRecall, isRecalled, retrievability } from "@/server/srs/fsrs";
import { ACHIEVEMENTS, XP_RULES } from "@/lib/gamification";
import { addDaysToKey, dayKey, diffDayKeys } from "@/lib/time";
import { classifyLearningStatus, computeWeakness, median } from "./classification";

type Tx = Prisma.TransactionClient;
const DAY_MS = 86_400_000;

/**
 * Recompute the denormalised VocabularyProgress row for one entry from its
 * cards, review history and practice attempts. Called after every review,
 * attempt, undo and introduction.
 */
export async function recomputeVocabularyProgress(tx: Tx, userId: string, vocabularyId: string, now = new Date()) {
  const settings = await getSettings(userId);
  const rules = settings.classification;
  const tz = settings.timezone;
  const scheduler = createScheduler(settings);

  const [vocab, cards, logs, attempts, previous] = await Promise.all([
    tx.vocabulary.findUnique({ where: { id: vocabularyId }, select: { id: true } }),
    tx.flashcard.findMany({ where: { userId, vocabularyId } }),
    tx.reviewLog.findMany({ where: { userId, vocabularyId }, orderBy: { reviewedAt: "asc" } }),
    tx.exerciseAttempt.findMany({
      where: { userId, vocabularyId, isCorrect: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    tx.vocabularyProgress.findUnique({ where: { userId_vocabularyId: { userId, vocabularyId } } }),
  ]);
  if (!vocab) return null;

  const recLogs = logs.filter((l) => l.kind === "RECOGNITION");
  const prodLogs = logs.filter((l) => l.kind === "PRODUCTION");
  const accuracy = (items: { rating: number }[]) => (items.length ? items.filter((l) => isRecalled(l.rating)).length / items.length : null);
  const recent = logs.filter((l) => l.reviewedAt.getTime() >= now.getTime() - 60 * DAY_MS);

  const productionSuccessDays = [
    ...new Set(prodLogs.filter((l) => isConfidentRecall(l.rating)).map((l) => dayKey(l.reviewedAt, tz))),
  ].sort();
  const thirtyDaysAgo = addDaysToKey(dayKey(now, tz), -30);
  const lapsesLast30Days = logs.filter((l) => l.rating === 1 && l.state === 2 && dayKey(l.reviewedAt, tz) >= thirtyDaysAgo).length;

  const status = classifyLearningStatus(
    {
      introduced: !!previous?.introducedAt,
      cards: cards.map((c) => ({
        kind: c.kind,
        state: c.state,
        stability: c.stability,
        difficulty: c.difficulty,
        lapses: c.lapses,
        isLeech: c.isLeech,
      })),
      productionSuccessDays,
      lastProductionRating: prodLogs.at(-1)?.rating ?? null,
      lapsesLast30Days,
    },
    rules,
  );

  const reviewed = cards.filter((c) => c.state !== 0);
  const rValues = reviewed.map((c) => retrievability(scheduler, c, now)).filter((v): v is number => v !== null);
  const attemptCorrect = attempts.filter((a) => a.isCorrect).length;
  const responseTimes = [
    ...recent.map((l) => l.durationMs).filter((d): d is number => typeof d === "number" && d > 0),
    ...attempts.map((a) => a.responseMs).filter((d): d is number => typeof d === "number" && d > 0),
  ];

  const weak = computeWeakness(
    {
      lapses: cards.reduce((n, c) => n + c.lapses, 0),
      reviewCount: recent.length,
      reviewAccuracy: accuracy(recent),
      productionReviewCount: prodLogs.slice(-10).length,
      productionAccuracy: accuracy(prodLogs.slice(-10)),
      attemptCount: attempts.length,
      attemptAccuracy: attempts.length ? attemptCorrect / attempts.length : null,
      hintRate: attempts.length ? attempts.filter((a) => a.hintUsed).length / attempts.length : 0,
      typoRate: attempts.length ? attempts.filter((a) => a.typoDetected).length / attempts.length : 0,
      medianResponseMs: median(responseTimes),
      maxDifficulty: reviewed.length ? Math.max(...reviewed.map((c) => c.difficulty)) : null,
      minRetrievability: rValues.length ? Math.min(...rValues) : null,
      confusions: attempts.filter((a) => a.confusedWithId).length,
      isLeech: cards.some((c) => c.isLeech),
    },
    rules.weakScoreThreshold,
  );

  const wasWeak = previous?.isWeak ?? false;
  const recovered = wasWeak && !weak.isWeak;
  const data = {
    learningStatus: status,
    isWeak: weak.isWeak,
    weakScore: weak.score,
    weakReasons: weak.reasons,
    recognitionAccuracy: accuracy(recLogs.slice(-20)),
    productionAccuracy: accuracy(prodLogs.slice(-20)),
    recognitionReviews: recLogs.length,
    productionReviews: prodLogs.length,
    productionSuccessDays: productionSuccessDays.length,
    attempts: attempts.length,
    correctAttempts: attemptCorrect,
    lapses: cards.reduce((n, c) => n + c.lapses, 0),
    hintRate: attempts.length ? attempts.filter((a) => a.hintUsed).length / attempts.length : 0,
    medianResponseMs: median(responseTimes),
    retrievability: rValues.length ? Math.min(...rValues) : null,
    stability: reviewed.length ? Math.min(...reviewed.map((c) => c.stability)) : null,
    difficulty: reviewed.length ? Math.max(...reviewed.map((c) => c.difficulty)) : null,
    nextDueAt: cards.filter((c) => !c.suspended).sort((a, b) => a.due.getTime() - b.due.getTime())[0]?.due ?? null,
    lastReviewedAt: logs.at(-1)?.reviewedAt ?? null,
    weakSince: weak.isWeak ? (previous?.weakSince ?? now) : null,
    recoveredAt: recovered ? now : (previous?.recoveredAt ?? null),
  };
  await tx.vocabularyProgress.upsert({
    where: { userId_vocabularyId: { userId, vocabularyId } },
    create: { userId, vocabularyId, ...data },
    update: data,
  });

  if (recovered) {
    await awardXp(tx, userId, `weak-recovered:${vocabularyId}:${dayKey(now, tz)}`, XP_RULES.weakRecovered, "Recovered a weak word", now);
    await unlockAchievement(tx, userId, "weak-recovery", now);
  }
  return data;
}

/** Increment counters on the learning day of `at`. */
export async function bumpDailyProgress(
  tx: Tx,
  userId: string,
  key: string,
  delta: Partial<
    Record<
      | "newWords"
      | "reviews"
      | "correctReviews"
      | "attempts"
      | "correctAttempts"
      | "productionSuccesses"
      | "studyMs"
      | "xp"
      | "sessionsCompleted",
      number
    >
  >,
) {
  const increments = Object.fromEntries(Object.entries(delta).map(([k, v]) => [k, { increment: v ?? 0 }]));
  const createData = Object.fromEntries(Object.entries(delta).map(([k, v]) => [k, Math.max(0, v ?? 0)]));
  await tx.dailyProgress.upsert({
    where: { userId_dayKey: { userId, dayKey: key } },
    create: { userId, dayKey: key, ...createData },
    update: increments,
  });
}

/** Award XP once per unique key. Returns the amount awarded (0 for duplicates or when disabled). */
export async function awardXp(tx: Tx, userId: string, key: string, amount: number, reason: string, now = new Date()): Promise<number> {
  const settings = await getSettings(userId);
  if (!settings.gamification || amount <= 0) return 0;
  const existing = await tx.xpEvent.findUnique({ where: { userId_key: { userId, key } } });
  if (existing) return 0;
  const k = dayKey(now, settings.timezone);
  await tx.xpEvent.create({ data: { userId, key, amount, reason, dayKey: k } });
  await bumpDailyProgress(tx, userId, k, { xp: amount });
  return amount;
}

/** Remove an XP award (used by undo). */
export async function revokeXp(tx: Tx, userId: string, key: string) {
  const event = await tx.xpEvent.findUnique({ where: { userId_key: { userId, key } } });
  if (!event) return 0;
  await tx.xpEvent.delete({ where: { userId_key: { userId, key } } });
  await tx.dailyProgress.updateMany({ where: { userId, dayKey: event.dayKey }, data: { xp: { decrement: event.amount } } });
  return event.amount;
}

export async function unlockAchievement(tx: Tx, userId: string, key: string, now = new Date()): Promise<boolean> {
  if (!ACHIEVEMENTS.some((a) => a.key === key)) return false;
  // Gamification off: no XP and no achievements. Count-based achievements unlock once it is back on.
  if (!(await getSettings(userId)).gamification) return false;
  const existing = await tx.userAchievement.findUnique({ where: { userId_achievementKey: { userId, achievementKey: key } } });
  if (existing) return false;
  await tx.achievement.upsert({
    where: { key },
    create: ACHIEVEMENTS.find((a) => a.key === key)!,
    update: {},
  });
  await tx.userAchievement.create({ data: { userId, achievementKey: key, unlockedAt: now } });
  return true;
}

/** Day keys with meaningful learning activity, ascending. */
export async function activeDayKeys(userId: string, db: Tx | typeof prisma = prisma): Promise<string[]> {
  const rows = await db.dailyProgress.findMany({
    where: { userId, OR: [{ reviews: { gte: 1 } }, { newWords: { gte: 1 } }, { attempts: { gte: 3 } }, { sessionsCompleted: { gte: 1 } }] },
    select: { dayKey: true },
    orderBy: { dayKey: "asc" },
  });
  return rows.map((r) => r.dayKey);
}

/**
 * Streaks over learning days. Today counts if active; if today has no activity yet
 * the current streak still includes the run ending yesterday (no punishment mid-day).
 */
export function computeStreaks(days: string[], today: string): { current: number; longest: number } {
  const set = new Set(days);
  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of [...set].sort()) {
    run = prev && diffDayKeys(d, prev) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  let current = 0;
  let cursor = set.has(today) ? today : addDaysToKey(today, -1);
  while (set.has(cursor)) {
    current++;
    cursor = addDaysToKey(cursor, -1);
  }
  return { current, longest };
}

/** Evaluate milestone achievements after learning activity. Returns newly unlocked keys. */
export async function checkAchievements(tx: Tx, userId: string, now = new Date()): Promise<string[]> {
  const settings = await getSettings(userId);
  const today = dayKey(now, settings.timezone);
  const [learned, reviews, production, active, days] = await Promise.all([
    tx.vocabularyProgress.count({ where: { userId, introducedAt: { not: null } } }),
    tx.reviewLog.count({ where: { userId } }),
    tx.reviewLog.count({ where: { userId, kind: "PRODUCTION", rating: { gte: 3 } } }),
    tx.vocabularyProgress.count({ where: { userId, learningStatus: { in: ["ACTIVE", "MASTERED"] } } }),
    activeDayKeys(userId, tx),
  ]);
  const streak = computeStreaks(days, today);
  const checks: [string, boolean][] = [
    ["words-10", learned >= 10],
    ["words-100", learned >= 100],
    ["reviews-500", reviews >= 500],
    ["production-100", production >= 100],
    ["active-25", active >= 25],
    ["streak-7", streak.longest >= 7],
    ["streak-30", streak.longest >= 30],
  ];
  const unlocked: string[] = [];
  for (const [key, ok] of checks) if (ok && (await unlockAchievement(tx, userId, key, now))) unlocked.push(key);
  return unlocked;
}
