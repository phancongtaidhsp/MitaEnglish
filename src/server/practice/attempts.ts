import type { Prisma } from "@/generated/prisma/client";
import { XP_RULES } from "@/lib/gamification";
import { dayKey } from "@/lib/time";
import type { ExerciseFeedback, GeneratedExercise } from "@/lib/practice/types";
import { normalizedKey } from "@/lib/vocabulary/schema";
import { awardXp, bumpDailyProgress, checkAchievements, recomputeVocabularyProgress } from "@/server/progress/service";
import type { GradedAnswer } from "./grade";

type Tx = Prisma.TransactionClient;

export interface RecordAttemptInput {
  exercise: GeneratedExercise;
  answerText: string | null;
  graded: GradedAnswer;
  context: "SESSION" | "PRACTICE" | "WEAK" | "PLACEMENT";
  sessionId?: string | null;
  sessionItemId?: string | null;
  clientRequestId: string;
  hintUsed?: boolean;
  responseMs?: number | null;
  /** Override for subjective answers (self or AI assessment). */
  gradingMethod?: string;
  aiFeedback?: unknown;
  timezone: string;
  now?: Date;
}

/**
 * Persist practice attempts (one per vocabulary entry involved). Practice
 * history is separate from FSRS scheduling: attempts never change cards, but
 * they feed weak-word detection and statistics. Idempotent per clientRequestId.
 */
export async function recordAttempt(tx: Tx, input: RecordAttemptInput): Promise<{ duplicate: boolean; xp: number }> {
  const existing = await tx.exerciseAttempt.findFirst({
    where: { clientRequestId: { startsWith: input.clientRequestId } },
    select: { id: true },
  });
  if (existing) return { duplicate: true, xp: 0 };

  const now = input.now ?? new Date();
  const key = dayKey(now, input.timezone);
  const fb: ExerciseFeedback = input.graded.feedback;
  const pub = input.exercise.public;
  const targets = input.graded.perVocabulary.length
    ? input.graded.perVocabulary
    : pub.vocabularyId
      ? [{ vocabularyId: pub.vocabularyId, correct: fb.correct ?? false }]
      : [];

  // Confusion tracking: a wrong choice that is itself a library entry.
  let confusedWithId: string | null = null;
  if (fb.correct === false && input.answerText && ["MCQ_WORD", "MCQ_DEFINITION", "READING", "SYNONYM_CHOICE"].includes(pub.type)) {
    const options = (pub.data.options as string[] | undefined) ?? [];
    const chosen = options[Number(input.answerText)] ?? input.answerText;
    const match = await tx.vocabulary.findUnique({ where: { normalizedKey: normalizedKey(chosen) }, select: { id: true } });
    if (match && match.id !== pub.vocabularyId) confusedWithId = match.id;
  }

  let anyCorrect = false;
  for (const [i, t] of targets.entries()) {
    const correct = fb.correct === null ? null : t.correct;
    if (correct) anyCorrect = true;
    await tx.exerciseAttempt.create({
      data: {
        exerciseType: pub.type,
        vocabularyId: t.vocabularyId,
        senseId: null,
        skill: pub.skill,
        context: input.context,
        sessionId: input.sessionId ?? null,
        sessionItemId: input.sessionItemId ?? null,
        prompt: pub as unknown as Prisma.InputJsonValue,
        userAnswer: input.answerText,
        expectedAnswer: fb.expected || null,
        isCorrect: correct,
        score: fb.score,
        gradingMethod: input.gradingMethod ?? fb.method,
        typoDetected: fb.typo,
        hintUsed: input.hintUsed ?? false,
        responseMs: input.responseMs ?? null,
        feedback: (input.aiFeedback ?? { method: fb.method, typo: fb.typo, wrongForm: fb.wrongForm }) as Prisma.InputJsonValue,
        confusedWithId: t.vocabularyId === pub.vocabularyId ? (t.confusedWithId ?? confusedWithId) : null,
        clientRequestId: targets.length > 1 ? `${input.clientRequestId}:${i}` : input.clientRequestId,
        dayKey: key,
        createdAt: now,
      },
    });
  }

  const correctOverall = fb.correct ?? anyCorrect;
  await bumpDailyProgress(tx, key, { attempts: 1, correctAttempts: correctOverall ? 1 : 0 });
  const xp = await awardXp(
    tx,
    `attempt:${input.clientRequestId}`,
    correctOverall ? XP_RULES.exerciseCorrect : XP_RULES.exerciseAttempt,
    "Practice",
    now,
  );
  for (const t of targets) await recomputeVocabularyProgress(tx, t.vocabularyId, now);
  await checkAchievements(tx, now);
  return { duplicate: false, xp };
}
