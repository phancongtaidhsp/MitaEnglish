import { gradeTextAnswer } from "@/lib/practice/grading";
import type { GrammarExercise } from "./schema";

/** Marking and review dates for grammar exercises. Shared by the page (instant feedback) and the server (the saved score). */

/** A choice question is answered with the option's index, a gap with text. */
export type GrammarAnswer = number | string;

/** Share of right answers needed to pass a lesson. */
export const PASS_PERCENT = 80;

/** Days until the next review after 1, 2, 3… passes in a row; afterwards the last value repeats. */
export const REVIEW_DAYS = [3, 7, 21, 60, 120] as const;
/** A lesson that was not passed comes back the next day. */
export const RETRY_DAYS = 1;

/** Typos are wrong: in grammar the ending is the answer. */
export function isRight(exercise: GrammarExercise, answer: GrammarAnswer | null | undefined): boolean {
  if (answer === null || answer === undefined) return false;
  if (exercise.type === "choice") return answer === exercise.answer;
  return typeof answer === "string" && gradeTextAnswer(answer, exercise.accepted, { tolerance: "OFF" }).correct;
}

export function scorePercent(exercises: readonly GrammarExercise[], answers: readonly (GrammarAnswer | null)[]): number {
  const right = exercises.filter((e, i) => isRight(e, answers[i])).length;
  return Math.round((right / exercises.length) * 100);
}

/** Passes in a row and days until the next review after a round scored `percent`. */
export function nextReview(passStreak: number, percent: number): { passStreak: number; days: number } {
  if (percent < PASS_PERCENT) return { passStreak: 0, days: RETRY_DAYS };
  return { passStreak: passStreak + 1, days: REVIEW_DAYS[Math.min(passStreak, REVIEW_DAYS.length - 1)]! };
}

export type LessonState = "NEW" | "RETRY" | "DUE" | "LEARNED";

/** NEW: never tried; RETRY: last round not passed; DUE: passed, review date reached; LEARNED: passed, not due yet. */
export function lessonState(progress: { passStreak: number; reviewOn: string } | null, today: string): LessonState {
  if (!progress) return "NEW";
  if (progress.passStreak === 0) return "RETRY";
  return progress.reviewOn <= today ? "DUE" : "LEARNED";
}
