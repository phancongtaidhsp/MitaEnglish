import { z } from "zod";
import { prisma, withWriteLock } from "@/server/db";
import { badRequest, notFound } from "@/server/errors";
import { getSettings } from "@/server/settings/service";
import { GRAMMAR_GROUPS, GRAMMAR_SYLLABUS, type GrammarGroup, type GrammarLesson } from "@/lib/grammar/schema";
import { lessonState, nextReview, PASS_PERCENT, scorePercent, type LessonState } from "@/lib/grammar/progress";
import { addDaysToKey, dayKey } from "@/lib/time";
import { grammarLessons } from "./lessons";

export interface GrammarLessonSummary {
  key: string;
  title: string;
  titleVi: string;
  cefr: string;
  state: LessonState;
  bestPercent: number | null;
  /** Next review day (YYYY-MM-DD in the learner's timezone), once tried. */
  reviewOn: string | null;
}

export interface GrammarOverview {
  groups: { key: GrammarGroup; title: string; titleVi: string; lessons: GrammarLessonSummary[] }[];
  total: number;
  /** Lessons passed at least once. */
  passed: number;
  /** What to do now: a lesson to retry or review first, otherwise the next new one. */
  next: GrammarLessonSummary | null;
}

const today = async (userId: string, now: Date) => dayKey(now, (await getSettings(userId)).timezone);

export async function getGrammarOverview(userId: string, now = new Date()): Promise<GrammarOverview> {
  const [day, rows] = await Promise.all([today(userId, now), prisma.grammarProgress.findMany({ where: { userId } })]);
  const byKey = new Map(rows.map((r) => [r.lessonKey, r]));
  const lessons = grammarLessons();
  const groups = (Object.keys(GRAMMAR_GROUPS) as GrammarGroup[]).map((key) => ({
    key,
    ...GRAMMAR_GROUPS[key],
    lessons: GRAMMAR_SYLLABUS[key].map((k): GrammarLessonSummary => {
      const { title, titleVi, cefr } = lessons.get(k)!;
      const p = byKey.get(k) ?? null;
      return {
        key: k,
        title,
        titleVi,
        cefr,
        state: lessonState(p, day),
        bestPercent: p?.bestPercent ?? null,
        reviewOn: p?.reviewOn ?? null,
      };
    }),
  }));
  const all = groups.flatMap((g) => g.lessons);
  const ready = all.filter((l) => l.reviewOn !== null && l.reviewOn <= day).sort((a, b) => a.reviewOn!.localeCompare(b.reviewOn!));
  return {
    groups,
    total: all.length,
    passed: all.filter((l) => (l.bestPercent ?? 0) >= PASS_PERCENT).length,
    next: ready[0] ?? all.find((l) => l.state === "NEW") ?? null,
  };
}

/** Lessons whose review (or retry) day has come. */
export const countGrammarDue = (userId: string, day: string) => prisma.grammarProgress.count({ where: { userId, reviewOn: { lte: day } } });

/** The lesson and the learner's own progress on it (404 for an unknown key). */
export async function getGrammarLesson(userId: string, key: string) {
  const lesson = grammarLessons().get(key);
  if (!lesson) throw notFound("Grammar lesson");
  const progress = await prisma.grammarProgress.findUnique({
    where: { userId_lessonKey: { userId, lessonKey: key } },
    select: { bestPercent: true, lastPercent: true, attempts: true, reviewOn: true },
  });
  return { lesson, progress };
}

export const grammarAnswersSchema = z.object({ answers: z.array(z.union([z.number().int(), z.string().max(200)]).nullable()).max(20) });

/** Mark one finished round, keep the best score and plan the next review. */
export async function submitGrammarRound(userId: string, key: string, answers: (number | string | null)[], now = new Date()) {
  const lesson: GrammarLesson | undefined = grammarLessons().get(key);
  if (!lesson) throw notFound("Grammar lesson");
  if (answers.length !== lesson.exercises.length) throw badRequest("Answer every question first.");
  const percent = scorePercent(lesson.exercises, answers);
  const day = await today(userId, now);
  return withWriteLock(async () => {
    const where = { userId_lessonKey: { userId, lessonKey: key } };
    const before = await prisma.grammarProgress.findUnique({ where });
    // Practising a learned lesson before its review day keeps the plan: only a failed round changes it.
    const early = before !== null && before.passStreak > 0 && before.reviewOn > day && percent >= PASS_PERCENT;
    const plan = nextReview(before?.passStreak ?? 0, percent);
    const next = early
      ? { passStreak: before.passStreak, reviewOn: before.reviewOn }
      : { passStreak: plan.passStreak, reviewOn: addDaysToKey(day, plan.days) };
    const bestPercent = Math.max(before?.bestPercent ?? 0, percent);
    await prisma.grammarProgress.upsert({
      where,
      create: { userId, lessonKey: key, attempts: 1, lastPercent: percent, bestPercent, ...next },
      update: { attempts: { increment: 1 }, lastPercent: percent, bestPercent, ...next },
    });
    return { percent, passed: percent >= PASS_PERCENT, bestPercent, reviewOn: next.reviewOn };
  });
}
