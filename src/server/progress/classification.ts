import type { ClassificationRules } from "@/lib/settings-schema";
import { diffDayKeys } from "@/lib/time";
import { State } from "ts-fsrs";

/**
 * Transparent learning-status and weak-word rules. Documented in docs/LEARNING_ENGINE.md.
 *
 *   NEW       – never introduced
 *   LEARNING  – introduced, but recognition is not yet stable
 *   FAMILIAR  – recognition card in Review with stability ≥ familiarRecognitionStabilityDays (passive)
 *   ACTIVE    – confident production (Good/Easy) on ≥ activeProductionSuccessDays distinct days,
 *               production card in Review with stability ≥ activeProductionStabilityDays,
 *               and the latest production review succeeded
 *   MASTERED  – recognition stability ≥ masteredRecognitionStabilityDays, production stability ≥
 *               masteredProductionStabilityDays, confident production on ≥ masteredProductionSuccessDays
 *               distinct days spanning ≥ masteredSpanDays, and no lapse in the last 30 days
 *
 * Exposure count alone never promotes a word. Weak is a separate flag.
 */

export type LearningStatus = "NEW" | "LEARNING" | "FAMILIAR" | "ACTIVE" | "MASTERED";

export interface CardSnapshot {
  kind: "RECOGNITION" | "PRODUCTION";
  state: number;
  stability: number;
  difficulty: number;
  lapses: number;
  isLeech: boolean;
}

export interface ClassificationInput {
  introduced: boolean;
  cards: CardSnapshot[];
  /** Distinct learning days (YYYY-MM-DD) with a confident production review, ascending. */
  productionSuccessDays: string[];
  lastProductionRating: number | null;
  lapsesLast30Days: number;
}

function minStability(cards: CardSnapshot[], kind: CardSnapshot["kind"]): { stability: number; allReview: boolean } | null {
  const own = cards.filter((c) => c.kind === kind);
  if (own.length === 0) return null;
  return {
    stability: Math.min(...own.map((c) => c.stability)),
    allReview: own.every((c) => c.state === State.Review),
  };
}

export function classifyLearningStatus(input: ClassificationInput, rules: ClassificationRules): LearningStatus {
  if (!input.introduced || input.cards.length === 0) return "NEW";
  const rec = minStability(input.cards, "RECOGNITION");
  const prod = minStability(input.cards, "PRODUCTION");
  const days = input.productionSuccessDays;
  const lastProductionOk = (input.lastProductionRating ?? 0) >= 3;

  if (
    rec?.allReview &&
    prod?.allReview &&
    rec.stability >= rules.masteredRecognitionStabilityDays &&
    prod.stability >= rules.masteredProductionStabilityDays &&
    days.length >= rules.masteredProductionSuccessDays &&
    diffDayKeys(days[days.length - 1]!, days[0]!) >= rules.masteredSpanDays &&
    input.lapsesLast30Days === 0 &&
    lastProductionOk
  ) {
    return "MASTERED";
  }
  if (
    prod?.allReview &&
    prod.stability >= rules.activeProductionStabilityDays &&
    days.length >= rules.activeProductionSuccessDays &&
    lastProductionOk
  ) {
    return "ACTIVE";
  }
  if (rec?.allReview && rec.stability >= rules.familiarRecognitionStabilityDays) return "FAMILIAR";
  return "LEARNING";
}

export interface WeakInput {
  lapses: number;
  reviewCount: number;
  reviewAccuracy: number | null;
  productionReviewCount: number;
  productionAccuracy: number | null;
  attemptCount: number;
  attemptAccuracy: number | null;
  hintRate: number;
  typoRate: number;
  medianResponseMs: number | null;
  maxDifficulty: number | null;
  minRetrievability: number | null;
  confusions: number;
  isLeech: boolean;
}

export interface WeakResult {
  score: number;
  isWeak: boolean;
  reasons: string[];
}

/** Weighted weak-word score (0–100). A word needs some evidence before it can be weak. */
export function computeWeakness(input: WeakInput, threshold: number): WeakResult {
  const parts: [number, string][] = [];
  if (input.lapses > 0) parts.push([Math.min(30, input.lapses * 8), `Forgotten ${input.lapses}× after learning (lapses)`]);
  if (input.reviewCount >= 4 && input.reviewAccuracy !== null && input.reviewAccuracy < 0.85)
    parts.push([(1 - input.reviewAccuracy) * 40, `Low recall accuracy (${Math.round(input.reviewAccuracy * 100)}%)`]);
  if (input.productionReviewCount >= 2 && input.productionAccuracy !== null && input.productionAccuracy < 0.8)
    parts.push([(1 - input.productionAccuracy) * 25, `Production failures (${Math.round(input.productionAccuracy * 100)}% correct)`]);
  if (input.attemptCount >= 4 && input.attemptAccuracy !== null && input.attemptAccuracy < 0.8)
    parts.push([
      (1 - input.attemptAccuracy) * 25,
      `Repeated incorrect answers in practice (${Math.round(input.attemptAccuracy * 100)}% correct)`,
    ]);
  if (input.hintRate >= 0.3) parts.push([input.hintRate * 10, `Frequent hint usage (${Math.round(input.hintRate * 100)}%)`]);
  if (input.typoRate >= 0.25) parts.push([input.typoRate * 10, "Frequent spelling mistakes"]);
  if (input.medianResponseMs !== null && input.medianResponseMs > 12_000)
    parts.push([input.medianResponseMs > 20_000 ? 10 : 5, "Slow recall"]);
  if (input.maxDifficulty !== null && input.maxDifficulty > 6.5)
    parts.push([(input.maxDifficulty - 6.5) * 5, `High FSRS difficulty (${input.maxDifficulty.toFixed(1)}/10)`]);
  if (input.minRetrievability !== null && input.minRetrievability < 0.8)
    parts.push([(0.8 - input.minRetrievability) * 50, `Low estimated retrievability (${Math.round(input.minRetrievability * 100)}%)`]);
  if (input.confusions > 0) parts.push([Math.min(15, input.confusions * 5), "Confused with similar vocabulary"]);
  if (input.isLeech) parts.push([20, "Leech: keeps being forgotten"]);

  const evidence = input.reviewCount + input.attemptCount;
  const score = Math.min(100, Math.round(parts.reduce((n, [v]) => n + v, 0)));
  return {
    score,
    isWeak: input.isLeech || (evidence >= 3 && score >= threshold),
    reasons: parts.sort((a, b) => b[0] - a[0]).map(([, r]) => r),
  };
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}
