import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { getLearningDayWords, getLearningJourney, listLearningDays } from "@/server/progress/journey";
import { getResumableSession, startDailySession } from "@/server/session/service";
import { updateSettings } from "@/server/settings/service";
import { introduceVocabulary, markAsKnown } from "@/server/srs/review-service";
import { setHidden } from "@/server/vocabulary/repository";
import { createTestUser, seedTestData } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
const TZ = "Asia/Ho_Chi_Minh";
// 21 Dec 2026, 09:00 in Ho Chi Minh City; the day before at 23:30 local time.
const NOW = new Date("2026-12-21T02:00:00Z");
const YESTERDAY_LATE = new Date("2026-12-20T16:30:00Z");

describe("learning journey and history", () => {
  let user: TestUser;
  let other: TestUser;
  let ids: string[];
  beforeAll(async () => {
    await seedTestData(12);
    user = await createTestUser();
    other = await createTestUser();
    await updateSettings(user.id, { timezone: TZ });
    ids = (await prisma.vocabulary.findMany({ orderBy: { headword: "asc" }, select: { id: true }, take: 5 })).map((v) => v.id);
    await introduceVocabulary(user.id, ids[0]!, YESTERDAY_LATE);
    await introduceVocabulary(user.id, ids[1]!, NOW);
    await markAsKnown(user.id, ids[2]!, NOW);
    await setHidden(user.id, ids[3]!, true);
    await introduceVocabulary(other.id, ids[4]!, NOW);
  });

  it("defaults to 30 new words a day", async () => {
    expect((await getLearningJourney(other, NOW)).dailyTarget).toBe(30);
  });

  it("counts learned words out of every learnable word", async () => {
    const j = await getLearningJourney(user, NOW);
    // 12 READY entries, one hidden without being learned.
    expect(j.total).toBe(11);
    expect(j.learned).toBe(3);
    expect(j.remaining).toBe(8);
    expect(j.learnedToday).toBe(2);
    expect(j.daysLeft).toBe(1);
  });

  it("groups learned words by day in the learner's timezone", async () => {
    const days = await listLearningDays(user);
    expect(days.map((d) => [d.dayKey, d.count])).toEqual([
      ["2026-12-21", 2],
      ["2026-12-20", 1],
    ]);
    const today = await getLearningDayWords(user, "2026-12-21");
    expect(today.map((w) => w.id)).toEqual([ids[1], ids[2]]);
    expect(today.find((w) => w.id === ids[2])!.known).toBe(true);
    expect(today[0]!.meaningVi).toBeTruthy();
    expect((await getLearningDayWords(user, "2026-12-20")).map((w) => w.id)).toEqual([ids[0]]);
    // Another learner's words never show up.
    expect((await listLearningDays(other)).map((d) => d.count)).toEqual([1]);
    await expect(getLearningDayWords(user, "21-12-2026")).rejects.toMatchObject({ status: 400 });
  });
});

describe("a daily session only resumes on its own day", () => {
  it("offers a fresh session the next day and closes the old one", async () => {
    await seedTestData(20);
    const user = await createTestUser();
    await updateSettings(user.id, { timezone: TZ, dailyNewTarget: 5, newWordGroupSize: 5 });
    const day1 = new Date("2026-12-20T03:00:00Z");
    const day2 = new Date("2026-12-21T03:00:00Z");
    const first = await startDailySession(user, { now: day1 });
    expect((await getResumableSession(user.id, day1))?.id).toBe(first.id);

    expect(await getResumableSession(user.id, day2)).toBeNull();
    const second = await startDailySession(user, { now: day2 });
    expect(second.id).not.toBe(first.id);
    expect((await prisma.learningSession.findUniqueOrThrow({ where: { id: first.id } })).status).toBe("ABANDONED");
    expect((await getResumableSession(user.id, day2))?.id).toBe(second.id);
  });
});
