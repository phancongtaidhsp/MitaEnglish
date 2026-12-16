import type { ExerciseType } from "./types";

/**
 * Adaptive exercise selection (pure, unit-tested).
 *
 * Exercises are grouped into three demand levels. A word's level comes from its learning status,
 * weak flag and observed accuracy; exercises at that level are tried first, then the adjacent ones.
 * Weak words get remedial exercises chosen from the reasons they were flagged.
 */

export type DemandLevel = 0 | 1 | 2;

/** 0 = recognise · 1 = produce with a cue · 2 = produce freely / use in context. */
export const EXERCISE_LEVEL: Record<ExerciseType, DemandLevel> = {
  MCQ_MEANING: 0,
  MCQ_WORD: 0,
  MCQ_DEFINITION: 0,
  MATCHING: 0,
  SYNONYM_CHOICE: 0,
  CONTEXT_SELECTION: 0,
  READING: 0,
  WORD_FAMILY: 0,
  FILL_BLANK: 1,
  WORKPLACE_CLOZE: 1,
  CONVERSATION: 1,
  IELTS_CLOZE: 1,
  COLLOCATION: 1,
  DICTATION: 1,
  ERROR_CORRECTION: 1,
  RECALL_WORD: 2,
  TRANSLATE_VI_EN: 2,
  TRANSLATE_EN_VI: 2,
  SENTENCE_BUILD: 2,
  WORKPLACE_SIM: 2,
  IELTS_SPEAKING: 2,
  IELTS_WRITING: 2,
  SPEAK_REPEAT: 1,
};

export interface WordPerformance {
  learningStatus: string | null;
  isWeak: boolean;
  /** Share of correct practice answers, null without enough evidence. */
  accuracy: number | null;
}

/** The demand level a word is ready for. */
export function wordLevel(p: WordPerformance): DemandLevel {
  if (p.isWeak) return 0;
  if (p.accuracy !== null && p.accuracy < 0.6) return 0;
  switch (p.learningStatus) {
    case "ACTIVE":
    case "MASTERED":
      return 2;
    case "FAMILIAR":
      return p.accuracy !== null && p.accuracy < 0.85 ? 1 : 2;
    case "LEARNING":
      return 1;
    default:
      return 0;
  }
}

/** Order the learner's chosen types so the ones matching the word's level come first (stable within a level). */
export function orderByLevel(types: readonly ExerciseType[], level: DemandLevel): ExerciseType[] {
  return types
    .map((t, i) => ({ t, i, d: Math.abs(EXERCISE_LEVEL[t] - level) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map((x) => x.t);
}

const BY_REASON: [RegExp, ExerciseType[]][] = [
  [/confused/i, ["SYNONYM_CHOICE", "CONTEXT_SELECTION", "MCQ_WORD"]],
  [/spelling/i, ["DICTATION", "RECALL_WORD"]],
  [/production/i, ["RECALL_WORD", "COLLOCATION", "FILL_BLANK"]],
  [/hint|slow recall/i, ["MCQ_WORD", "RECALL_WORD"]],
  [/lapses|leech|retrievability|recall accuracy/i, ["MCQ_MEANING", "FILL_BLANK", "RECALL_WORD"]],
  [/practice/i, ["CONTEXT_SELECTION", "FILL_BLANK", "COLLOCATION"]],
  [/difficulty/i, ["MCQ_MEANING", "CONTEXT_SELECTION", "FILL_BLANK"]],
];

/**
 * Remedial exercise order for a weak word: types that target its weak reasons (strongest reason first),
 * avoiding the types it recently failed so the learner meets the word in a new way, then a safe fallback.
 */
export function remedialTypes(reasons: readonly string[], recentlyFailed: readonly string[] = []): ExerciseType[] {
  const out: ExerciseType[] = [];
  for (const reason of reasons) {
    for (const [pattern, types] of BY_REASON) if (pattern.test(reason)) out.push(...types);
  }
  out.push("MCQ_MEANING", "FILL_BLANK", "RECALL_WORD", "COLLOCATION");
  const unique = [...new Set(out)];
  const fresh = unique.filter((t) => !recentlyFailed.includes(t));
  return fresh.length >= 3 ? fresh : unique;
}
