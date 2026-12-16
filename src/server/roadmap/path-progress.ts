import type { LearningPath, LearningPathStep } from "@/lib/settings-schema";

/**
 * Pure progress logic for custom learning paths (no database access).
 * Progress is always derived from persisted vocabulary, never stored.
 */

export const MAX_PATHS = 20;
export const MAX_PATH_STEPS = 40;

/** Minimal vocabulary row needed to compute path progress. */
export interface PathVocabRow {
  id: string;
  categoryKey: string | null;
  topicName: string | null;
  ready: boolean;
  learned: boolean;
}

export type PathStepStatus = "complete" | "available" | "waiting" | "empty";

export interface PathStepProgress extends LearningPathStep {
  label: string;
  /** Category of a topic step (from its entries) or the category step itself; used to start sessions. */
  categoryKey: string | null;
  total: number;
  learned: number;
  /** READY, not yet learned, in an enabled category: what a TOPIC session can introduce now. */
  available: number;
  status: PathStepStatus;
}

export interface LearningPathProgress {
  id: string;
  name: string;
  active: boolean;
  steps: PathStepProgress[];
  /** Unique entries across all steps (topic and category steps may overlap). */
  total: number;
  learned: number;
  /** Index of the first step with words to learn now, or null when nothing is available. */
  nextStepIndex: number | null;
  complete: boolean;
}

const stepKey = (s: LearningPathStep) => `${s.type}:${s.value.toLowerCase()}`;

/** Pure: progress of one path from vocabulary rows. */
export function computePathProgress(
  path: LearningPath,
  vocab: PathVocabRow[],
  categories: { key: string; name: string; enabled: boolean }[],
  activePathId: string | null,
): LearningPathProgress {
  const catByKey = new Map(categories.map((c) => [c.key, c]));
  const enabled = (key: string | null) => key === null || catByKey.get(key)?.enabled !== false;
  const seen = new Set<string>();
  const learnedIds = new Set<string>();
  const steps = path.steps.map((step): PathStepProgress => {
    const items = vocab.filter((v) => (step.type === "topic" ? v.topicName === step.value : v.categoryKey === step.value));
    for (const v of items) {
      seen.add(v.id);
      if (v.learned) learnedIds.add(v.id);
    }
    const total = items.length;
    const learned = items.filter((v) => v.learned).length;
    const available = items.filter((v) => v.ready && !v.learned && enabled(v.categoryKey)).length;
    const categoryKey = step.type === "category" ? step.value : (items.find((v) => v.categoryKey)?.categoryKey ?? null);
    const status: PathStepStatus = total === 0 ? "empty" : available > 0 ? "available" : learned === total ? "complete" : "waiting";
    return {
      ...step,
      label: step.type === "category" ? (catByKey.get(step.value)?.name ?? step.value) : step.value,
      categoryKey,
      total,
      learned,
      available,
      status,
    };
  });
  const next = steps.findIndex((s) => s.available > 0);
  return {
    id: path.id,
    name: path.name,
    active: path.id === activePathId,
    steps,
    total: seen.size,
    learned: learnedIds.size,
    nextStepIndex: next === -1 ? null : next,
    complete: steps.length > 0 && steps.every((s) => s.status === "complete"),
  };
}

/** Pure: normalise steps (trim, drop duplicates, cap length). */
export function normalizeSteps(steps: LearningPathStep[]): LearningPathStep[] {
  const out: LearningPathStep[] = [];
  const seen = new Set<string>();
  for (const s of steps) {
    const step = { type: s.type, value: s.value.trim() };
    if (!step.value || seen.has(stepKey(step))) continue;
    seen.add(stepKey(step));
    out.push(step);
  }
  return out.slice(0, MAX_PATH_STEPS);
}
