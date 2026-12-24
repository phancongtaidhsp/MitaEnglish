import { beforeAll, describe, expect, it } from "vitest";
import { POST as submitPost } from "@/app/api/grammar/[key]/route";
import { createBackup, restoreBackup } from "@/server/backup/service";
import { prisma } from "@/server/db";
import { grammarLessons } from "@/server/grammar/lessons";
import { countGrammarDue, getGrammarOverview, submitGrammarRound } from "@/server/grammar/service";
import { resetLearningProgress } from "@/server/progress/reset";
import { updateSettings } from "@/server/settings/service";
import { authedRequest, createTestUser, resetDatabase } from "./helpers";

const KEY = "articles";
const DAY1 = new Date("2026-12-21T02:00:00Z"); // 09:00 on 21 December in Ho Chi Minh City
const daysLater = (n: number) => new Date(DAY1.getTime() + n * 86_400_000);
const allRight = () =>
  grammarLessons()
    .get(KEY)!
    .exercises.map((e) => (e.type === "choice" ? e.answer : e.accepted[0]!));
const allWrong = () => allRight().map(() => null);

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
let user: TestUser;
let other: TestUser;
const row = (userId: string) => prisma.grammarProgress.findUnique({ where: { userId_lessonKey: { userId, lessonKey: KEY } } });

beforeAll(async () => {
  await resetDatabase();
  user = await createTestUser();
  other = await createTestUser();
  await updateSettings(user.id, { timezone: "Asia/Ho_Chi_Minh" });
});

describe("grammar progress", () => {
  it("starts with the first lesson of the syllabus", async () => {
    const o = await getGrammarOverview(user.id, DAY1);
    expect(o.passed).toBe(0);
    expect(o.next).toMatchObject({ key: "present-simple-continuous", state: "NEW" });
  });

  it("brings a failed lesson back the next day and a passed one after longer gaps", async () => {
    expect(await submitGrammarRound(user.id, KEY, allWrong(), DAY1)).toMatchObject({ percent: 0, passed: false, reviewOn: "2026-12-22" });
    expect(await submitGrammarRound(user.id, KEY, allRight(), DAY1)).toMatchObject({ percent: 100, passed: true, reviewOn: "2026-12-24" });
    // Practising again before the review day does not push the review further away.
    expect((await submitGrammarRound(user.id, KEY, allRight(), DAY1)).reviewOn).toBe("2026-12-24");
    expect(await countGrammarDue(user.id, "2026-12-23")).toBe(0);
    expect(await countGrammarDue(user.id, "2026-12-24")).toBe(1);
    expect((await getGrammarOverview(user.id, daysLater(3))).next).toMatchObject({ key: KEY, state: "DUE" });
    expect((await submitGrammarRound(user.id, KEY, allRight(), daysLater(3))).reviewOn).toBe("2026-12-31");
    // A failed review keeps the best score.
    expect(await submitGrammarRound(user.id, KEY, allWrong(), daysLater(4))).toMatchObject({ bestPercent: 100, reviewOn: "2026-12-26" });
    expect(await row(user.id)).toMatchObject({ attempts: 5, passStreak: 0, lastPercent: 0, bestPercent: 100 });
    expect((await getGrammarOverview(user.id, daysLater(4))).passed).toBe(1);
  });

  it("keeps learners apart and checks the request", async () => {
    expect(await row(other.id)).toBeNull();
    const post = (key: string, answers: unknown) =>
      submitPost(authedRequest(user, "POST", `/api/grammar/${key}`, { answers }), { params: Promise.resolve({ key }) });
    expect((await post("no-such-lesson", allRight())).status).toBe(404);
    expect((await post(KEY, [0, 1])).status).toBe(400);
    expect((await post(KEY, "x")).status).toBe(422);
  });

  it("is part of the backup and of starting from the beginning", async () => {
    const before = await row(user.id);
    const backup = await createBackup(user.id);
    await submitGrammarRound(other.id, KEY, allRight(), DAY1);
    await resetLearningProgress(user.id);
    expect(await row(user.id)).toBeNull();
    expect(await row(other.id)).not.toBeNull();
    await restoreBackup(user, backup, "replace");
    expect(await row(user.id)).toMatchObject({ bestPercent: before!.bestPercent, reviewOn: before!.reviewOn, attempts: before!.attempts });
  });
});
