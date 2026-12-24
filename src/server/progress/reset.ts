import { prisma, withWriteLock } from "@/server/db";
import { writeSafetyBackup } from "@/server/backup/service";

/**
 * "Start from the beginning": erase one learner's learning progress so their journey restarts at zero.
 *
 * Removed: flashcards and their review history, practice attempts, learning sessions, daily statistics, grammar progress,
 * XP and achievements, and the learning fields of every word's progress (learned, known, status,
 * accuracy, schedule). Kept: the account, settings and profile, private vocabulary, collections,
 * AI tutor conversations, and per-word preferences (favourite, personal notes, source context,
 * hidden, queued for learning). A safety backup of the learner's data is written first (kept with
 * their 10 newest safety backups); the Settings screen also offers "Download my backup" before resetting.
 */
export async function resetLearningProgress(userId: string): Promise<{ safetyBackup: string; words: number }> {
  const safetyBackup = await writeSafetyBackup(userId, "before-reset-progress");
  return withWriteLock(() =>
    prisma.$transaction(
      async (tx) => {
        const words = await tx.vocabularyProgress.count({ where: { userId, introducedAt: { not: null } } });
        await tx.reviewLog.deleteMany({ where: { userId } });
        await tx.flashcard.deleteMany({ where: { userId } });
        await tx.exerciseAttempt.deleteMany({ where: { userId } });
        await tx.learningSession.deleteMany({ where: { userId } });
        await tx.dailyProgress.deleteMany({ where: { userId } });
        await tx.grammarProgress.deleteMany({ where: { userId } });
        await tx.xpEvent.deleteMany({ where: { userId } });
        await tx.userAchievement.deleteMany({ where: { userId } });
        // Rows that only carried learning state go; rows with a preference keep it, with learning reset.
        await tx.vocabularyProgress.deleteMany({
          where: { userId, isFavorite: false, personalNotes: null, sourceContext: null, hiddenAt: null, queuedAt: null },
        });
        await tx.vocabularyProgress.updateMany({
          where: { userId },
          data: {
            introducedAt: null,
            knownAt: null,
            learningStatus: "NEW",
            isWeak: false,
            weakScore: 0,
            weakReasons: [],
            recognitionAccuracy: null,
            productionAccuracy: null,
            recognitionReviews: 0,
            productionReviews: 0,
            productionSuccessDays: 0,
            attempts: 0,
            correctAttempts: 0,
            lapses: 0,
            hintRate: 0,
            medianResponseMs: null,
            retrievability: null,
            stability: null,
            difficulty: null,
            nextDueAt: null,
            lastReviewedAt: null,
            weakSince: null,
            recoveredAt: null,
          },
        });
        return { safetyBackup, words };
      },
      { timeout: 60_000 },
    ),
  );
}
