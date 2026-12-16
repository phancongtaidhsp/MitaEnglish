import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import {
  getReviewForecast,
  getReviewQueue,
  introduceVocabulary,
  markAsKnown,
  setCardSuspended,
  submitReview,
  undoLastReview,
} from "@/server/srs/review-service";
import { getReviewCard } from "@/server/srs/review-view";
import { refreshAllProgress, refreshProgressIfStale } from "@/server/progress/refresh";
import { setHidden } from "@/server/vocabulary/repository";
import { updateSettings } from "@/server/settings/service";
import { dayKey } from "@/lib/time";
import { POST as actionsRoute } from "@/app/api/vocabulary/[id]/actions/route";
import { POST as reviewRoute } from "@/app/api/review/route";
import { POST as undoRoute } from "@/app/api/review/undo/route";
import { authedRequest, createTestUser, requestId, seedTestData, vocabId } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });

let alice: TestUser;
let bob: TestUser;
let mitigate: string;

const cardOf = (userId: string, vocabularyId: string, kind: "RECOGNITION" | "PRODUCTION" = "RECOGNITION") =>
  prisma.flashcard.findFirstOrThrow({ where: { userId, vocabularyId, kind } });

beforeEach(async () => {
  await seedTestData(8);
  alice = await createTestUser({ email: "alice@example.com" });
  bob = await createTestUser({ email: "bob@example.com" });
  mitigate = await vocabId("mitigate");
});

describe("two learners on the same shared word", () => {
  it("get separate cards and separate logs for the same clientRequestId, without conflict", async () => {
    await introduceVocabulary(alice.id, mitigate);
    await introduceVocabulary(bob.id, mitigate);
    const a = await cardOf(alice.id, mitigate);
    const b = await cardOf(bob.id, mitigate);
    expect(a.id).not.toBe(b.id);

    const shared = "same-request-id-1";
    const ra = await submitReview(alice.id, { cardId: a.id, rating: 3, clientRequestId: shared });
    const rb = await submitReview(bob.id, { cardId: b.id, rating: 1, clientRequestId: shared });
    expect(ra.duplicate).toBe(false);
    expect(rb.duplicate).toBe(false);
    expect(ra.reviewLogId).not.toBe(rb.reviewLogId);
    expect(await prisma.reviewLog.count({ where: { userId: alice.id } })).toBe(1);
    expect(await prisma.reviewLog.count({ where: { userId: bob.id } })).toBe(1);
    // Alice's good review did not touch Bob's card, and vice versa.
    expect((await cardOf(alice.id, mitigate)).lapses).toBe(0);
    expect((await cardOf(bob.id, mitigate)).state).not.toBe(0);
    // Re-sending the same id is still idempotent per user.
    const again = await submitReview(alice.id, { cardId: a.id, rating: 3, clientRequestId: shared });
    expect(again.duplicate).toBe(true);
    expect(again.reviewLogId).toBe(ra.reviewLogId);
  });

  it("refuses to review another user's card with 404", async () => {
    await introduceVocabulary(alice.id, mitigate);
    const a = await cardOf(alice.id, mitigate);
    await expect(submitReview(bob.id, { cardId: a.id, rating: 3, clientRequestId: requestId() })).rejects.toMatchObject({ status: 404 });
    expect((await cardOf(alice.id, mitigate)).reps).toBe(0);
    const res = await reviewRoute(
      authedRequest(bob, "POST", "/api/review", { cardId: a.id, rating: 3, clientRequestId: requestId() }),
      ctx({}),
    );
    expect(res.status).toBe(404);
  });

  it("undo by B cannot reach A's review (404) and A's data stays unchanged", async () => {
    await introduceVocabulary(alice.id, mitigate);
    const a = await cardOf(alice.id, mitigate);
    await submitReview(alice.id, { cardId: a.id, rating: 3, clientRequestId: requestId() });
    const before = await cardOf(alice.id, mitigate);
    await expect(undoLastReview(bob.id)).rejects.toMatchObject({ status: 404 });
    const res = await undoRoute(authedRequest(bob, "POST", "/api/review/undo", {}), ctx({}));
    expect(res.status).toBe(404);
    expect(await cardOf(alice.id, mitigate)).toEqual(before);
    expect(await prisma.reviewLog.count({ where: { userId: alice.id } })).toBe(1);
  });

  it("keeps XP, daily counters and streaks per user", async () => {
    await introduceVocabulary(alice.id, mitigate);
    const a = await cardOf(alice.id, mitigate);
    await submitReview(alice.id, { cardId: a.id, rating: 3, clientRequestId: requestId() });
    expect(await prisma.xpEvent.count({ where: { userId: bob.id } })).toBe(0);
    expect(await prisma.dailyProgress.count({ where: { userId: bob.id } })).toBe(0);
    const aliceDaily = await prisma.dailyProgress.findFirstOrThrow({ where: { userId: alice.id } });
    expect(aliceDaily.reviews).toBe(1);
    expect(aliceDaily.newWords).toBe(1);

    // Bob studies too; the same XP keys do not collide.
    await introduceVocabulary(bob.id, mitigate);
    expect(await prisma.xpEvent.count({ where: { userId: alice.id, key: `new-word:${mitigate}` } })).toBe(1);
    expect(await prisma.xpEvent.count({ where: { userId: bob.id, key: `new-word:${mitigate}` } })).toBe(1);

    // Alice has a 7-day streak, Bob has none: the achievement is only hers.
    for (let i = 1; i <= 7; i++) {
      const d = new Date(Date.now() - i * 86_400_000);
      await prisma.dailyProgress.create({ data: { userId: alice.id, dayKey: dayKey(d, "Asia/Ho_Chi_Minh"), reviews: 3 } });
    }
    await submitReview(alice.id, { cardId: (await cardOf(alice.id, mitigate, "PRODUCTION")).id, rating: 3, clientRequestId: requestId() });
    const unlocked = async (u: TestUser) =>
      (await prisma.userAchievement.findMany({ where: { userId: u.id } })).map((x) => x.achievementKey);
    expect(await unlocked(alice)).toContain("streak-7");
    expect(await unlocked(bob)).not.toContain("streak-7");
  });

  it("refreshProgressIfStale(A) only touches A's rows and A's marker", async () => {
    await introduceVocabulary(alice.id, mitigate);
    await introduceVocabulary(bob.id, mitigate);
    const bobBefore = await prisma.vocabularyProgress.findUniqueOrThrow({
      where: { userId_vocabularyId: { userId: bob.id, vocabularyId: mitigate } },
    });
    // Make Bob's row recognisably stale: a refresh would overwrite this.
    await prisma.vocabularyProgress.update({
      where: { userId_vocabularyId: { userId: bob.id, vocabularyId: mitigate } },
      data: { weakScore: 42 },
    });
    expect(await refreshProgressIfStale(alice.id)).toBe(true);
    expect(await refreshProgressIfStale(alice.id)).toBe(false);
    const bobAfter = await prisma.vocabularyProgress.findUniqueOrThrow({
      where: { userId_vocabularyId: { userId: bob.id, vocabularyId: mitigate } },
    });
    expect(bobAfter.weakScore).toBe(42);
    expect(bobBefore.introducedAt).toEqual(bobAfter.introducedAt);
    expect(await prisma.setting.count({ where: { userId: bob.id, key: "progress.refreshedDay" } })).toBe(0);
    expect(await prisma.setting.count({ where: { userId: alice.id, key: "progress.refreshedDay" } })).toBe(1);
    // Bob refreshes independently.
    expect(await refreshProgressIfStale(bob.id)).toBe(true);
    expect(await refreshAllProgress(bob.id)).toBe(1);
  });

  it("computes the refresh day in the user's own timezone", async () => {
    await updateSettings(alice.id, { timezone: "Pacific/Kiritimati" }); // UTC+14
    await updateSettings(bob.id, { timezone: "Pacific/Pago_Pago" }); // UTC-11
    const now = new Date("2026-06-15T12:00:00Z");
    await refreshAllProgress(alice.id, now);
    await refreshAllProgress(bob.id, now);
    const marker = async (u: TestUser) =>
      (await prisma.setting.findUniqueOrThrow({ where: { userId_key: { userId: u.id, key: "progress.refreshedDay" } } })).value;
    expect(await marker(alice)).toBe("2026-06-16");
    expect(await marker(bob)).toBe("2026-06-15");
  });
});

describe("queue visibility", () => {
  it("drops a hidden word from the queue and forecast, and brings it back when unhidden", async () => {
    await introduceVocabulary(alice.id, mitigate);
    await introduceVocabulary(bob.id, mitigate);
    expect((await getReviewQueue(alice.id)).cards.some((c) => c.vocabularyId === mitigate)).toBe(true);
    await setHidden(alice.id, mitigate, true);
    expect((await getReviewQueue(alice.id)).cards.some((c) => c.vocabularyId === mitigate)).toBe(false);
    expect((await getReviewForecast(alice.id, 3)).reduce((n, d) => n + d.count, 0)).toBe(0);
    expect((await getReviewCard(alice.id)).card).toBeNull();
    // Bob is unaffected.
    expect((await getReviewQueue(bob.id)).cards.some((c) => c.vocabularyId === mitigate)).toBe(true);
    await setHidden(alice.id, mitigate, false);
    expect((await getReviewQueue(alice.id)).cards.some((c) => c.vocabularyId === mitigate)).toBe(true);
  });

  it("only returns the caller's cards", async () => {
    await introduceVocabulary(alice.id, mitigate);
    expect((await getReviewQueue(bob.id)).cards).toHaveLength(0);
    expect((await getReviewCard(bob.id)).card).toBeNull();
    expect((await getReviewCard(alice.id)).card?.vocabulary.id).toBe(mitigate);
  });

  it("keeps existing cards of an archived shared word but introduces it to nobody new", async () => {
    await introduceVocabulary(alice.id, mitigate);
    await prisma.vocabulary.update({ where: { id: mitigate }, data: { contentStatus: "ARCHIVED", archivedAt: new Date() } });
    expect((await getReviewQueue(alice.id)).cards.some((c) => c.vocabularyId === mitigate)).toBe(true);
    expect((await getReviewCard(alice.id)).card?.vocabulary.id).toBe(mitigate);
    await expect(introduceVocabulary(bob.id, mitigate)).rejects.toMatchObject({ status: 404 });
    expect(await prisma.flashcard.count({ where: { userId: bob.id } })).toBe(0);
  });

  it("drops an archived private word from the owner's queue", async () => {
    const other = (await prisma.vocabulary.findFirstOrThrow({ where: { id: { not: mitigate }, contentStatus: "READY" } })).id;
    await prisma.vocabulary.update({ where: { id: other }, data: { ownerId: bob.id, ownerScope: bob.id } });
    await introduceVocabulary(bob.id, other);
    expect((await getReviewQueue(bob.id)).cards.some((c) => c.vocabularyId === other)).toBe(true);
    await prisma.vocabulary.update({ where: { id: other }, data: { contentStatus: "ARCHIVED", archivedAt: new Date() } });
    expect((await getReviewQueue(bob.id)).cards.some((c) => c.vocabularyId === other)).toBe(false);
  });
});

describe("card actions are scoped to the caller", () => {
  it("introduce and known 404 for another user's private word and change nothing", async () => {
    const other = (await prisma.vocabulary.findFirstOrThrow({ where: { id: { not: mitigate }, contentStatus: "READY" } })).id;
    await prisma.vocabulary.update({ where: { id: other }, data: { ownerId: alice.id, ownerScope: alice.id } });
    await expect(introduceVocabulary(bob.id, other)).rejects.toMatchObject({ status: 404 });
    await expect(markAsKnown(bob.id, other)).rejects.toMatchObject({ status: 404 });
    for (const action of ["introduce", "known"]) {
      const res = await actionsRoute(authedRequest(bob, "POST", `/api/vocabulary/${other}/actions`, { action }), ctx({ id: other }));
      expect(res.status).toBe(404);
    }
    expect(await prisma.flashcard.count({ where: { vocabularyId: other } })).toBe(0);
    expect(await prisma.vocabularyProgress.count({ where: { userId: bob.id } })).toBe(0);
  });

  it("introduce via the route works for a visible shared word and leaves other users untouched", async () => {
    const res = await actionsRoute(
      authedRequest(bob, "POST", `/api/vocabulary/${mitigate}/actions`, { action: "introduce" }),
      ctx({ id: mitigate }),
    );
    expect(res.status).toBe(200);
    expect(await prisma.flashcard.count({ where: { userId: bob.id, vocabularyId: mitigate } })).toBe(2);
    expect(await prisma.flashcard.count({ where: { userId: alice.id } })).toBe(0);
  });

  it("markAsKnown schedules only the caller's cards", async () => {
    await introduceVocabulary(alice.id, mitigate);
    await markAsKnown(bob.id, mitigate);
    expect((await cardOf(bob.id, mitigate)).state).toBe(2);
    expect((await cardOf(alice.id, mitigate)).state).toBe(0);
    expect(
      (await prisma.vocabularyProgress.findUniqueOrThrow({ where: { userId_vocabularyId: { userId: bob.id, vocabularyId: mitigate } } }))
        .knownAt,
    ).not.toBeNull();
    expect(
      (await prisma.vocabularyProgress.findUniqueOrThrow({ where: { userId_vocabularyId: { userId: alice.id, vocabularyId: mitigate } } }))
        .knownAt,
    ).toBeNull();
  });

  it("suspending another user's card is a 404 and leaves it unsuspended", async () => {
    await introduceVocabulary(alice.id, mitigate);
    const a = await cardOf(alice.id, mitigate);
    await expect(setCardSuspended(bob.id, a.id, true)).rejects.toMatchObject({ status: 404 });
    const res = await actionsRoute(
      authedRequest(bob, "POST", `/api/vocabulary/${mitigate}/actions`, { action: "suspend-card", cardId: a.id, value: true }),
      ctx({ id: mitigate }),
    );
    expect(res.status).toBe(404);
    expect((await cardOf(alice.id, mitigate)).suspended).toBe(false);
    await setCardSuspended(alice.id, a.id, true);
    expect((await cardOf(alice.id, mitigate)).suspended).toBe(true);
  });
});
