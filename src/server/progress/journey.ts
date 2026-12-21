import type { Prisma } from "@/generated/prisma/client";
import type { Actor } from "@/server/auth/types";
import { prisma } from "@/server/db";
import { AppError } from "@/server/errors";
import { getSettings } from "@/server/settings/service";
import { readableVocabularyWhere, visibleVocabularyWhere } from "@/server/vocabulary/access";
import { addDaysToKey, dayKey, startOfDayKey } from "@/lib/time";

/**
 * The learner's journey through the library: how many words they have learned (introduced, including
 * "I already know this"), out of every learnable word, and the days on which they learned them.
 */

export interface LearningJourney {
  learned: number;
  /** Learnable words: READY entries the learner can see, minus words they hid without learning. */
  total: number;
  remaining: number;
  dailyTarget: number;
  learnedToday: number;
  /** Days left at the daily target; null when the target is 0. */
  daysLeft: number | null;
}

export interface LearningDay {
  dayKey: string;
  count: number;
  /** First few headwords of the day, in learning order. */
  preview: string[];
}

export interface LearnedWord {
  id: string;
  headword: string;
  cefr: string | null;
  partOfSpeech: string | null;
  meaningVi: string | null;
  /** Marked "I already know this" rather than studied. */
  known: boolean;
  learningStatus: string;
  learnedAt: string;
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Learnable entries for `actor`: READY and visible, not hidden by them unless they learned it anyway. */
function learnableWhere(actor: Actor): Prisma.VocabularyWhereInput {
  return {
    AND: [
      visibleVocabularyWhere(actor),
      { contentStatus: "READY" },
      { progress: { none: { userId: actor.id, hiddenAt: { not: null }, introducedAt: null } } },
    ],
  };
}

export async function getLearningJourney(actor: Actor, now = new Date()): Promise<LearningJourney> {
  const settings = await getSettings(actor.id);
  const today = dayKey(now, settings.timezone);
  const learnable = learnableWhere(actor);
  const [total, learned, learnedToday] = await Promise.all([
    prisma.vocabulary.count({ where: learnable }),
    prisma.vocabulary.count({ where: { AND: [learnable, { progress: { some: { userId: actor.id, introducedAt: { not: null } } } }] } }),
    prisma.vocabularyProgress.count({
      where: {
        userId: actor.id,
        introducedAt: { gte: startOfDayKey(today, settings.timezone), lt: startOfDayKey(addDaysToKey(today, 1), settings.timezone) },
      },
    }),
  ]);
  const remaining = Math.max(0, total - learned);
  const dailyTarget = settings.dailyNewTarget;
  return { learned, total, remaining, dailyTarget, learnedToday, daysLeft: dailyTarget > 0 ? Math.ceil(remaining / dailyTarget) : null };
}

/** Days on which the learner learned words, most recent first, in their timezone. */
export async function listLearningDays(actor: Actor, opts: { previewSize?: number } = {}): Promise<LearningDay[]> {
  const settings = await getSettings(actor.id);
  const rows = await prisma.vocabularyProgress.findMany({
    where: { userId: actor.id, introducedAt: { not: null }, vocabulary: readableVocabularyWhere(actor) },
    orderBy: { introducedAt: "asc" },
    select: { introducedAt: true, vocabulary: { select: { headword: true } } },
  });
  const days = new Map<string, LearningDay>();
  for (const r of rows) {
    const key = dayKey(r.introducedAt!, settings.timezone);
    const day = days.get(key) ?? { dayKey: key, count: 0, preview: [] };
    day.count++;
    if (day.preview.length < (opts.previewSize ?? 6)) day.preview.push(r.vocabulary.headword);
    days.set(key, day);
  }
  return [...days.values()].sort((a, b) => b.dayKey.localeCompare(a.dayKey));
}

/** The words learned on `key` (YYYY-MM-DD in the learner's timezone), in learning order. */
export async function getLearningDayWords(actor: Actor, key: string): Promise<LearnedWord[]> {
  if (!DAY_KEY.test(key)) throw new AppError("BAD_DAY", "Unknown day.", 400);
  const settings = await getSettings(actor.id);
  const rows = await prisma.vocabularyProgress.findMany({
    where: {
      userId: actor.id,
      introducedAt: { gte: startOfDayKey(key, settings.timezone), lt: startOfDayKey(addDaysToKey(key, 1), settings.timezone) },
      vocabulary: readableVocabularyWhere(actor),
    },
    orderBy: { introducedAt: "asc" },
    select: {
      introducedAt: true,
      knownAt: true,
      learningStatus: true,
      vocabulary: {
        select: {
          id: true,
          headword: true,
          cefr: true,
          senses: { orderBy: { order: "asc" }, take: 1, select: { partOfSpeech: true, meaningVi: true } },
        },
      },
    },
  });
  return rows.map((r) => ({
    id: r.vocabulary.id,
    headword: r.vocabulary.headword,
    cefr: r.vocabulary.cefr,
    partOfSpeech: r.vocabulary.senses[0]?.partOfSpeech ?? null,
    meaningVi: r.vocabulary.senses[0]?.meaningVi ?? null,
    known: !!r.knownAt,
    learningStatus: r.learningStatus,
    learnedAt: r.introducedAt!.toISOString(),
  }));
}
