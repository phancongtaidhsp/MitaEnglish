import { prisma } from "@/server/db";
import { getProfile, getSettings } from "@/server/settings/service";
import { activeDayKeys, computeStreaks } from "@/server/progress/service";
import { createScheduler, retrievability, State } from "@/server/srs/fsrs";
import { getReviewForecast, getReviewQueue } from "@/server/srs/review-service";
import { getResumableSession, planDailySession } from "@/server/session/service";
import { levelFromXp } from "@/lib/gamification";
import { addDaysToKey, dayKey, dayKeyRange, hourInTimezone, startOfDayKey } from "@/lib/time";

const MIN_SAMPLE = 10;

export interface Recommendation {
  title: string;
  description: string;
  href: string;
  cta: string;
  kind: "resume" | "overdue" | "daily" | "weak" | "add" | "done" | "practice";
}

/** Deterministic "what should I do next" (no AI). */
export async function recommendNextAction(now = new Date()): Promise<Recommendation> {
  const [resumable, queue, plan, weak, readyLeft] = await Promise.all([
    getResumableSession(),
    getReviewQueue({ now }),
    planDailySession({ now }),
    prisma.vocabularyProgress.count({ where: { isWeak: true } }),
    prisma.vocabulary.count({ where: { contentStatus: "READY", introducedAt: null, knownAt: null } }),
  ]);
  if (resumable) {
    return {
      kind: "resume",
      title: "Continue where you left off",
      description: `${resumable.title} is waiting for you.`,
      href: `/session/${resumable.id}`,
      cta: "Resume session",
    };
  }
  if (queue.summary.overdue > 20) {
    return {
      kind: "overdue",
      title: `Clear ${queue.summary.overdue} overdue reviews`,
      description: "Overdue cards are the fastest way to protect long-term memory. New words are reduced today.",
      href: "/review",
      cta: "Review now",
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
      description: `${parts.join(" and ")} · about ${plan.estimatedMinutes} min.`,
      href: "/learn",
      cta: "Continue learning",
    };
  }
  if (weak > 0) {
    return {
      kind: "weak",
      title: `Strengthen ${weak} weak word${weak > 1 ? "s" : ""}`,
      description: "Short remedial practice with new examples and different question types.",
      href: "/practice?mode=weak",
      cta: "Practise weak words",
    };
  }
  if (readyLeft === 0) {
    return {
      kind: "add",
      title: "Add more vocabulary",
      description: "All complete entries have been introduced. Import or create new words.",
      href: "/import",
      cta: "Import vocabulary",
    };
  }
  return {
    kind: "done",
    title: "Daily goal complete",
    description: "Nice work. Optional: practise production or learn a few extra words.",
    href: "/practice",
    cta: "Extra practice",
  };
}

export async function getDashboard(now = new Date()) {
  const [settings, profile] = await Promise.all([getSettings(), getProfile()]);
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
    getReviewQueue({ now }),
    planDailySession({ now }),
    prisma.dailyProgress.findUnique({ where: { dayKey: today } }),
    activeDayKeys(),
    prisma.vocabulary.count({ where: { contentStatus: { not: "ARCHIVED" } } }),
    prisma.vocabularyProgress.groupBy({
      by: ["learningStatus"],
      _count: true,
      where: { vocabulary: { contentStatus: { not: "ARCHIVED" } } },
    }),
    prisma.vocabularyProgress.count({ where: { isWeak: true, vocabulary: { contentStatus: { not: "ARCHIVED" } } } }),
    prisma.flashcard.findMany({
      where: { state: State.Review, suspended: false },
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
    prisma.vocabulary.findMany({
      where: { introducedAt: { not: null } },
      orderBy: { introducedAt: "desc" },
      take: 8,
      select: {
        id: true,
        headword: true,
        cefr: true,
        introducedAt: true,
        senses: { take: 1, orderBy: { order: "asc" }, select: { meaningVi: true } },
      },
    }),
    prisma.vocabulary.groupBy({ by: ["cefr"], _count: true, where: { introducedAt: { not: null }, contentStatus: { not: "ARCHIVED" } } }),
    prisma.dailyProgress.findMany({ where: { dayKey: { gte: from90 } }, orderBy: { dayKey: "asc" } }),
    prisma.xpEvent.aggregate({ _sum: { amount: true } }),
    recommendNextAction(now),
    getReviewForecast(14, now),
    prisma.vocabulary.findMany({ where: { introducedAt: { not: null } }, select: { introducedAt: true } }),
    prisma.userAchievement.findMany({ include: { achievement: true }, orderBy: { unlockedAt: "desc" }, take: 4 }),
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
      id: r.id,
      headword: r.headword,
      cefr: r.cefr,
      meaningVi: r.senses[0]?.meaningVi ?? "",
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
      return { from: "2000-01-01", to: today, preset };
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

export async function getStatistics(range: StatsRange, now = new Date()) {
  const settings = await getSettings();
  const tz = settings.timezone;
  const scheduler = createScheduler(settings);
  const start = startOfDayKey(range.from, tz);
  const end = startOfDayKey(addDaysToKey(range.to, 1), tz);
  const [daily, logs, attempts, cards, progress, introduced, usage, forecast, statusCounts, days] = await Promise.all([
    prisma.dailyProgress.findMany({ where: { dayKey: { gte: range.from, lte: range.to } }, orderBy: { dayKey: "asc" } }),
    prisma.reviewLog.findMany({
      where: { reviewedAt: { gte: start, lt: end } },
      select: { kind: true, rating: true, dayKey: true, vocabularyId: true, durationMs: true },
    }),
    prisma.exerciseAttempt.findMany({
      where: { createdAt: { gte: start, lt: end }, isCorrect: { not: null } },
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
    prisma.flashcard.findMany({ where: { suspended: false, state: { not: State.New } } }),
    prisma.vocabularyProgress.findMany({
      where: { vocabulary: { contentStatus: { not: "ARCHIVED" } }, OR: [{ lapses: { gt: 0 } }, { isWeak: true }] },
      orderBy: [{ weakScore: "desc" }, { lapses: "desc" }],
      take: 10,
      include: { vocabulary: { select: { id: true, headword: true } } },
    }),
    prisma.vocabulary.findMany({ where: { introducedAt: { not: null } }, select: { introducedAt: true } }),
    prisma.aIUsageLog.findMany({ where: { createdAt: { gte: start, lt: end } } }),
    getReviewForecast(30, now),
    prisma.vocabularyProgress.groupBy({
      by: ["learningStatus"],
      _count: true,
      where: { vocabulary: { contentStatus: { not: "ARCHIVED" } } },
    }),
    activeDayKeys(),
  ]);

  const vocabIds = [
    ...new Set([...logs.map((l) => l.vocabularyId), ...attempts.map((a) => a.vocabularyId).filter((x): x is string => !!x)]),
  ];
  const vocabMeta = vocabIds.length
    ? await prisma.vocabulary.findMany({
        where: { id: { in: vocabIds } },
        select: { id: true, headword: true, categoryKey: true, cefr: true, topic: { select: { name: true } } },
      })
    : [];
  const meta = new Map(vocabMeta.map((v) => [v.id, v]));
  const keys = dayKeyRange(range.from, range.to).slice(-366);
  const dmap = new Map(daily.map((d) => [d.dayKey, d]));

  // Vocabulary growth (cumulative introduced)
  const introducedKeys = introduced.map((i) => dayKey(i.introducedAt!, tz)).sort();
  let cursor = introducedKeys.filter((k) => k < keys[0]!).length;
  const perDayNew = new Map<string, number>();
  for (const k of introducedKeys) perDayNew.set(k, (perDayNew.get(k) ?? 0) + 1);
  const growth = keys.map((k) => {
    cursor += perDayNew.get(k) ?? 0;
    return { day: k, total: cursor, newWords: perDayNew.get(k) ?? 0 };
  });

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
    ? await prisma.vocabulary.findMany({ where: { id: { in: confusionIds } }, select: { id: true, headword: true } })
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
    daily: keys.map((k) => {
      const d = dmap.get(k);
      const dayLogs = reviewItems.filter((r) => r.day === k);
      return {
        day: k,
        reviews: d?.reviews ?? 0,
        newWords: d?.newWords ?? 0,
        attempts: d?.attempts ?? 0,
        minutes: Math.round((d?.studyMs ?? 0) / 60000),
        accuracy: dayLogs.length ? dayLogs.filter((l) => l.ok).length / dayLogs.length : null,
      };
    }),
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
