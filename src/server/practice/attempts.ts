import type { Prisma } from "@/generated/prisma/client";
import { XP_RULES } from "@/lib/gamification";
import { dayKey } from "@/lib/time";
import type { ExerciseFeedback, GeneratedExercise } from "@/lib/practice/types";
import { normalizedKey } from "@/lib/vocabulary/schema";
import { prisma, withWriteLock } from "@/server/db";
import { AppError, notFound } from "@/server/errors";
import { awardXp, bumpDailyProgress, checkAchievements, recomputeVocabularyProgress } from "@/server/progress/service";
import { actorById, readableVocabularyWhere, visibleVocabularyWhere } from "@/server/vocabulary/access";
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
export async function recordAttempt(tx: Tx, userId: string, input: RecordAttemptInput): Promise<{ duplicate: boolean; xp: number }> {
  const existing = await tx.exerciseAttempt.findFirst({
    where: { userId, clientRequestId: { startsWith: input.clientRequestId } },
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
  const actor = await actorById(userId, tx);
  // Defence in depth: attempts may only reference entries the learner can read (stale or foreign ids → 404).
  const targetIds = [...new Set(targets.map((t) => t.vocabularyId))];
  if (targetIds.length) {
    const readable = await tx.vocabulary.count({ where: { AND: [{ id: { in: targetIds } }, readableVocabularyWhere(actor)] } });
    if (readable !== targetIds.length) throw notFound("Vocabulary");
  }

  // Choice exercises submit an option index; store the chosen option's text so mistake history is readable.
  const answerText = choiceAnswerText(pub.data.options, input.answerText);

  // Confusion tracking: a wrong choice that is itself a library entry.
  let confusedWithId: string | null = null;
  if (fb.correct === false && answerText && ["MCQ_WORD", "MCQ_DEFINITION", "READING", "SYNONYM_CHOICE"].includes(pub.type)) {
    const chosen = answerText;
    const matches = await tx.vocabulary.findMany({
      where: { AND: [{ normalizedKey: normalizedKey(chosen) }, visibleVocabularyWhere(actor)] },
      select: { id: true, ownerId: true },
    });
    // The learner's own entry wins over a shared one with the same headword.
    const match = matches.find((m) => m.ownerId === userId) ?? matches[0];
    if (match && match.id !== pub.vocabularyId) confusedWithId = match.id;
  }

  let anyCorrect = false;
  for (const [i, t] of targets.entries()) {
    const correct = fb.correct === null ? null : t.correct;
    if (correct) anyCorrect = true;
    await tx.exerciseAttempt.create({
      data: {
        userId,
        exerciseType: pub.type,
        vocabularyId: t.vocabularyId,
        senseId: null,
        skill: pub.skill,
        context: input.context,
        sessionId: input.sessionId ?? null,
        sessionItemId: input.sessionItemId ?? null,
        prompt: pub as unknown as Prisma.InputJsonValue,
        userAnswer: answerText,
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
  await bumpDailyProgress(tx, userId, key, { attempts: 1, correctAttempts: correctOverall ? 1 : 0 });
  const xp = await awardXp(
    tx,
    userId,
    `attempt:${input.clientRequestId}`,
    correctOverall ? XP_RULES.exerciseCorrect : XP_RULES.exerciseAttempt,
    "Practice",
    now,
  );
  for (const t of targets) await recomputeVocabularyProgress(tx, userId, t.vocabularyId, now);
  await checkAchievements(tx, userId, now);
  return { duplicate: false, xp };
}

/** Map a submitted option index ("2" or 2) to the option text; other answers pass through unchanged. */
export function choiceAnswerText(options: unknown, answer: string | null): string | null {
  if (answer === null || !Array.isArray(options) || !/^\d+$/.test(answer.trim())) return answer;
  const chosen: unknown = options[Number(answer.trim())];
  if (typeof chosen === "string") return chosen;
  if (chosen && typeof chosen === "object" && "text" in chosen && typeof chosen.text === "string") return chosen.text;
  return answer;
}

/**
 * Record one answer to an AI reading-comprehension question. Graded on the server from the stored
 * passage (the client only sends the chosen option), saved to exercise history and statistics, and
 * idempotent per clientRequestId. The passage is not tied to a single word, so no word progress changes.
 */
export async function recordReadingAnswer(
  userId: string,
  input: {
    exerciseId: string;
    questionIndex: number;
    chosenIndex: number;
    clientRequestId: string;
    responseMs?: number | null;
    timezone: string;
    now?: Date;
  },
) {
  // Only passages generated for this learner (or shared ones) can be answered.
  const exercise = await prisma.exercise.findFirst({
    where: { id: input.exerciseId, type: "AI_READING", OR: [{ userId }, { userId: null }] },
  });
  if (!exercise) throw notFound("Reading passage");
  const payload = exercise.payload as { questions?: { question: string; options: string[]; correctIndex: number }[] };
  const q = payload.questions?.[input.questionIndex];
  if (!q || input.chosenIndex < 0 || input.chosenIndex >= q.options.length)
    throw new AppError("BAD_ANSWER", "Unknown question or option.", 400);
  const correct = input.chosenIndex === q.correctIndex;
  const now = input.now ?? new Date();
  const key = dayKey(now, input.timezone);
  return withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      const existing = await tx.exerciseAttempt.findUnique({
        where: { userId_clientRequestId: { userId, clientRequestId: input.clientRequestId } },
      });
      if (existing) return { correct: existing.isCorrect === true, duplicate: true, xp: 0 };
      await tx.exerciseAttempt.create({
        data: {
          userId,
          exerciseType: "READING",
          exerciseId: exercise.id,
          vocabularyId: null,
          skill: "RECOGNITION",
          context: "PRACTICE",
          prompt: { question: q.question, options: q.options, source: "AI_READING" } as Prisma.InputJsonValue,
          userAnswer: q.options[input.chosenIndex] ?? null,
          expectedAnswer: q.options[q.correctIndex] ?? null,
          isCorrect: correct,
          score: correct ? 100 : 0,
          gradingMethod: correct ? "EXACT" : "INCORRECT",
          responseMs: input.responseMs ?? null,
          clientRequestId: input.clientRequestId,
          dayKey: key,
          createdAt: now,
        },
      });
      await bumpDailyProgress(tx, userId, key, { attempts: 1, correctAttempts: correct ? 1 : 0 });
      const xp = await awardXp(
        tx,
        userId,
        `attempt:${input.clientRequestId}`,
        correct ? XP_RULES.exerciseCorrect : XP_RULES.exerciseAttempt,
        "Reading",
        now,
      );
      return { correct, duplicate: false, xp };
    }),
  );
}
