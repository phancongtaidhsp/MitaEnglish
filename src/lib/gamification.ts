/**
 * Lightweight, non-punitive gamification rules.
 * XP rewards meaningful learning actions; every award has a unique key so
 * retries, refreshes and duplicate submissions never grant XP twice.
 */

export const XP_RULES = {
  newWord: 10,
  reviewAgain: 2,
  reviewPass: 4,
  productionPass: 6,
  exerciseCorrect: 3,
  exerciseAttempt: 1,
  sessionComplete: 30,
  dailyGoal: 20,
  weakRecovered: 15,
} as const;

/** Total XP needed to reach `level` (level 1 starts at 0). Grows gently. */
export function xpForLevel(level: number): number {
  if (level <= 1) return 0;
  const n = level - 1;
  return 50 * n * (n + 3);
}

export function levelFromXp(xp: number): { level: number; current: number; next: number; progress: number } {
  let level = 1;
  while (xpForLevel(level + 1) <= xp) level++;
  const current = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return { level, current, next, progress: Math.min(1, (xp - current) / (next - current)) };
}

export interface AchievementDefinition {
  key: string;
  name: string;
  description: string;
  icon: string;
  sortOrder: number;
}

export const ACHIEVEMENTS: AchievementDefinition[] = [
  {
    key: "first-session",
    name: "First steps",
    description: "Complete your first daily learning session.",
    icon: "footprints",
    sortOrder: 1,
  },
  { key: "words-10", name: "First 10 words", description: "Learn 10 vocabulary entries.", icon: "sprout", sortOrder: 2 },
  { key: "words-100", name: "First 100 words", description: "Learn 100 vocabulary entries.", icon: "trees", sortOrder: 3 },
  { key: "streak-7", name: "Seven-day streak", description: "Study on 7 consecutive days.", icon: "flame", sortOrder: 4 },
  { key: "streak-30", name: "Thirty-day streak", description: "Study on 30 consecutive days.", icon: "medal", sortOrder: 5 },
  {
    key: "production-100",
    name: "Active speaker",
    description: "Recall 100 words correctly from Vietnamese into English.",
    icon: "message-square-quote",
    sortOrder: 6,
  },
  { key: "reviews-500", name: "500 reviews", description: "Complete 500 spaced-repetition reviews.", icon: "repeat", sortOrder: 7 },
  { key: "weak-recovery", name: "Comeback", description: "Recover a word that was marked weak.", icon: "heart-pulse", sortOrder: 8 },
  { key: "active-25", name: "Active vocabulary 25", description: "Reach 25 words in your active vocabulary.", icon: "zap", sortOrder: 9 },
];
