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
import { createTestUser, seedTestData } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
let alice: TestUser;
let bob: TestUser;

const NOW = new Date("2026-12-16T05:00:00Z"); // 12:00 in Asia/Ho_Chi_Minh
const TODAY = dayKey(NOW, "Asia/Ho_Chi_Minh");

describe("statistics overview: all-time range, calendar, records, weekly goal", () => {
  beforeAll(async () => {
    await seedTestData(12);
    alice = await createTestUser({ email: "alice@example.com" });
    bob = await createTestUser({ email: "bob@example.com" });
    await updateSettings(alice.id, { timezone: "Asia/Ho_Chi_Minh", gamification: true, weeklyGoalDays: 3, dailyMinutes: 30 });
    const old = addDaysToKey(TODAY, -800);
    await updateSettings(bob.id, { timezone: "Asia/Ho_Chi_Minh", gamification: true, weeklyGoalDays: 3, dailyMinutes: 30 });
    const a = alice.id;
    await prisma.dailyProgress.createMany({
      data: [
        { userId: a, dayKey: old, reviews: 12, correctReviews: 9, newWords: 4, studyMs: 1_200_000 },
        { userId: a, dayKey: addDaysToKey(TODAY, -2), reviews: 30, correctReviews: 29, newWords: 2, studyMs: 600_000 },
        { userId: a, dayKey: TODAY, reviews: 3, correctReviews: 3, newWords: 7, studyMs: 2_400_000 },
      ],
    });
    await prisma.xpEvent.createMany({
      data: [
        { userId: a, key: "t-1", amount: 40, reason: "test", dayKey: old },
        { userId: a, key: "t-2", amount: 25, reason: "test", dayKey: TODAY },
      ],
    });
    // Bob's busier, earlier and richer activity must never leak into Alice's numbers.
    await prisma.dailyProgress.createMany({
      data: [
        { userId: bob.id, dayKey: addDaysToKey(TODAY, -1000), reviews: 500, correctReviews: 500, newWords: 90, studyMs: 99_000_000 },
        { userId: bob.id, dayKey: addDaysToKey(TODAY, -1), reviews: 100, correctReviews: 100, newWords: 50, studyMs: 9_000_000 },
        { userId: bob.id, dayKey: TODAY, reviews: 80, correctReviews: 80, newWords: 40, studyMs: 9_000_000 },
      ],
    });
    await prisma.xpEvent.create({ data: { userId: bob.id, key: "b-1", amount: 1000, reason: "test", dayKey: TODAY } });
  });

  it("all time starts at the first activity and is not capped at 366 days", async () => {
    const s = await getStatistics(alice.id, { from: ALL_TIME_FROM, to: TODAY, preset: "all" }, NOW);
    expect(s.range.from).toBe(addDaysToKey(TODAY, -800));
    expect(s.consistency.totalDays).toBe(801);
    expect(s.consistency.activeDays).toBe(3);
    expect(s.granularity).toBe("week");
    expect(s.daily.reduce((n, d) => n + d.reviews, 0)).toBe(45);
    expect(s.daily.reduce((n, d) => n + d.newWords, 0)).toBe(13);
    expect(s.totals.newWords).toBe(13);
  });

  it("short ranges stay daily", async () => {
    const s = await getStatistics(alice.id, { from: addDaysToKey(TODAY, -6), to: TODAY, preset: "7d" }, NOW);
    expect(s.granularity).toBe("day");
    expect(s.daily).toHaveLength(7);
    expect(s.consistency.totalDays).toBe(7);
  });

  it("builds the month calendar in the learning timezone and clamps navigation", async () => {
    const cal = await getMonthCalendar(alice.id, null, NOW);
    expect(cal.month).toBe(TODAY.slice(0, 7));
    const cells = cal.weeks.flat().filter((c) => c !== null);
    expect(cells.find((c) => c!.isToday)?.day).toBe(TODAY);
    expect(cells.find((c) => c!.day === TODAY)?.newWords).toBe(7);
    expect(cal.next).toBeNull();
    expect(cal.prev).not.toBeNull();
    const future = await getMonthCalendar(alice.id, "2099-01", NOW);
    expect(future.month).toBe(TODAY.slice(0, 7));
    const ancient = await getMonthCalendar(alice.id, "2001-01", NOW);
    expect(ancient.month).toBe(addDaysToKey(TODAY, -800).slice(0, 7));
    expect(ancient.prev).toBeNull();
  });

  it("computes personal records and total XP from persisted data", async () => {
    const r = await getPersonalRecords(alice.id, NOW);
    expect(r.bestReviewDay).toEqual({ day: addDaysToKey(TODAY, -2), reviews: 30 });
    expect(r.mostNewWordsDay).toEqual({ day: TODAY, newWords: 7 });
    expect(r.longestStudyDay).toEqual({ day: TODAY, minutes: 40 });
    expect(r.bestAccuracyDay).toMatchObject({ day: addDaysToKey(TODAY, -2), reviews: 30 });
    expect(r.totalXp).toBe(65);
    await updateSettings(alice.id, { gamification: false });
    expect((await getPersonalRecords(alice.id, NOW)).totalXp).toBeNull();
    expect(await getWeeklyGoal(alice.id, NOW)).toBeNull();
    expect((await getDashboard(alice.id, NOW)).weeklyGoal).toBeNull();
    await updateSettings(alice.id, { gamification: true });
  });

  it("reports weekly goal progress for the current learning week", async () => {
    const g = (await getWeeklyGoal(alice.id, NOW))!;
    expect(g.goalDays).toBe(3);
    expect(g.activeDays).toBe(2); // Monday (-2) and today (Wednesday)
    expect((await getDashboard(alice.id, NOW)).weeklyGoal?.activeDays).toBe(2);
  });

  it("mentions weak-word remediation as a secondary suggestion when words are pending", async () => {
    expect((await recommendNextAction(alice.id, NOW)).secondary).toBeNull();
    const ids = await prisma.vocabulary.findMany({ take: 5, select: { id: true } });
    for (const v of ids) {
      await prisma.vocabularyProgress.upsert({
        where: { userId_vocabularyId: { userId: alice.id, vocabularyId: v.id } },
        create: { userId: alice.id, vocabularyId: v.id, isWeak: true, weakScore: 80, weakReasons: [] },
        update: { isWeak: true, weakScore: 80 },
      });
    }
    const rec = await recommendNextAction(alice.id, NOW);
    expect(["daily", "overdue"]).toContain(rec.kind);
    expect(rec.description).toMatch(/30-min daily goal/);
    expect(rec.secondary).toMatchObject({ title: "Strengthen 5 weak words", href: "/practice?mode=weak" });
  });

  it("ignores the other user's activity in every aggregate", async () => {
    const s = await getStatistics(alice.id, { from: ALL_TIME_FROM, to: TODAY, preset: "all" }, NOW);
    expect(s.range.from).toBe(addDaysToKey(TODAY, -800));
    expect(s.totals.newWords).toBe(13);
    expect(s.totals.minutes).toBe(Math.round((1_200_000 + 600_000 + 2_400_000) / 60000));

    const bobStats = await getStatistics(bob.id, { from: ALL_TIME_FROM, to: TODAY, preset: "all" }, NOW);
    expect(bobStats.range.from).toBe(addDaysToKey(TODAY, -1000));
    expect(bobStats.totals.newWords).toBe(180);

    const cal = await getMonthCalendar(alice.id, null, NOW);
    expect(cal.weeks.flat().find((c) => c?.day === TODAY)?.newWords).toBe(7);
    const records = await getPersonalRecords(alice.id, NOW);
    expect(records.bestReviewDay).toEqual({ day: addDaysToKey(TODAY, -2), reviews: 30 });
    expect(records.totalXp).toBe(65);
    expect((await getPersonalRecords(bob.id, NOW)).totalXp).toBe(1000);
    expect((await getWeeklyGoal(alice.id, NOW))!.activeDays).toBe(2);
  });

  it("computes aggregates in the user's own timezone", async () => {
    const carol = await createTestUser({ email: "carol@example.com" });
    await updateSettings(carol.id, { timezone: "Pacific/Auckland" });
    const instant = new Date("2026-12-16T12:00:00Z");
    expect((await getDashboard(alice.id, instant)).today).toBe("2026-12-16"); // 19:00 in Ho Chi Minh
    expect((await getDashboard(carol.id, instant)).today).toBe("2026-12-17"); // 01:00 in Auckland
  });

  it("dashboard word counts use the user's progress and visibility", async () => {
    const [one, two] = await prisma.vocabulary.findMany({ where: { contentStatus: "READY" }, take: 2, select: { id: true } });
    await prisma.vocabularyProgress.create({ data: { userId: bob.id, vocabularyId: one!.id, weakReasons: [], introducedAt: NOW } });
    await prisma.vocabulary.update({ where: { id: two!.id }, data: { ownerId: bob.id, ownerScope: bob.id } });
    const a = await getDashboard(alice.id, NOW);
    const b = await getDashboard(bob.id, NOW);
    expect(a.totals.learned).toBe(0);
    expect(b.totals.learned).toBe(1);
    // Bob's private entry is invisible to Alice but counted for Bob.
    expect(b.totals.vocabulary).toBe(a.totals.vocabulary + 1);
  });
});
