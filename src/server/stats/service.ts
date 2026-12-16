import { prisma } from "@/server/db";
import { actorById, readableVocabularyWhere, visibleVocabularyWhere } from "@/server/vocabulary/access";
import type { Prisma } from "@/generated/prisma/client";
import { getProfile, getSettings } from "@/server/settings/service";
import { activeDayKeys, computeStreaks } from "@/server/progress/service";
import { createScheduler, retrievability, State } from "@/server/srs/fsrs";
import { getReviewForecast, getReviewQueue } from "@/server/srs/review-service";
import { getResumableSession, planDailySession } from "@/server/session/service";
import { levelFromXp, weeklyGoalProgress } from "@/lib/gamification";
import { addDaysToKey, dayKey, dayKeyRange, hourInTimezone, startOfDayKey } from "@/lib/time";
import {
  allDayKeys,
  bucketCumulative,
  bucketDailySeries,
  buildMonthCalendar,
  chooseGranularity,
  computePersonalRecords,
  isMonthKey,
  type MonthCalendar,
} from "./aggregate";

const MIN_SAMPLE = 10;

export interface RecommendationHint {
  title: string;
  description: string;
  href: string;
  cta: string;
}

export interface Recommendation {
  title: string;
  description: string;
  href: string;
  cta: string;
  kind: "resume" | "overdue" | "daily" | "weak" | "add" | "done" | "practice";
  /** Optional second suggestion, e.g. weak-word remediation while reviews are still pending. */
  secondary: RecommendationHint | null;
}

/** Weak words become a secondary suggestion from this count, even when reviews or new words are pending. */
export const WEAK_SUGGESTION_MIN = 5;
/** Planner estimates (kept in line with the daily session planner). */
const SECONDS_PER_REVIEW = 12;
const WEAK_ROUND_WORDS = 6;
const MINUTES_PER_WEAK_WORD = 2.5;

const minutesLabel = (m: number) => `${Math.max(1, Math.round(m))} min`;

/** Time-budget phrase relative to the learner's daily goal. */
function budgetPhrase(estimated: number, dailyMinutes: number): string {
  return estimated <= dailyMinutes
    ? `about ${minutesLabel(estimated)} of your ${dailyMinutes}-min daily goal`
    : `about ${minutesLabel(estimated)}, more than your ${dailyMinutes}-min daily goal`;
}

/** Entries that count in a learner's numbers: not archived, and readable by them. */
const learnerVocabulary = (actor: Awaited<ReturnType<typeof actorById>>): Prisma.VocabularyWhereInput => ({
  AND: [{ contentStatus: { not: "ARCHIVED" } }, readableVocabularyWhere(actor)],
});

/** Deterministic "what should I do next" (no AI). */
export async function recommendNextAction(userId: string, now = new Date()): Promise<Recommendation> {
  const actor = await actorById(userId);
  const [settings, resumable, queue, plan, weak, readyLeft] = await Promise.all([
    getSettings(userId),
    getResumableSession(userId),
    getReviewQueue(userId, { now }),
    planDailySession(userId, { now }),
    prisma.vocabularyProgress.count({ where: { userId, isWeak: true, vocabulary: learnerVocabulary(actor) } }),
    prisma.vocabulary.count({
      where: {
        AND: [
          visibleVocabularyWhere(actor),
          { contentStatus: "READY" },
          { progress: { none: { userId, OR: [{ introducedAt: { not: null } }, { knownAt: { not: null } }] } } },
        ],
      },
    }),
  ]);
  const dailyMinutes = settings.dailyMinutes;
  const weakMinutes = Math.min(weak, WEAK_ROUND_WORDS) * MINUTES_PER_WEAK_WORD;
  const weakTitle = `Strengthen ${weak} weak word${weak > 1 ? "s" : ""}`;
  const weakHint = (afterMinutes: number): RecommendationHint | null =>
    weak >= WEAK_SUGGESTION_MIN
      ? {
          title: weakTitle,
          description:
            afterMinutes + weakMinutes <= dailyMinutes
              ? `A ${minutesLabel(weakMinutes)} remedial round still fits in your ${dailyMinutes}-min daily goal afterwards.`
              : `A ${minutesLabel(weakMinutes)} remedial round — worth doing once today's reviews are done, or tomorrow.`,
          href: "/practice?mode=weak",
          cta: "Practise weak words",
        }
      : null;

  if (resumable) {
    return {
      kind: "resume",
      title: "Continue where you left off",
      description: `${resumable.title} is waiting for you.`,
      href: `/session/${resumable.id}`,
      cta: "Resume session",
      secondary: null,
    };
  }
  if (queue.summary.overdue > 20) {
    const overdueMinutes = (queue.summary.overdue * SECONDS_PER_REVIEW) / 60;
    return {
      kind: "overdue",
      title: `Clear ${queue.summary.overdue} overdue reviews`,
      description: `Overdue cards are the fastest way to protect long-term memory — ${budgetPhrase(overdueMinutes, dailyMinutes)}. New words are reduced today.`,
      href: "/review",
      cta: "Review now",
      secondary: weakHint(overdueMinutes),
    };
  }
  if (queue.summary.total > 0 || plan.newCount > 0) {
    const parts = [
      queue.summary.total ? `${queue.summary.total} reviews` : null,
      plan.newCount ? `${plan.newCount} new words` : null,
    ].filter(Boolean);
    return {
      kind: "daily",
      title: "Start today's learning",
      description: `${parts.join(" and ")} · ${budgetPhrase(plan.estimatedMinutes, dailyMinutes)}.`,
      href: "/learn",
      cta: "Continue learning",
      secondary: weakHint(plan.estimatedMinutes),
    };
  }
  if (weak > 0) {
    return {
      kind: "weak",
      title: weakTitle,
      description: `Short remedial practice with new examples and different question types · ${budgetPhrase(weakMinutes, dailyMinutes)}.`,
      href: "/practice?mode=weak",
      cta: "Practise weak words",
      secondary: null,
    };
  }
  if (readyLeft === 0) {
    return {
      kind: "add",
      title: "Add more vocabulary",
      description: "All complete entries have been introduced. Import or create new words.",
      href: "/import",
      cta: "Import vocabulary",
      secondary: null,
    };
  }
  return {
    kind: "done",
    title: "Daily goal complete",
    description: "Nice work. Optional: practise production or learn a few extra words.",
    href: "/practice",
    cta: "Extra practice",
    secondary: null,
  };
}

export async function getDashboard(userId: string, now = new Date()) {
  const [settings, profile, actor] = await Promise.all([getSettings(userId), getProfile(userId), actorById(userId)]);
  const tz = settings.timezone;
  const today = dayKey(now, tz);
  const scheduler = createScheduler(settings);
  const from90 = addDaysToKey(today, -181);

  const [
    queue,
    plan,
    progressToday,
    days,
    totals,
    statusCounts,
    weakCount,
    reviewCards,
    recent,
    cefr,
    daily,
    xpAgg,
    recommendation,
    forecast,
    introducedRows,
    achievements,
  ] = await Promise.all([
    getReviewQueue(userId, { now }),
    planDailySession(userId, { now }),
    prisma.dailyProgress.findUnique({ where: { userId_dayKey: { userId, dayKey: today } } }),
    activeDayKeys(userId),
    prisma.vocabulary.count({ where: { AND: [{ contentStatus: { not: "ARCHIVED" } }, visibleVocabularyWhere(actor)] } }),
    prisma.vocabularyProgress.groupBy({
      by: ["learningStatus"],
      _count: true,
      where: { userId, vocabulary: learnerVocabulary(actor) },
    }),
    prisma.vocabularyProgress.count({ where: { userId, isWeak: true, vocabulary: learnerVocabulary(actor) } }),
    prisma.flashcard.findMany({
      where: { userId, state: State.Review, suspended: false },
      select: {
        due: true,
        stability: true,
        difficulty: true,
        elapsedDays: true,
        scheduledDays: true,
        learningSteps: true,
        reps: true,
        lapses: true,
        state: true,
        lastReview: true,
      },
    }),
    prisma.vocabularyProgress.findMany({
      where: { userId, introducedAt: { not: null }, vocabulary: readableVocabularyWhere(actor) },
      orderBy: { introducedAt: "desc" },
      take: 8,
      select: {
        introducedAt: true,
        vocabulary: {
          select: { id: true, headword: true, cefr: true, senses: { take: 1, orderBy: { order: "asc" }, select: { meaningVi: true } } },
        },
      },
    }),
    prisma.vocabulary.groupBy({
      by: ["cefr"],
      _count: true,
      where: { AND: [learnerVocabulary(actor), { progress: { some: { userId, introducedAt: { not: null } } } }] },
    }),
    prisma.dailyProgress.findMany({ where: { userId, dayKey: { gte: from90 } }, orderBy: { dayKey: "asc" } }),
    prisma.xpEvent.aggregate({ where: { userId }, _sum: { amount: true } }),
    recommendNextAction(userId, now),
    getReviewForecast(userId, 14, now),
    prisma.vocabularyProgress.findMany({ where: { userId, introducedAt: { not: null } }, select: { introducedAt: true } }),
    prisma.userAchievement.findMany({ where: { userId }, include: { achievement: true }, orderBy: { unlockedAt: "desc" }, take: 4 }),
  ]);

  const status = Object.fromEntries(statusCounts.map((s) => [s.learningStatus, s._count])) as Record<string, number>;
  const rValues = reviewCards.map((c) => retrievability(scheduler, c, now)).filter((v): v is number => v !== null);
  const streak = computeStreaks(days, today);
  const dailyMap = new Map(daily.map((d) => [d.dayKey, d]));
  const weekKeys = dayKeyRange(addDaysToKey(today, -6), today);
  const heatKeys = dayKeyRange(addDaysToKey(today, -181), today);

  const introducedByDay = new Map<string, number>();
  for (const r of introducedRows) {
    const k = dayKey(r.introducedAt!, tz);
    introducedByDay.set(k, (introducedByDay.get(k) ?? 0) + 1);
  }
  const growthKeys = dayKeyRange(addDaysToKey(today, -59), today);
  let cumulative = introducedRows.filter((r) => dayKey(r.introducedAt!, tz) < growthKeys[0]!).length;
  const growth = growthKeys.map((k) => {
    cumulative += introducedByDay.get(k) ?? 0;
    return { day: k, total: cumulative };
  });

  const hour = hourInTimezone(now, tz);
  const greeting = hour < 5 ? "Good night" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const xpTotal = xpAgg._sum.amount ?? 0;
  const newToday = progressToday?.newWords ?? 0;
  const reviewsToday = progressToday?.reviews ?? 0;
  // Only goals that apply today count toward the progress ring.
  const goalParts: number[] = [];
  if (plan.newTarget > 0) goalParts.push(Math.min(1, newToday / plan.newTarget));
  if (queue.summary.total + reviewsToday > 0) goalParts.push(reviewsToday / (queue.summary.total + reviewsToday));

  return {
    greeting: `${greeting}, ${profile.displayName}`,
    today,
    streak,
    gamification: settings.gamification ? { xp: xpTotal, ...levelFromXp(xpTotal), xpToday: progressToday?.xp ?? 0 } : null,
    /** Weekly study-day goal for the current learning week; hidden with the rest of gamification. */
    weeklyGoal: settings.gamification ? weeklyGoalProgress(days, today, settings.weeklyGoalDays) : null,
    todayProgress: {
      percent: goalParts.length ? Math.round((goalParts.reduce((a, b) => a + b, 0) / goalParts.length) * 100) : 100,
      newWords: newToday,
      newTarget: plan.newTarget,
      newRemaining: plan.newCount,
      dueReviews: queue.summary.total,
      overdue: queue.summary.overdue,
      learning: queue.summary.learning,
      completedReviews: reviewsToday,
      studyMs: progressToday?.studyMs ?? 0,
      dailyMinutes: settings.dailyMinutes,
      estimatedMinutes: plan.estimatedMinutes,
      planNotes: plan.notes,
    },
    totals: {
      vocabulary: totals,
      learned: introducedRows.length,
      active: (status.ACTIVE ?? 0) + (status.MASTERED ?? 0),
      mastered: status.MASTERED ?? 0,
      weak: weakCount,
      byStatus: status,
    },
    retention:
      rValues.length >= MIN_SAMPLE
        ? { estimated: rValues.reduce((a, b) => a + b, 0) / rValues.length, sample: rValues.length }
        : { estimated: null, sample: rValues.length },
    weekly: weekKeys.map((k) => ({
      day: k,
      reviews: dailyMap.get(k)?.reviews ?? 0,
      newWords: dailyMap.get(k)?.newWords ?? 0,
      minutes: Math.round((dailyMap.get(k)?.studyMs ?? 0) / 60000),
    })),
    heatmap: heatKeys.map((k) => {
      const d = dailyMap.get(k);
      return { day: k, value: d ? d.reviews + d.attempts + d.newWords : 0 };
    }),
    growth,
    cefr: cefr.map((c) => ({ level: c.cefr ?? "?", count: c._count })).sort((a, b) => a.level.localeCompare(b.level)),
    forecast,
    recent: recent.map((r) => ({
      id: r.vocabulary.id,
      headword: r.vocabulary.headword,
      cefr: r.vocabulary.cefr,
      meaningVi: r.vocabulary.senses[0]?.meaningVi ?? "",
      introducedAt: r.introducedAt!.toISOString(),
    })),
    recommendation,
    achievements: achievements.map((a) => ({
      key: a.achievementKey,
      name: a.achievement.name,
      icon: a.achievement.icon,
      unlockedAt: a.unlockedAt.toISOString(),
    })),
  };
}

export type DashboardData = Awaited<ReturnType<typeof getDashboard>>;

// ───────────────────────── Statistics ─────────────────────────

export interface StatsRange {
  from: string;
  to: string;
  preset?: string;
}

/** Sentinel start of the "All time" preset; replaced by the first day with recorded activity. */
export const ALL_TIME_FROM = "2000-01-01";

/** Earliest learning day with any persisted activity (daily progress, reviews or exercise attempts). */
export async function firstActivityDay(userId: string): Promise<string | null> {
  const [daily, log, attempt] = await Promise.all([
    prisma.dailyProgress.findFirst({ where: { userId }, orderBy: { dayKey: "asc" }, select: { dayKey: true } }),
    prisma.reviewLog.findFirst({ where: { userId }, orderBy: { dayKey: "asc" }, select: { dayKey: true } }),
    prisma.exerciseAttempt.findFirst({ where: { userId }, orderBy: { dayKey: "asc" }, select: { dayKey: true } }),
  ]);
  const keys = [daily?.dayKey, log?.dayKey, attempt?.dayKey].filter((k): k is string => !!k).sort();
  return keys[0] ?? null;
}

export function resolveRange(
  preset: string | undefined,
  from: string | undefined,
  to: string | undefined,
  today: string,
): StatsRange & { preset: string } {
  switch (preset) {
    case "today":
      return { from: today, to: today, preset };
    case "7d":
      return { from: addDaysToKey(today, -6), to: today, preset };
    case "90d":
      return { from: addDaysToKey(today, -89), to: today, preset };
    case "all":
      return { from: ALL_TIME_FROM, to: today, preset };
    case "custom":
      if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to) return { from, to, preset };
      return { from: addDaysToKey(today, -29), to: today, preset: "30d" };
    default:
      return { from: addDaysToKey(today, -29), to: today, preset: "30d" };
  }
}

const bucket = (value: number, edges: number[], labels: string[]) => {
  const i = edges.findIndex((e) => value < e);
  return labels[i === -1 ? labels.length - 1 : i]!;
};

export async function getStatistics(userId: string, requested: StatsRange, now = new Date()) {
  const [settings, actor] = await Promise.all([getSettings(userId), actorById(userId)]);
  const tz = settings.timezone;
  // "All time" covers the true range from the first recorded activity (no silent cap).
  let range: StatsRange = requested;
  if (requested.preset === "all" || requested.from === ALL_TIME_FROM) {
    const first = await firstActivityDay(userId);
    const from = first && first < requested.to ? first : requested.to;
    range = { ...requested, from };
  }
  const scheduler = createScheduler(settings);
  const start = startOfDayKey(range.from, tz);
  const end = startOfDayKey(addDaysToKey(range.to, 1), tz);
  const [daily, logs, attempts, cards, progress, introduced, usage, forecast, statusCounts, days] = await Promise.all([
    prisma.dailyProgress.findMany({ where: { userId, dayKey: { gte: range.from, lte: range.to } }, orderBy: { dayKey: "asc" } }),
    prisma.reviewLog.findMany({
      where: { userId, reviewedAt: { gte: start, lt: end } },
      select: { kind: true, rating: true, dayKey: true, vocabularyId: true, durationMs: true },
    }),
    prisma.exerciseAttempt.findMany({
      where: { userId, createdAt: { gte: start, lt: end }, isCorrect: { not: null } },
      select: {
        exerciseType: true,
        isCorrect: true,
        vocabularyId: true,
        confusedWithId: true,
        feedback: true,
        gradingMethod: true,
        userAnswer: true,
        expectedAnswer: true,
      },
    }),
    prisma.flashcard.findMany({ where: { userId, suspended: false, state: { not: State.New } } }),
    prisma.vocabularyProgress.findMany({
      where: { userId, vocabulary: learnerVocabulary(actor), OR: [{ lapses: { gt: 0 } }, { isWeak: true }] },
      orderBy: [{ weakScore: "desc" }, { lapses: "desc" }],
      take: 10,
      include: { vocabulary: { select: { id: true, headword: true } } },
    }),
    prisma.vocabularyProgress.findMany({ where: { userId, introducedAt: { not: null } }, select: { introducedAt: true } }),
    prisma.aIUsageLog.findMany({ where: { userId, createdAt: { gte: start, lt: end } } }),
    getReviewForecast(userId, 30, now),
    prisma.vocabularyProgress.groupBy({
      by: ["learningStatus"],
      _count: true,
      where: { userId, vocabulary: learnerVocabulary(actor) },
    }),
    activeDayKeys(userId),
  ]);

  const vocabIds = [
    ...new Set([...logs.map((l) => l.vocabularyId), ...attempts.map((a) => a.vocabularyId).filter((x): x is string => !!x)]),
  ];
  const vocabMeta = vocabIds.length
    ? await prisma.vocabulary.findMany({
        where: { AND: [{ id: { in: vocabIds } }, readableVocabularyWhere(actor)] },
        select: { id: true, headword: true, categoryKey: true, cefr: true, topic: { select: { name: true } } },
      })
    : [];
  const meta = new Map(vocabMeta.map((v) => [v.id, v]));
  const keys = allDayKeys(range.from, range.to);
  const granularity = chooseGranularity(keys.length);
  const dmap = new Map(daily.map((d) => [d.dayKey, d]));

  // Vocabulary growth (cumulative introduced)
  const introducedKeys = introduced.map((i) => dayKey(i.introducedAt!, tz)).sort();
  let cursor = introducedKeys.filter((k) => k < keys[0]!).length;
  const perDayNew = new Map<string, number>();
  for (const k of introducedKeys) perDayNew.set(k, (perDayNew.get(k) ?? 0) + 1);
  const growthDaily = keys.map((k) => {
    cursor += perDayNew.get(k) ?? 0;
    return { day: k, total: cursor, newWords: perDayNew.get(k) ?? 0 };
  });
  const growth = bucketCumulative(growthDaily, granularity, ["newWords"]);

  const acc = (items: { ok: boolean }[]) => ({
    accuracy: items.length ? items.filter((i) => i.ok).length / items.length : null,
    sample: items.length,
  });
  const reviewItems = logs.map((l) => ({ ok: l.rating >= 2, kind: l.kind, day: l.dayKey, vocab: l.vocabularyId }));
  const attemptItems = attempts.map((a) => ({ ok: !!a.isCorrect, type: a.exerciseType, vocab: a.vocabularyId }));

  const groupAcc = (keyOf: (vocabId: string | null) => string | null) => {
    const m = new Map<string, { ok: boolean }[]>();
    for (const i of [
      ...reviewItems.map((r) => ({ ok: r.ok, vocab: r.vocab })),
      ...attemptItems.map((a) => ({ ok: a.ok, vocab: a.vocab })),
    ]) {
      const k = keyOf(i.vocab ?? null);
      if (!k) continue;
      m.set(k, [...(m.get(k) ?? []), { ok: i.ok }]);
    }
    return [...m.entries()].map(([key, items]) => ({ key, ...acc(items) })).sort((a, b) => b.sample - a.sample);
  };

  const byType = new Map<string, { ok: boolean }[]>();
  for (const a of attemptItems) byType.set(a.type, [...(byType.get(a.type) ?? []), { ok: a.ok }]);

  const confusions = new Map<string, number>();
  for (const a of attempts) {
    if (!a.confusedWithId || !a.vocabularyId) continue;
    const k = [a.vocabularyId, a.confusedWithId].sort().join("|");
    confusions.set(k, (confusions.get(k) ?? 0) + 1);
  }
  const confusionIds = [...new Set([...confusions.keys()].flatMap((k) => k.split("|")))];
  const confusionNames = confusionIds.length
    ? await prisma.vocabulary.findMany({
        where: { AND: [{ id: { in: confusionIds } }, readableVocabularyWhere(actor)] },
        select: { id: true, headword: true },
      })
    : [];
  const nameOf = new Map(confusionNames.map((n) => [n.id, n.headword]));

  const grammarMistakes = attempts
    .filter(
      (a) =>
        !a.isCorrect &&
        ((a.feedback as { wrongForm?: boolean } | null)?.wrongForm ||
          a.exerciseType === "ERROR_CORRECTION" ||
          a.exerciseType === "WORD_FAMILY"),
    )
    .map((a) => ({
      type: a.exerciseType,
      word: a.vocabularyId ? (meta.get(a.vocabularyId)?.headword ?? "") : "",
      answer: a.userAnswer,
      expected: a.expectedAnswer,
    }))
    .slice(0, 15);
  const aiMistakes = attempts
    .flatMap((a) => (a.feedback as { mistakes?: { original: string; correction: string }[] } | null)?.mistakes ?? [])
    .slice(0, 10);

  const nowR = cards
    .filter((c) => c.state === State.Review)
    .map((c) => retrievability(scheduler, c, now))
    .filter((v): v is number => v !== null);
  const reviewCards = cards.filter((c) => c.state === State.Review);

  const usageByTask = new Map<
    string,
    { requests: number; cached: number; failed: number; inputTokens: number; outputTokens: number; cost: number; costKnown: boolean }
  >();
  for (const u of usage) {
    const e = usageByTask.get(u.task) ?? { requests: 0, cached: 0, failed: 0, inputTokens: 0, outputTokens: 0, cost: 0, costKnown: true };
    e.requests++;
    if (u.cached) e.cached++;
    if (!u.success) e.failed++;
    e.inputTokens += u.inputTokens;
    e.outputTokens += u.outputTokens;
    if (u.costUsd === null && !u.cached && u.success) e.costKnown = false;
    e.cost += u.costUsd ?? 0;
    usageByTask.set(u.task, e);
  }

  const reviewOutcomes = new Map<string, { total: number; ok: number }>();
  for (const r of reviewItems) {
    const e = reviewOutcomes.get(r.day) ?? { total: 0, ok: 0 };
    e.total++;
    if (r.ok) e.ok++;
    reviewOutcomes.set(r.day, e);
  }

  const status = Object.fromEntries(statusCounts.map((s) => [s.learningStatus, s._count])) as Record<string, number>;
  const activeDaysInRange = days.filter((d) => d >= range.from && d <= range.to).length;
  const weekBuckets = new Map<string, { reviews: number; newWords: number; minutes: number }>();
  const monthBuckets = new Map<string, { reviews: number; newWords: number; minutes: number }>();
  for (const k of keys) {
    const d = dmap.get(k);
    const [y, m, dd] = k.split("-").map(Number) as [number, number, number];
    const dow = (new Date(Date.UTC(y, m - 1, dd)).getUTCDay() + 6) % 7;
    const week = addDaysToKey(k, -dow);
    for (const [map, key] of [
      [weekBuckets, week],
      [monthBuckets, k.slice(0, 7)],
    ] as const) {
      const e = map.get(key) ?? { reviews: 0, newWords: 0, minutes: 0 };
      e.reviews += d?.reviews ?? 0;
      e.newWords += d?.newWords ?? 0;
      e.minutes += Math.round((d?.studyMs ?? 0) / 60000);
      map.set(key, e);
    }
  }

  return {
    range,
    minSample: MIN_SAMPLE,
    growth,
    /** Chart points: per day for short ranges, per week/month (bucket start) for long ones. */
    granularity,
    daily: bucketDailySeries(keys, dmap, reviewOutcomes, granularity),
    weekly: [...weekBuckets.entries()].map(([week, v]) => ({ week, ...v })),
    monthly: [...monthBuckets.entries()].map(([month, v]) => ({ month, ...v })),
    observed: {
      review: acc(reviewItems),
      recognition: acc(reviewItems.filter((r) => r.kind === "RECOGNITION")),
      production: acc(reviewItems.filter((r) => r.kind === "PRODUCTION")),
      exercises: acc(attemptItems),
    },
    consistency: { activeDays: activeDaysInRange, totalDays: keys.length, ...computeStreaks(days, dayKey(now, tz)) },
    totals: {
      minutes: Math.round(daily.reduce((n, d) => n + d.studyMs, 0) / 60000),
      reviews: logs.length,
      newWords: daily.reduce((n, d) => n + d.newWords, 0),
      attempts: attempts.length,
    },
    estimatedRetention: nowR.length
      ? { value: nowR.reduce((a, b) => a + b, 0) / nowR.length, sample: nowR.length }
      : { value: null, sample: 0 },
    intervals: Object.entries(
      reviewCards.reduce<Record<string, number>>((m, c) => {
        const b = bucket(c.scheduledDays, [2, 4, 8, 15, 31, 91, 181], ["≤1d", "2–3d", "4–7d", "8–14d", "15–30d", "1–3mo", "3–6mo", "6mo+"]);
        m[b] = (m[b] ?? 0) + 1;
        return m;
      }, {}),
    ).map(([label, count]) => ({ label, count })),
    difficulty: Array.from({ length: 10 }, (_, i) => ({
      label: `${i + 1}`,
      count: reviewCards.filter((c) => Math.min(10, Math.max(1, Math.ceil(c.difficulty))) === i + 1).length,
    })),
    stability: Object.entries(
      reviewCards.reduce<Record<string, number>>((m, c) => {
        const b = bucket(c.stability, [1, 7, 30, 90, 365], ["<1d", "1–7d", "1–4w", "1–3mo", "3–12mo", "1y+"]);
        m[b] = (m[b] ?? 0) + 1;
        return m;
      }, {}),
    ).map(([label, count]) => ({ label, count })),
    forecast,
    difficult: progress.map((p) => ({
      id: p.vocabulary.id,
      headword: p.vocabulary.headword,
      weakScore: p.weakScore,
      lapses: p.lapses,
      isWeak: p.isWeak,
      reasons: (p.weakReasons as string[]).slice(0, 2),
    })),
    confused: [...confusions.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([k, count]) => {
        const [a, b] = k.split("|") as [string, string];
        return { a: nameOf.get(a) ?? "?", b: nameOf.get(b) ?? "?", count };
      }),
    byCategory: groupAcc((id) => (id ? (meta.get(id)?.categoryKey ?? "Uncategorized") : null)),
    byTopic: groupAcc((id) => (id ? (meta.get(id)?.topic?.name ?? null) : null)).slice(0, 10),
    byCefr: groupAcc((id) => (id ? (meta.get(id)?.cefr ?? "?") : null)),
    byExerciseType: [...byType.entries()].map(([key, items]) => ({ key, ...acc(items) })).sort((a, b) => b.sample - a.sample),
    passiveActive: {
      new: status.NEW ?? 0,
      learning: status.LEARNING ?? 0,
      passive: status.FAMILIAR ?? 0,
      active: status.ACTIVE ?? 0,
      mastered: status.MASTERED ?? 0,
    },
    grammarMistakes,
    aiMistakes,
    ai: {
      requests: usage.length,
      cached: usage.filter((u) => u.cached).length,
      failed: usage.filter((u) => !u.success).length,
      inputTokens: usage.reduce((n, u) => n + u.inputTokens, 0),
      outputTokens: usage.reduce((n, u) => n + u.outputTokens, 0),
      cost: usage.reduce((n, u) => n + (u.costUsd ?? 0), 0),
      costKnown: usage.every((u) => u.cached || !u.success || u.costUsd !== null),
      byTask: [...usageByTask.entries()].map(([task, v]) => ({ task, ...v })),
    },
  };
}

export type StatisticsData = Awaited<ReturnType<typeof getStatistics>>;

// ───────────────────────── Calendar & personal records ─────────────────────────

const dailyRowSelect = {
  dayKey: true,
  newWords: true,
  reviews: true,
  correctReviews: true,
  attempts: true,
  studyMs: true,
  sessionsCompleted: true,
} as const;

/** Month grid of learning activity (learning timezone). Defaults to the current month. */
export async function getMonthCalendar(userId: string, month?: string | null, now = new Date()): Promise<MonthCalendar> {
  const settings = await getSettings(userId);
  const today = dayKey(now, settings.timezone);
  const first = await firstActivityDay(userId);
  const firstMonth = first ? first.slice(0, 7) : null;
  const todayMonth = today.slice(0, 7);
  let target = isMonthKey(month) ? month : todayMonth;
  if (target > todayMonth) target = todayMonth;
  if (firstMonth && target < firstMonth) target = firstMonth;
  const rows = await prisma.dailyProgress.findMany({
    where: { userId, dayKey: { gte: `${target}-01`, lte: `${target}-31` } },
    select: dailyRowSelect,
  });
  return buildMonthCalendar(target, rows, today, firstMonth);
}

/** All-time personal records from persisted daily progress, streaks and XP. */
export async function getPersonalRecords(userId: string, now = new Date()) {
  const settings = await getSettings(userId);
  const [rows, days, xp] = await Promise.all([
    prisma.dailyProgress.findMany({ where: { userId }, select: dailyRowSelect }),
    activeDayKeys(userId),
    prisma.xpEvent.aggregate({ where: { userId }, _sum: { amount: true } }),
  ]);
  const streak = computeStreaks(days, dayKey(now, settings.timezone));
  return {
    ...computePersonalRecords(rows, streak.longest, MIN_SAMPLE),
    currentStreak: streak.current,
    /** Null when gamification is disabled (XP is hidden with the rest of gamification). */
    totalXp: settings.gamification ? (xp._sum.amount ?? 0) : null,
  };
}

export type PersonalRecordsData = Awaited<ReturnType<typeof getPersonalRecords>>;

/** Weekly goal for the current learning week, or null when gamification is off. */
export async function getWeeklyGoal(userId: string, now = new Date()) {
  const settings = await getSettings(userId);
  if (!settings.gamification) return null;
  return weeklyGoalProgress(await activeDayKeys(userId), dayKey(now, settings.timezone), settings.weeklyGoalDays);
}
