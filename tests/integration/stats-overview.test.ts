import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { updateSettings } from "@/server/settings/service";
import {
  ALL_TIME_FROM,
  getDashboard,
  getMonthCalendar,
  getPersonalRecords,
  getStatistics,
  getWeeklyGoal,
  recommendNextAction,
} from "@/server/stats/service";
import { addDaysToKey, dayKey } from "@/lib/time";
import { seedTestData } from "./helpers";

const NOW = new Date("2026-12-16T05:00:00Z"); // 12:00 in Asia/Ho_Chi_Minh
const TODAY = dayKey(NOW, "Asia/Ho_Chi_Minh");

describe("statistics overview: all-time range, calendar, records, weekly goal", () => {
  beforeAll(async () => {
    await seedTestData(12);
    await updateSettings({ timezone: "Asia/Ho_Chi_Minh", gamification: true, weeklyGoalDays: 3, dailyMinutes: 30 });
    const old = addDaysToKey(TODAY, -800);
    await prisma.dailyProgress.createMany({
      data: [
        { dayKey: old, reviews: 12, correctReviews: 9, newWords: 4, studyMs: 1_200_000 },
        { dayKey: addDaysToKey(TODAY, -2), reviews: 30, correctReviews: 29, newWords: 2, studyMs: 600_000 },
        { dayKey: TODAY, reviews: 3, correctReviews: 3, newWords: 7, studyMs: 2_400_000 },
      ],
    });
    await prisma.xpEvent.createMany({
      data: [
        { key: "t-1", amount: 40, reason: "test", dayKey: old },
        { key: "t-2", amount: 25, reason: "test", dayKey: TODAY },
      ],
    });
  });

  it("all time starts at the first activity and is not capped at 366 days", async () => {
    const s = await getStatistics({ from: ALL_TIME_FROM, to: TODAY, preset: "all" }, NOW);
    expect(s.range.from).toBe(addDaysToKey(TODAY, -800));
    expect(s.consistency.totalDays).toBe(801);
    expect(s.consistency.activeDays).toBe(3);
    expect(s.granularity).toBe("week");
    expect(s.daily.reduce((n, d) => n + d.reviews, 0)).toBe(45);
    expect(s.daily.reduce((n, d) => n + d.newWords, 0)).toBe(13);
    expect(s.totals.newWords).toBe(13);
  });

  it("short ranges stay daily", async () => {
    const s = await getStatistics({ from: addDaysToKey(TODAY, -6), to: TODAY, preset: "7d" }, NOW);
    expect(s.granularity).toBe("day");
    expect(s.daily).toHaveLength(7);
    expect(s.consistency.totalDays).toBe(7);
  });

  it("builds the month calendar in the learning timezone and clamps navigation", async () => {
    const cal = await getMonthCalendar(null, NOW);
    expect(cal.month).toBe(TODAY.slice(0, 7));
    const cells = cal.weeks.flat().filter((c) => c !== null);
    expect(cells.find((c) => c!.isToday)?.day).toBe(TODAY);
    expect(cells.find((c) => c!.day === TODAY)?.newWords).toBe(7);
    expect(cal.next).toBeNull();
    expect(cal.prev).not.toBeNull();
    const future = await getMonthCalendar("2099-01", NOW);
    expect(future.month).toBe(TODAY.slice(0, 7));
    const ancient = await getMonthCalendar("2001-01", NOW);
    expect(ancient.month).toBe(addDaysToKey(TODAY, -800).slice(0, 7));
    expect(ancient.prev).toBeNull();
  });

  it("computes personal records and total XP from persisted data", async () => {
    const r = await getPersonalRecords(NOW);
    expect(r.bestReviewDay).toEqual({ day: addDaysToKey(TODAY, -2), reviews: 30 });
    expect(r.mostNewWordsDay).toEqual({ day: TODAY, newWords: 7 });
    expect(r.longestStudyDay).toEqual({ day: TODAY, minutes: 40 });
    expect(r.bestAccuracyDay).toMatchObject({ day: addDaysToKey(TODAY, -2), reviews: 30 });
    expect(r.totalXp).toBe(65);
    await updateSettings({ gamification: false });
    expect((await getPersonalRecords(NOW)).totalXp).toBeNull();
    expect(await getWeeklyGoal(NOW)).toBeNull();
    expect((await getDashboard(NOW)).weeklyGoal).toBeNull();
    await updateSettings({ gamification: true });
  });

  it("reports weekly goal progress for the current learning week", async () => {
    const g = (await getWeeklyGoal(NOW))!;
    expect(g.goalDays).toBe(3);
    expect(g.activeDays).toBe(2); // Monday (-2) and today (Wednesday)
    expect((await getDashboard(NOW)).weeklyGoal?.activeDays).toBe(2);
  });

  it("mentions weak-word remediation as a secondary suggestion when words are pending", async () => {
    expect((await recommendNextAction(NOW)).secondary).toBeNull();
    const ids = await prisma.vocabulary.findMany({ take: 5, select: { id: true } });
    for (const v of ids) {
      await prisma.vocabularyProgress.upsert({
        where: { vocabularyId: v.id },
        create: { vocabularyId: v.id, isWeak: true, weakScore: 80, weakReasons: [] },
        update: { isWeak: true, weakScore: 80 },
      });
    }
    const rec = await recommendNextAction(NOW);
    expect(["daily", "overdue"]).toContain(rec.kind);
    expect(rec.description).toMatch(/30-min daily goal/);
    expect(rec.secondary).toMatchObject({ title: "Strengthen 5 weak words", href: "/practice?mode=weak" });
  });
});
