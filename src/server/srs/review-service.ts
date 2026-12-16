import { Prisma, type Flashcard } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { AppError, conflict, notFound } from "@/server/errors";
import { getSettings } from "@/server/settings/service";
import { awardXp, bumpDailyProgress, checkAchievements, recomputeVocabularyProgress, revokeXp } from "@/server/progress/service";
import { ensureCardsForVocabulary } from "@/server/vocabulary/repository";
import { XP_RULES } from "@/lib/gamification";
import { addDaysToKey, dayKey, endOfLearningDay, startOfDayKey, startOfLearningDay } from "@/lib/time";
import {
  createScheduler,
  fromFsrsCard,
  isConfidentRecall,
  isRecalled,
  previewIntervals,
  Rating,
  reviewCard,
  State,
  type Grade,
  type StoredSchedule,
} from "./fsrs";

type Tx = Prisma.TransactionClient;
const MAX_COUNTED_DURATION_MS = 120_000;

export interface SubmitReviewInput {
  cardId: string;
  rating: Grade;
  clientRequestId: string;
  durationMs?: number;
  variant?: string;
  sessionId?: string;
  /** Card version the client saw; rejects stale submissions when provided. */
  expectedVersion?: number;
  now?: Date;
}

export interface SubmitReviewResult {
  duplicate: boolean;
  reviewLogId: string;
  cardId: string;
  vocabularyId: string;
  rating: number;
  nextDue: string;
  state: number;
  isLeech: boolean;
  xpAwarded: number;
  newAchievements: string[];
}

function snapshot(card: Flashcard): StoredSchedule & { isLeech: boolean; suspended: boolean } {
  return {
    due: card.due,
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: card.elapsedDays,
    scheduledDays: card.scheduledDays,
    learningSteps: card.learningSteps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    lastReview: card.lastReview,
    isLeech: card.isLeech,
    suspended: card.suspended,
  };
}

/**
 * Apply one FSRS rating. The review log, card update, daily counters, XP and
 * progress recomputation are committed atomically. Re-submitting the same
 * `clientRequestId` returns the original result instead of reviewing twice.
 */
export async function submitReview(input: SubmitReviewInput): Promise<SubmitReviewResult> {
  if (![Rating.Again, Rating.Hard, Rating.Good, Rating.Easy].includes(input.rating)) {
    throw new AppError("BAD_REQUEST", "Rating must be 1 (Again), 2 (Hard), 3 (Good) or 4 (Easy)");
  }
  return withWriteLock(async () => {
    const duplicate = await prisma.reviewLog.findUnique({ where: { clientRequestId: input.clientRequestId } });
    if (duplicate) {
      const card = await prisma.flashcard.findUniqueOrThrow({ where: { id: duplicate.cardId } });
      return {
        duplicate: true,
        reviewLogId: duplicate.id,
        cardId: card.id,
        vocabularyId: card.vocabularyId,
        rating: duplicate.rating,
        nextDue: card.due.toISOString(),
        state: card.state,
        isLeech: card.isLeech,
        xpAwarded: 0,
        newAchievements: [],
      };
    }

    const settings = await getSettings();
    const scheduler = createScheduler(settings);
    const now = input.now ?? new Date();

    return prisma.$transaction(
      async (tx) => {
        const card = await tx.flashcard.findUnique({ where: { id: input.cardId } });
        if (!card) throw notFound("Card");
        if (card.suspended) throw new AppError("CARD_SUSPENDED", "This card is suspended", 409);
        if (input.expectedVersion !== undefined && input.expectedVersion !== card.version) {
          throw conflict("This card was already reviewed. Refresh to continue.");
        }

        const before = snapshot(card);
        const result = reviewCard(scheduler, before, input.rating, now);
        const next = fromFsrsCard(result.card);
        const isLeech = card.isLeech || next.lapses >= settings.classification.leechThreshold;

        const updated = await tx.flashcard.updateMany({
          where: { id: card.id, version: card.version },
          data: { ...next, isLeech, version: { increment: 1 } },
        });
        if (updated.count !== 1) throw conflict("This card changed while you were answering. Please retry.");

        const key = dayKey(now, settings.timezone);
        const log = await tx.reviewLog.create({
          data: {
            cardId: card.id,
            vocabularyId: card.vocabularyId,
            kind: card.kind,
            rating: input.rating,
            state: result.log.state,
            due: result.log.due,
            stability: result.log.stability,
            difficulty: result.log.difficulty,
            elapsedDays: result.log.elapsed_days,
            lastElapsedDays: result.log.last_elapsed_days,
            scheduledDays: result.log.scheduled_days,
            learningSteps: result.log.learning_steps,
            reviewedAt: now,
            intervalDays: (next.due.getTime() - now.getTime()) / 86_400_000,
            durationMs: input.durationMs ?? null,
            variant: input.variant ?? null,
            sessionId: input.sessionId ?? null,
            clientRequestId: input.clientRequestId,
            previousCard: { ...before, due: before.due.toISOString(), lastReview: before.lastReview?.toISOString() ?? null },
            dayKey: key,
          },
        });

        const recalled = isRecalled(input.rating);
        await bumpDailyProgress(tx, key, {
          reviews: 1,
          correctReviews: recalled ? 1 : 0,
          productionSuccesses: card.kind === "PRODUCTION" && isConfidentRecall(input.rating) ? 1 : 0,
          studyMs: Math.min(input.durationMs ?? 0, MAX_COUNTED_DURATION_MS),
        });
        const xp = !recalled ? XP_RULES.reviewAgain : card.kind === "PRODUCTION" ? XP_RULES.productionPass : XP_RULES.reviewPass;
        const xpAwarded = await awardXp(tx, `review:${log.id}`, xp, "Review", now);
        await recomputeVocabularyProgress(tx, card.vocabularyId, now);
        const newAchievements = await checkAchievements(tx, now);

        return {
          duplicate: false,
          reviewLogId: log.id,
          cardId: card.id,
          vocabularyId: card.vocabularyId,
          rating: input.rating,
          nextDue: next.due.toISOString(),
          state: next.state,
          isLeech,
          xpAwarded,
          newAchievements,
        };
      },
      { timeout: 20_000 },
    );
  });
}

/**
 * Undo the most recent review (optionally restricted to a session).
 * Restores the exact previous card state, removes the log, its XP and counters.
 */
export async function undoLastReview(opts: { sessionId?: string } = {}) {
  return withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      const log = await tx.reviewLog.findFirst({
        where: opts.sessionId ? { sessionId: opts.sessionId } : {},
        orderBy: { reviewedAt: "desc" },
      });
      if (!log) throw new AppError("NOTHING_TO_UNDO", "There is no review to undo", 404);
      // Restoring this snapshot would silently discard a later review of the same card.
      const newer = await tx.reviewLog.findFirst({
        where: { cardId: log.cardId, reviewedAt: { gt: log.reviewedAt } },
        select: { id: true },
      });
      if (newer)
        throw new AppError("UNDO_CONFLICT", "This card was reviewed again later. Undo that review first (on the Review page).", 409);
      const prev = log.previousCard as Record<string, unknown>;
      await tx.flashcard.update({
        where: { id: log.cardId },
        data: {
          due: new Date(prev.due as string),
          stability: prev.stability as number,
          difficulty: prev.difficulty as number,
          elapsedDays: prev.elapsedDays as number,
          scheduledDays: prev.scheduledDays as number,
          learningSteps: prev.learningSteps as number,
          reps: prev.reps as number,
          lapses: prev.lapses as number,
          state: prev.state as number,
          lastReview: prev.lastReview ? new Date(prev.lastReview as string) : null,
          isLeech: (prev.isLeech as boolean) ?? false,
          version: { increment: 1 },
        },
      });
      await tx.reviewLog.delete({ where: { id: log.id } });
      await revokeXp(tx, `review:${log.id}`);
      await tx.dailyProgress.updateMany({
        where: { dayKey: log.dayKey },
        data: {
          reviews: { decrement: 1 },
          correctReviews: { decrement: isRecalled(log.rating) ? 1 : 0 },
          productionSuccesses: { decrement: log.kind === "PRODUCTION" && isConfidentRecall(log.rating) ? 1 : 0 },
          studyMs: { decrement: Math.min(log.durationMs ?? 0, MAX_COUNTED_DURATION_MS) },
        },
      });
      await recomputeVocabularyProgress(tx, log.vocabularyId);
      // Re-open the session flashcard item that produced this review so it can be answered again.
      if (log.sessionId) {
        const items = await tx.learningSessionItem.findMany({
          where: { sessionId: log.sessionId, kind: { in: ["FLASHCARD", "REVIEW_BLOCK"] }, status: "DONE" },
        });
        // A flashcard item that produced this review, or a finished review block containing the card.
        const item = items.find((i) =>
          i.kind === "FLASHCARD"
            ? (i.result as { reviewLogId?: string } | null)?.reviewLogId === log.id
            : ((i.payload as { cardIds?: string[] }).cardIds ?? []).includes(log.cardId),
        );
        if (item)
          await tx.learningSessionItem.update({
            where: { id: item.id },
            data: { status: "PENDING", result: Prisma.DbNull, completedAt: null },
          });
      }
      return { cardId: log.cardId, vocabularyId: log.vocabularyId, rating: log.rating };
    }),
  );
}

export async function setCardSuspended(cardId: string, suspended: boolean) {
  return withWriteLock(() => prisma.flashcard.update({ where: { id: cardId }, data: { suspended }, select: { id: true } }));
}

// ───────────────────────── Queue ─────────────────────────

export interface QueueOptions {
  now?: Date;
  limit?: number;
  /** Only cards of these vocabulary entries. */
  vocabularyIds?: string[];
  cardIds?: string[];
  kinds?: ("RECOGNITION" | "PRODUCTION")[];
}

export interface QueueSummary {
  overdue: number;
  dueToday: number;
  learning: number;
  pendingFirstReview: number;
  buriedSiblings: number;
  total: number;
}

/**
 * Cards to review now: overdue first, then (re)learning steps, then due today.
 * Sibling burying: at most one card per vocabulary entry is shown per learning
 * day, unless that card is already in progress today, so recognition and
 * production prompts never reveal each other's answers.
 */
export async function getReviewQueue(opts: QueueOptions = {}) {
  const settings = await getSettings();
  const now = opts.now ?? new Date();
  const tz = settings.timezone;
  const todayStart = startOfLearningDay(now, tz);
  const todayEnd = endOfLearningDay(now, tz);
  const today = dayKey(now, tz);

  const cards = await prisma.flashcard.findMany({
    where: {
      suspended: false,
      due: { lt: todayEnd },
      vocabulary: { contentStatus: { not: "ARCHIVED" }, introducedAt: { not: null } },
      ...(opts.vocabularyIds ? { vocabularyId: { in: opts.vocabularyIds } } : {}),
      ...(opts.cardIds ? { id: { in: opts.cardIds } } : {}),
      ...(opts.kinds ? { kind: { in: opts.kinds } } : {}),
    },
    orderBy: { due: "asc" },
  });
  const reviewedToday = await prisma.reviewLog.findMany({
    where: { dayKey: today },
    select: { cardId: true, vocabularyId: true },
  });
  const cardsReviewedToday = new Set(reviewedToday.map((r) => r.cardId));
  const vocabTouchedToday = new Map<string, Set<string>>();
  for (const r of reviewedToday) {
    vocabTouchedToday.set(r.vocabularyId, (vocabTouchedToday.get(r.vocabularyId) ?? new Set()).add(r.cardId));
  }

  const rank = (c: Flashcard) =>
    c.state === State.Learning || c.state === State.Relearning ? 1 : c.due < todayStart ? 0 : c.state === State.New ? 3 : 2;
  const sorted = [...cards].sort((a, b) => rank(a) - rank(b) || a.due.getTime() - b.due.getTime());

  const chosenPerVocab = new Map<string, string>();
  const queue: Flashcard[] = [];
  let buried = 0;
  for (const card of sorted) {
    const inProgressToday = cardsReviewedToday.has(card.id);
    const touched = vocabTouchedToday.get(card.vocabularyId);
    const siblingSeenToday = touched && [...touched].some((id) => id !== card.id);
    const siblingQueued = chosenPerVocab.has(card.vocabularyId) && chosenPerVocab.get(card.vocabularyId) !== card.id;
    if (!inProgressToday && (siblingSeenToday || siblingQueued)) {
      buried++;
      continue;
    }
    // A learning card that is still waiting for its next step later today stays in the queue but after due ones.
    chosenPerVocab.set(card.vocabularyId, card.id);
    queue.push(card);
  }

  const limit = opts.limit ?? settings.dailyReviewLimit;
  const reviewsDoneToday = reviewedToday.length;
  const remainingAllowance = Math.max(0, settings.dailyReviewLimit - reviewsDoneToday);
  // Cards in (re)learning steps are always included (they are mid-learning today); the daily limit
  // applies to the remaining due cards.
  const learning = queue.filter((c) => rank(c) === 1);
  const others = queue.filter((c) => rank(c) !== 1).slice(0, Math.max(0, Math.min(limit, remainingAllowance)));
  const limited = [...learning, ...others].sort((a, b) => rank(a) - rank(b) || a.due.getTime() - b.due.getTime());

  const summary: QueueSummary = {
    overdue: queue.filter((c) => rank(c) === 0).length,
    learning: queue.filter((c) => rank(c) === 1).length,
    dueToday: queue.filter((c) => rank(c) === 2).length,
    pendingFirstReview: queue.filter((c) => rank(c) === 3).length,
    buriedSiblings: buried,
    total: queue.length,
  };
  return { cards: limited, summary, now };
}

/** The next card that is actually due now (learning steps in the future wait). */
export async function getNextDueCard(opts: QueueOptions = {}) {
  const now = opts.now ?? new Date();
  const { cards, summary } = await getReviewQueue({ ...opts, now });
  const ready = cards.filter((c) => c.due <= now || c.state === State.Review || c.state === State.New);
  const next = ready[0] ?? null;
  const waiting = cards.filter((c) => !ready.includes(c));
  return { card: next, remaining: ready.length, waitingLearning: waiting.length, nextWaitingDue: waiting[0]?.due ?? null, summary };
}

export async function getIntervalPreview(card: Flashcard, now = new Date()) {
  const settings = await getSettings();
  return previewIntervals(createScheduler(settings), card, now);
}

/** Review workload for the next `days` learning days (overdue counted today). */
export async function getReviewForecast(days = 30, now = new Date()) {
  const settings = await getSettings();
  const tz = settings.timezone;
  const today = dayKey(now, tz);
  const lastKey = addDaysToKey(today, days - 1);
  const end = startOfDayKey(addDaysToKey(lastKey, 1), tz);
  const cards = await prisma.flashcard.findMany({
    where: { suspended: false, due: { lt: end }, vocabulary: { introducedAt: { not: null }, contentStatus: { not: "ARCHIVED" } } },
    select: { due: true, state: true },
  });
  const counts = new Map<string, number>();
  for (const c of cards) {
    const k = c.due < startOfLearningDay(now, tz) ? today : dayKey(c.due, tz);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return Array.from({ length: days }, (_, i) => {
    const k = addDaysToKey(today, i);
    return { day: k, count: counts.get(k) ?? 0 };
  });
}

// ───────────────────────── Introduction ─────────────────────────

/** Mark an entry as introduced (creates FSRS cards). Idempotent. */
export async function introduceVocabularyTx(tx: Tx, vocabularyId: string, now = new Date()) {
  const settings = await getSettings();
  const vocab = await tx.vocabulary.findUnique({ where: { id: vocabularyId } });
  if (!vocab) throw notFound("Vocabulary");
  if (vocab.contentStatus !== "READY") {
    throw new AppError("NOT_READY", "Only complete (READY) vocabulary can be learned", 409);
  }
  let firstTime = false;
  if (!vocab.introducedAt) {
    firstTime = true;
    await tx.vocabulary.update({ where: { id: vocabularyId }, data: { introducedAt: now, queuedAt: null } });
    const key = dayKey(now, settings.timezone);
    await bumpDailyProgress(tx, key, { newWords: 1 });
    await awardXp(tx, `new-word:${vocabularyId}`, XP_RULES.newWord, "Learned a new word", now);
  }
  await ensureCardsForVocabulary(tx, vocabularyId, now);
  await recomputeVocabularyProgress(tx, vocabularyId, now);
  return { firstTime };
}

export async function introduceVocabulary(vocabularyId: string, now = new Date()) {
  return withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      const r = await introduceVocabularyTx(tx, vocabularyId, now);
      await checkAchievements(tx, now);
      return r;
    }),
  );
}

/**
 * "I already know this": recognition is scheduled as an Easy first review;
 * production is left new but deferred one day so it is still verified later.
 */
export async function markAsKnown(vocabularyId: string, now = new Date()) {
  return withWriteLock(async () => {
    const settings = await getSettings();
    const scheduler = createScheduler(settings);
    return prisma.$transaction(async (tx) => {
      const vocab = await tx.vocabulary.findUnique({ where: { id: vocabularyId } });
      if (!vocab) throw notFound("Vocabulary");
      if (vocab.contentStatus !== "READY") throw new AppError("NOT_READY", "Only complete vocabulary can be scheduled", 409);
      await tx.vocabulary.update({
        where: { id: vocabularyId },
        data: { knownAt: now, introducedAt: vocab.introducedAt ?? now, queuedAt: null },
      });
      await ensureCardsForVocabulary(tx, vocabularyId, now);
      const cards = await tx.flashcard.findMany({ where: { vocabularyId } });
      for (const card of cards) {
        if (card.state !== State.New) continue;
        if (card.kind === "RECOGNITION") {
          const next = fromFsrsCard(reviewCard(scheduler, card, Rating.Easy, now).card);
          await tx.flashcard.update({ where: { id: card.id }, data: { ...next, version: { increment: 1 } } });
        } else {
          await tx.flashcard.update({ where: { id: card.id }, data: { due: new Date(now.getTime() + 86_400_000) } });
        }
      }
      await recomputeVocabularyProgress(tx, vocabularyId, now);
      return { ok: true };
    });
  });
}
