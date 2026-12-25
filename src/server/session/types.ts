import type { GeneratedExercise } from "@/lib/practice/types";
import type { CardVariant } from "./card-view";

export const SESSION_STEPS = ["WARM_UP", "REVIEW", "NEW", "RETRIEVAL", "CONTEXT", "PRODUCTION", "MISTAKES"] as const;
export type SessionStep = (typeof SESSION_STEPS)[number];

export const STEP_LABELS: Record<SessionStep, { title: string; description: string }> = {
  WARM_UP: { title: "Warm-up", description: "Revisit recent mistakes and newly learned words" },
  REVIEW: { title: "Spaced repetition", description: "Overdue and due-today reviews" },
  NEW: { title: "New vocabulary", description: "Meet new words in small groups" },
  RETRIEVAL: { title: "Immediate recall", description: "Retrieve what you just learned" },
  CONTEXT: { title: "Context practice", description: "Use words in sentences and short readings" },
  PRODUCTION: { title: "Active production", description: "Produce the words yourself" },
  MISTAKES: { title: "Mistake review", description: "Retry what went wrong with new questions" },
};

export type ItemPayload =
  | { kind: "INTRODUCE"; vocabularyId: string; group: number; revisit?: boolean }
  | { kind: "FLASHCARD"; vocabularyId: string; senseIndex: number; cardKind: "RECOGNITION" | "PRODUCTION"; variant?: CardVariant }
  | { kind: "REVIEW_BLOCK"; cardIds: string[] }
  | { kind: "EXERCISE"; exercise: GeneratedExercise };

export interface SessionConfig {
  newWordIds: string[];
  groupSize: number;
  mistakesGenerated: boolean;
  categoryKey?: string | null;
  topic?: string | null;
  plannedReviews: number;
  /** Retry counts per vocabulary in the mistakes step. */
  retries?: Record<string, number>;
  /** Words the learner asked to practise more ("Add to practice"): vocabularyId → appended item id. */
  extra?: Record<string, string>;
  /**
   * How often each item was reopened by "Restart": itemId → count. Answering a reopened item
   * uses a new idempotency key (`item:<id>:r<count>`), so an exercise records a new attempt.
   * A flashcard rated before it was reopened is practice only: its schedule does not change again.
   */
  reopens?: Record<string, number>;
  /** When the session was last restarted (ISO): earlier reviews are not screens to look back at. */
  restartedAt?: string;
  /** Set once the session was completed; a restarted session does not count as a second completion. */
  completedOnce?: boolean;
}
