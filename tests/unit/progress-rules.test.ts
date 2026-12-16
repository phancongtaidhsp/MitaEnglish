import { describe, expect, it } from "vitest";
import {
  classifyLearningStatus,
  computeWeakness,
  median,
  type CardSnapshot,
  type ClassificationInput,
} from "@/server/progress/classification";
import { computeStreaks } from "@/server/progress/service";
import { DEFAULT_SETTINGS } from "@/lib/settings-schema";
import { levelFromXp, xpForLevel } from "@/lib/gamification";
import { addDaysToKey, dayKey, diffDayKeys, endOfLearningDay, startOfDayKey, startOfLearningDay } from "@/lib/time";

const rules = DEFAULT_SETTINGS.classification;
const card = (kind: CardSnapshot["kind"], state: number, stability: number): CardSnapshot => ({
  kind,
  state,
  stability,
  difficulty: 5,
  lapses: 0,
  isLeech: false,
});
const input = (over: Partial<ClassificationInput>): ClassificationInput => ({
  introduced: true,
  cards: [card("RECOGNITION", 1, 0.5), card("PRODUCTION", 0, 0)],
  productionSuccessDays: [],
  lastProductionRating: null,
  lapsesLast30Days: 0,
  ...over,
});

describe("learning status classification", () => {
  it("is NEW before introduction", () => {
    expect(classifyLearningStatus(input({ introduced: false, cards: [] }), rules)).toBe("NEW");
  });
  it("is LEARNING right after introduction", () => {
    expect(classifyLearningStatus(input({}), rules)).toBe("LEARNING");
  });
  it("is FAMILIAR (passive) when recognition is stable but production is not", () => {
    expect(classifyLearningStatus(input({ cards: [card("RECOGNITION", 2, 10), card("PRODUCTION", 1, 1)] }), rules)).toBe("FAMILIAR");
  });
  it("recognition success alone never makes a word ACTIVE", () => {
    const res = classifyLearningStatus(
      input({ cards: [card("RECOGNITION", 2, 400), card("PRODUCTION", 0, 0)], productionSuccessDays: [] }),
      rules,
    );
    expect(res).toBe("FAMILIAR");
  });
  it("requires successful production on multiple days to be ACTIVE", () => {
    const oneDay = input({
      cards: [card("RECOGNITION", 2, 10), card("PRODUCTION", 2, 6)],
      productionSuccessDays: ["2026-01-01"],
      lastProductionRating: 3,
    });
    expect(classifyLearningStatus(oneDay, rules)).toBe("FAMILIAR");
    const twoDays = { ...oneDay, productionSuccessDays: ["2026-01-01", "2026-01-05"] };
    expect(classifyLearningStatus(twoDays, rules)).toBe("ACTIVE");
    expect(classifyLearningStatus({ ...twoDays, lastProductionRating: 1 }, rules)).toBe("FAMILIAR");
  });
  it("requires sustained retrieval over time for MASTERED", () => {
    const base = input({
      cards: [card("RECOGNITION", 2, 90), card("PRODUCTION", 2, 45)],
      productionSuccessDays: ["2026-01-01", "2026-01-05", "2026-01-15", "2026-02-01"],
      lastProductionRating: 3,
    });
    expect(classifyLearningStatus(base, rules)).toBe("MASTERED");
    expect(classifyLearningStatus({ ...base, lapsesLast30Days: 1 }, rules)).toBe("ACTIVE");
    expect(
      classifyLearningStatus({ ...base, productionSuccessDays: ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"] }, rules),
    ).toBe("ACTIVE");
  });
});

describe("weak vocabulary detection", () => {
  const healthy = {
    lapses: 0,
    reviewCount: 10,
    reviewAccuracy: 0.95,
    productionReviewCount: 4,
    productionAccuracy: 0.9,
    attemptCount: 6,
    attemptAccuracy: 0.9,
    hintRate: 0,
    typoRate: 0,
    medianResponseMs: 4000,
    maxDifficulty: 4,
    minRetrievability: 0.92,
    confusions: 0,
    isLeech: false,
  };
  it("does not flag a healthy word", () => {
    expect(computeWeakness(healthy, rules.weakScoreThreshold).isWeak).toBe(false);
  });
  it("flags repeated failures with transparent reasons", () => {
    const r = computeWeakness(
      { ...healthy, lapses: 3, reviewAccuracy: 0.5, attemptAccuracy: 0.4, hintRate: 0.5 },
      rules.weakScoreThreshold,
    );
    expect(r.isWeak).toBe(true);
    expect(r.reasons.join(" ")).toMatch(/lapses/);
  });
  it("needs some evidence before flagging", () => {
    const r = computeWeakness({ ...healthy, reviewCount: 1, attemptCount: 0, lapses: 4 }, rules.weakScoreThreshold);
    expect(r.isWeak).toBe(false);
  });
  it("flags leeches", () => {
    expect(computeWeakness({ ...healthy, isLeech: true, lapses: 3 }, rules.weakScoreThreshold).isWeak).toBe(true);
  });
  it("computes medians", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([])).toBeNull();
  });
});

describe("streaks", () => {
  it("counts the current run including yesterday when today has no activity yet", () => {
    expect(computeStreaks(["2026-01-01", "2026-01-02", "2026-01-03"], "2026-01-04")).toEqual({ current: 3, longest: 3 });
    expect(computeStreaks(["2026-01-01", "2026-01-02", "2026-01-04"], "2026-01-04")).toEqual({ current: 1, longest: 2 });
    expect(computeStreaks(["2026-01-01"], "2026-01-05")).toEqual({ current: 0, longest: 1 });
  });
});

describe("XP levels", () => {
  it("grows level thresholds monotonically", () => {
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(3)).toBeGreaterThan(xpForLevel(2));
    expect(levelFromXp(0).level).toBe(1);
    expect(levelFromXp(xpForLevel(4)).level).toBe(4);
    expect(levelFromXp(xpForLevel(4) - 1).level).toBe(3);
  });
});

describe("timezone day boundaries (Asia/Ho_Chi_Minh, UTC+7)", () => {
  const tz = "Asia/Ho_Chi_Minh";
  it("assigns learning days in local time", () => {
    expect(dayKey(new Date("2026-03-01T16:59:59Z"), tz)).toBe("2026-03-01");
    expect(dayKey(new Date("2026-03-01T17:00:00Z"), tz)).toBe("2026-03-02");
  });
  it("computes day start and end instants in UTC", () => {
    expect(startOfDayKey("2026-03-02", tz).toISOString()).toBe("2026-03-01T17:00:00.000Z");
    expect(startOfLearningDay(new Date("2026-03-02T05:00:00Z"), tz).toISOString()).toBe("2026-03-01T17:00:00.000Z");
    expect(endOfLearningDay(new Date("2026-03-02T05:00:00Z"), tz).toISOString()).toBe("2026-03-02T17:00:00.000Z");
  });
  it("handles DST timezones", () => {
    expect(startOfDayKey("2026-03-08", "America/New_York").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(startOfDayKey("2026-03-09", "America/New_York").toISOString()).toBe("2026-03-09T04:00:00.000Z");
  });
  it("finds the real start of a day when DST begins at midnight", () => {
    for (const [tz, key] of [
      ["America/Santiago", "2026-09-06"],
      ["America/Asuncion", "2026-10-04"],
      ["Asia/Ho_Chi_Minh", "2026-03-02"],
    ] as const) {
      const start = startOfDayKey(key, tz);
      expect(dayKey(start, tz)).toBe(key);
      expect(dayKey(new Date(start.getTime() - 60_000), tz)).not.toBe(key);
    }
  });
  it("does day-key arithmetic across months and years", () => {
    expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(diffDayKeys("2026-03-01", "2026-02-27")).toBe(2);
  });
});
