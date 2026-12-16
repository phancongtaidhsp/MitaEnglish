import { describe, expect, it } from "vitest";
import {
  allDayKeys,
  bucketCumulative,
  bucketDailySeries,
  buildMonthCalendar,
  chooseGranularity,
  computePersonalRecords,
  isMonthKey,
  shiftMonth,
  type DailyRow,
} from "@/server/stats/aggregate";

const row = (dayKey: string, p: Partial<DailyRow> = {}): DailyRow => ({
  dayKey,
  newWords: 0,
  reviews: 0,
  correctReviews: 0,
  attempts: 0,
  studyMs: 0,
  sessionsCompleted: 0,
  ...p,
});

describe("all-time range bucketing", () => {
  it("covers the full range without a cap", () => {
    const keys = allDayKeys("2023-01-01", "2026-12-16");
    expect(keys[0]).toBe("2023-01-01");
    expect(keys.at(-1)).toBe("2026-12-16");
    expect(keys).toHaveLength(1446);
    expect(allDayKeys("2026-12-02", "2026-12-01")).toEqual([]);
  });

  it("chooses day, week or month granularity by range length", () => {
    expect(chooseGranularity(30)).toBe("day");
    expect(chooseGranularity(186)).toBe("day");
    expect(chooseGranularity(400)).toBe("week");
    expect(chooseGranularity(1446)).toBe("month");
  });

  it("sums counts per bucket and computes accuracy as a true ratio", () => {
    const keys = allDayKeys("2026-11-30", "2026-12-13"); // Mon 30 Nov .. Sun 13 Dec = two weeks
    const daily = new Map([
      ["2026-11-30", { reviews: 10, newWords: 2, attempts: 1, studyMs: 600_000 }],
      ["2026-12-06", { reviews: 30, newWords: 0, attempts: 0, studyMs: 1_200_000 }],
      ["2026-12-07", { reviews: 5, newWords: 5, attempts: 3, studyMs: 300_000 }],
    ]);
    const outcomes = new Map([
      ["2026-11-30", { total: 10, ok: 10 }],
      ["2026-12-06", { total: 30, ok: 15 }],
      ["2026-12-07", { total: 5, ok: 4 }],
    ]);
    const weekly = bucketDailySeries(keys, daily, outcomes, "week");
    expect(weekly).toEqual([
      { day: "2026-11-30", reviews: 40, newWords: 2, attempts: 1, minutes: 30, accuracy: 25 / 40 },
      { day: "2026-12-07", reviews: 5, newWords: 5, attempts: 3, minutes: 5, accuracy: 0.8 },
    ]);
    const monthly = bucketDailySeries(keys, daily, outcomes, "month");
    expect(monthly.map((m) => m.day)).toEqual(["2026-11-01", "2026-12-01"]);
    expect(monthly[1]!.reviews).toBe(35);
    const days = bucketDailySeries(keys, daily, outcomes, "day");
    expect(days).toHaveLength(14);
    expect(days[1]!.accuracy).toBeNull();
  });

  it("keeps the last cumulative value per bucket and sums per-day counts", () => {
    const pts = [
      { day: "2026-11-29", total: 3, newWords: 3 },
      { day: "2026-11-30", total: 5, newWords: 2 },
      { day: "2026-12-01", total: 6, newWords: 1 },
    ];
    expect(bucketCumulative(pts, "month", ["newWords"])).toEqual([
      { day: "2026-11-01", total: 5, newWords: 5 },
      { day: "2026-12-01", total: 6, newWords: 1 },
    ]);
    expect(bucketCumulative(pts, "day")).toBe(pts);
  });
});

describe("monthly learning calendar", () => {
  it("builds a Monday-first grid with intensity levels and today marked", () => {
    const rows = [
      row("2026-12-01", { reviews: 40, newWords: 5, studyMs: 900_000 }),
      row("2026-12-02", { reviews: 4 }),
      row("2026-12-03", { attempts: 2 }), // below the active-day threshold
      row("2026-11-30", { reviews: 99 }), // other month: ignored
    ];
    const cal = buildMonthCalendar("2026-12", rows, "2026-12-16", "2026-11");
    expect(cal.label).toBe("December 2026");
    // 1 Dec 2026 is a Tuesday → one leading pad cell.
    expect(cal.weeks[0]![0]).toBeNull();
    expect(cal.weeks[0]![1]!.day).toBe("2026-12-01");
    expect(cal.weeks.every((w) => w.length === 7)).toBe(true);
    const cells = cal.weeks.flat().filter((c) => c !== null);
    expect(cells).toHaveLength(31);
    const byDay = new Map(cells.map((c) => [c!.day, c!]));
    expect(byDay.get("2026-12-01")!.level).toBe(4);
    expect(byDay.get("2026-12-02")!.level).toBe(1);
    expect(byDay.get("2026-12-03")!.active).toBe(false);
    expect(byDay.get("2026-12-05")!.level).toBe(0);
    expect(byDay.get("2026-12-16")!.isToday).toBe(true);
    expect(byDay.get("2026-12-17")!.isFuture).toBe(true);
    expect(cal.totals).toEqual({ activeDays: 2, reviews: 44, newWords: 5, minutes: 15 });
    expect(cal.prev).toBe("2026-11");
    expect(cal.next).toBeNull();
  });

  it("bounds navigation to the first activity month and the current month", () => {
    expect(buildMonthCalendar("2026-11", [], "2026-12-16", "2026-11").prev).toBeNull();
    expect(buildMonthCalendar("2026-11", [], "2026-12-16", "2026-11").next).toBe("2026-12");
    expect(buildMonthCalendar("2026-12", [], "2026-12-16", null).prev).toBeNull();
  });

  it("handles month arithmetic and validation", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(isMonthKey("2026-12")).toBe(true);
    expect(isMonthKey("2026-13")).toBe(false);
    expect(isMonthKey("2026-1")).toBe(false);
    expect(isMonthKey(null)).toBe(false);
    // February in a leap year has 29 days.
    expect(
      buildMonthCalendar("2028-02", [], "2028-03-01", null)
        .weeks.flat()
        .filter((c) => c).length,
    ).toBe(29);
  });
});

describe("personal records", () => {
  it("returns empty records without data", () => {
    const r = computePersonalRecords([], 0);
    expect(r).toMatchObject({
      bestReviewDay: null,
      mostNewWordsDay: null,
      bestAccuracyDay: null,
      longestStudyDay: null,
      longestStreak: 0,
      activeDays: 0,
    });
  });

  it("finds best days, preferring the earliest day on ties", () => {
    const rows = [
      row("2026-12-03", { reviews: 50, correctReviews: 40, newWords: 8, studyMs: 1_800_000 }),
      row("2026-12-01", { reviews: 50, correctReviews: 30, newWords: 3, studyMs: 3_600_000 }),
      row("2026-12-02", { reviews: 12, correctReviews: 12, newWords: 8 }),
      row("2026-12-04", { reviews: 5, correctReviews: 5 }), // perfect, but below the minimum sample
    ];
    const r = computePersonalRecords(rows, 4, 10);
    expect(r.bestReviewDay).toEqual({ day: "2026-12-01", reviews: 50 });
    expect(r.mostNewWordsDay).toEqual({ day: "2026-12-02", newWords: 8 });
    expect(r.longestStudyDay).toEqual({ day: "2026-12-01", minutes: 60 });
    expect(r.bestAccuracyDay).toEqual({ day: "2026-12-02", accuracy: 1, reviews: 12 });
    expect(r.longestStreak).toBe(4);
    expect(r.activeDays).toBe(4);
  });

  it("has no accuracy record until a day reaches the minimum sample", () => {
    const r = computePersonalRecords([row("2026-12-01", { reviews: 9, correctReviews: 9 })], 1, 10);
    expect(r.bestAccuracyDay).toBeNull();
    expect(r.bestReviewDay?.reviews).toBe(9);
  });
});
