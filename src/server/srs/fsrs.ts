import {
  fsrs,
  generatorParameters,
  Rating,
  State,
  StrategyMode,
  type AbstractScheduler,
  type Card as FsrsCard,
  type FSRS,
  type Grade,
  type RecordLogItem,
} from "ts-fsrs";
import { formatInterval } from "@/lib/time";

/**
 * Pure FSRS helpers around ts-fsrs (FSRS-6 algorithm, ts-fsrs 5.x API).
 * No database access here, so scheduling behaviour is unit-testable.
 */

export { Rating, State };
export type { Grade };

export const GRADES: Grade[] = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy];

export const RATING_LABELS: Record<Grade, string> = {
  [Rating.Again]: "Again",
  [Rating.Hard]: "Hard",
  [Rating.Good]: "Good",
  [Rating.Easy]: "Easy",
};

export const STATE_LABELS: Record<number, string> = {
  [State.New]: "New",
  [State.Learning]: "Learning",
  [State.Review]: "Review",
  [State.Relearning]: "Relearning",
};

export interface SchedulerOptions {
  desiredRetention: number;
  maximumIntervalDays: number;
  enableFuzz: boolean;
}

/** Scheduling fields as persisted on the Flashcard table. */
export interface StoredSchedule {
  due: Date;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  state: number;
  lastReview: Date | null;
}

/**
 * Fuzz seed that depends on the card's stored state only, not on the exact review time.
 * ts-fsrs' default seed uses the review timestamp, so the interval shown on a rating button
 * (computed when the card loads) could differ from the one applied at submit time.
 */
function stableFuzzSeed(this: AbstractScheduler): string {
  // `last` is the card as stored (`current.last_review` has already been set to the review time).
  const c = this.last;
  return `${c.last_review ? new Date(c.last_review).getTime() : 0}_${c.reps}_${c.difficulty * c.stability}`;
}

export function createScheduler(options: SchedulerOptions): FSRS {
  const scheduler = fsrs(
    generatorParameters({
      request_retention: options.desiredRetention,
      maximum_interval: options.maximumIntervalDays,
      enable_fuzz: options.enableFuzz,
      enable_short_term: true,
      learning_steps: ["1m", "10m"],
      relearning_steps: ["10m"],
    }),
  );
  return scheduler.useStrategy(StrategyMode.SEED, stableFuzzSeed);
}

export function toFsrsCard(s: StoredSchedule): FsrsCard {
  return {
    due: s.due,
    stability: s.stability,
    difficulty: s.difficulty,
    elapsed_days: s.elapsedDays,
    scheduled_days: s.scheduledDays,
    learning_steps: s.learningSteps,
    reps: s.reps,
    lapses: s.lapses,
    state: s.state as State,
    last_review: s.lastReview ?? undefined,
  };
}

export function fromFsrsCard(c: FsrsCard): StoredSchedule {
  return {
    due: c.due,
    stability: c.stability,
    difficulty: c.difficulty,
    elapsedDays: c.elapsed_days,
    scheduledDays: c.scheduled_days,
    learningSteps: c.learning_steps,
    reps: c.reps,
    lapses: c.lapses,
    state: c.state,
    lastReview: c.last_review ?? null,
  };
}

export function newSchedule(now: Date): StoredSchedule {
  return {
    due: now,
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    state: State.New,
    lastReview: null,
  };
}

export function reviewCard(scheduler: FSRS, schedule: StoredSchedule, grade: Grade, now: Date): RecordLogItem {
  return scheduler.next(toFsrsCard(schedule), now, grade);
}

export interface IntervalPreview {
  rating: Grade;
  label: string;
  due: string;
  intervalMs: number;
  intervalLabel: string;
}

/** Predicted next intervals for each rating, shown on the rating buttons before answering. */
export function previewIntervals(scheduler: FSRS, schedule: StoredSchedule, now: Date): IntervalPreview[] {
  const preview = scheduler.repeat(toFsrsCard(schedule), now);
  return GRADES.map((grade) => {
    const next = preview[grade].card;
    const intervalMs = Math.max(0, next.due.getTime() - now.getTime());
    return {
      rating: grade,
      label: RATING_LABELS[grade],
      due: next.due.toISOString(),
      intervalMs,
      intervalLabel: formatInterval(intervalMs),
    };
  });
}

/** Probability of recall now (0–1). New cards have no meaningful retrievability. */
export function retrievability(scheduler: FSRS, schedule: StoredSchedule, now: Date): number | null {
  if (schedule.state === State.New || !schedule.lastReview) return null;
  const value = scheduler.get_retrievability(toFsrsCard(schedule), now, false);
  return Number.isFinite(value) ? value : null;
}

/** A recalled answer: Hard, Good and Easy count as successful retrieval. */
export const isRecalled = (rating: number) => rating >= Rating.Hard;
/** Confident production counts toward active vocabulary only at Good or Easy. */
export const isConfidentRecall = (rating: number) => rating >= Rating.Good;
