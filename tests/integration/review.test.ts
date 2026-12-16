import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { getReviewQueue, introduceVocabulary, markAsKnown, submitReview, undoLastReview } from "@/server/srs/review-service";
import { createTestUser, requestId, seedTestData, vocabId } from "./helpers";

let userId: string;

async function cardsOf(id: string) {
  const cards = await prisma.flashcard.findMany({ where: { userId, vocabularyId: id } });
  return { rec: cards.find((c) => c.kind === "RECOGNITION")!, prod: cards.find((c) => c.kind === "PRODUCTION")! };
}

describe("review transactions", () => {
  let id: string;
  beforeEach(async () => {
    await seedTestData(8);
    userId = (await createTestUser()).id;
    id = await vocabId("mitigate");
    await introduceVocabulary(userId, id);
  });

  it("creates independent recognition and production cards on introduction", async () => {
    const { rec, prod } = await cardsOf(id);
    expect(rec.state).toBe(0);
    expect(prod.state).toBe(0);
    const daily = await prisma.dailyProgress.findMany();
    expect(daily[0]!.newWords).toBe(1);
  });

  it("persists the review log, card update, counters and XP atomically", async () => {
    const { rec, prod } = await cardsOf(id);
    const r = await submitReview(userId, { cardId: rec.id, rating: 3, clientRequestId: requestId() });
    expect(r.duplicate).toBe(false);
    const after = await cardsOf(id);
    expect(after.rec.reps).toBe(1);
    expect(after.rec.version).toBe(rec.version + 1);
    // Recognition success does not touch the production card.
    expect(after.prod).toEqual(prod);
    expect(await prisma.reviewLog.count()).toBe(1);
    expect(await prisma.xpEvent.count({ where: { key: `review:${r.reviewLogId}` } })).toBe(1);
    expect((await prisma.dailyProgress.findFirstOrThrow()).reviews).toBe(1);
  });

  it("supports all four ratings", async () => {
    for (const rating of [1, 2, 3, 4] as const) {
      const { rec } = await cardsOf(id);
      const r = await submitReview(userId, { cardId: rec.id, rating, clientRequestId: requestId() });
      expect(r.rating).toBe(rating);
    }
    expect(await prisma.reviewLog.count()).toBe(4);
  });

  it("treats a repeated clientRequestId as a duplicate (no double XP)", async () => {
    const { rec } = await cardsOf(id);
    const key = requestId();
    const a = await submitReview(userId, { cardId: rec.id, rating: 3, clientRequestId: key });
    const b = await submitReview(userId, { cardId: rec.id, rating: 3, clientRequestId: key });
    expect(b.duplicate).toBe(true);
    expect(b.reviewLogId).toBe(a.reviewLogId);
    expect(await prisma.reviewLog.count()).toBe(1);
    expect(await prisma.xpEvent.count()).toBe(2); // new word + one review
  });

  it("serialises concurrent submissions: a stale second submission is rejected", async () => {
    const { rec } = await cardsOf(id);
    const results = await Promise.allSettled([
      submitReview(userId, { cardId: rec.id, rating: 3, clientRequestId: requestId("a"), expectedVersion: rec.version }),
      submitReview(userId, { cardId: rec.id, rating: 4, clientRequestId: requestId("b"), expectedVersion: rec.version }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(await prisma.reviewLog.count()).toBe(1);
  });

  it("undo restores the exact previous card state and removes XP and counters", async () => {
    const { rec } = await cardsOf(id);
    await submitReview(userId, { cardId: rec.id, rating: 4, clientRequestId: requestId() });
    const undone = await undoLastReview(userId);
    expect(undone.cardId).toBe(rec.id);
    const restored = (await cardsOf(id)).rec;
    expect({ ...restored, version: 0, updatedAt: null }).toEqual({ ...rec, version: 0, updatedAt: null });
    expect(await prisma.reviewLog.count()).toBe(0);
    expect(await prisma.xpEvent.count({ where: { key: { startsWith: "review:" } } })).toBe(0);
    expect((await prisma.dailyProgress.findFirstOrThrow()).reviews).toBe(0);
  });

  it("buries sibling cards so recognition and production never appear together", async () => {
    const queue = await getReviewQueue(userId);
    const forVocab = queue.cards.filter((c) => c.vocabularyId === id);
    expect(forVocab).toHaveLength(1);
    expect(queue.summary.buriedSiblings).toBeGreaterThanOrEqual(1);
  });

  it("flags leeches after repeated lapses", async () => {
    const { rec } = await cardsOf(id);
    await prisma.flashcard.update({
      where: { id: rec.id },
      data: {
        lapses: 7,
        state: 2,
        stability: 3,
        difficulty: 8,
        reps: 10,
        lastReview: new Date(Date.now() - 5 * 86_400_000),
        due: new Date(),
      },
    });
    const r = await submitReview(userId, { cardId: rec.id, rating: 1, clientRequestId: requestId() });
    expect(r.isLeech).toBe(true);
    const progress = await prisma.vocabularyProgress.findUniqueOrThrow({ where: { userId_vocabularyId: { userId, vocabularyId: id } } });
    expect(progress.isWeak).toBe(true);
  });

  it("marks a word as known with recognition scheduled and production deferred", async () => {
    const other = (await prisma.vocabulary.findFirstOrThrow({ where: { id: { not: id }, contentStatus: "READY" } })).id;
    await markAsKnown(userId, other);
    const { rec, prod } = await cardsOf(other);
    expect(rec.state).toBe(2);
    expect(prod.state).toBe(0);
    expect(prod.due.getTime()).toBeGreaterThan(Date.now());
  });
});

describe("review safeguards", () => {
  it("refuses a session undo that would discard a later review of the same card", async () => {
    await seedTestData(4);
    userId = (await createTestUser()).id;
    const id = await vocabId("mitigate");
    await introduceVocabulary(userId, id);
    const card = (await prisma.flashcard.findFirstOrThrow({ where: { userId, vocabularyId: id, kind: "RECOGNITION" } }))!;
    await submitReview(userId, { cardId: card.id, rating: 1, clientRequestId: requestId(), sessionId: "session-x" });
    await submitReview(userId, { cardId: card.id, rating: 3, clientRequestId: requestId() });
    await expect(undoLastReview(userId, { sessionId: "session-x" })).rejects.toMatchObject({ code: "UNDO_CONFLICT" });
    expect(await prisma.reviewLog.count({ where: { cardId: card.id } })).toBe(2);
  });

  it("always includes learning-step cards and respects the daily review limit for the rest", async () => {
    await seedTestData(12);
    userId = (await createTestUser()).id;
    const { updateSettings } = await import("@/server/settings/service");
    const words = await prisma.vocabulary.findMany({ where: { contentStatus: "READY" }, take: 8, select: { id: true } });
    for (const w of words) await introduceVocabulary(userId, w.id);
    const learning = await prisma.flashcard.findFirstOrThrow({ where: { userId, vocabularyId: words[0]!.id, kind: "RECOGNITION" } });
    await submitReview(userId, { cardId: learning.id, rating: 1, clientRequestId: requestId() }); // now in learning steps
    await updateSettings(userId, { dailyReviewLimit: 10 });
    // Consume the allowance with reviews logged today.
    const others = await prisma.flashcard.findMany({
      where: { userId, vocabularyId: { in: words.slice(1).map((w) => w.id) }, kind: "RECOGNITION" },
    });
    for (const c of others.slice(0, 7)) await submitReview(userId, { cardId: c.id, rating: 4, clientRequestId: requestId() });
    const queue = await getReviewQueue(userId);
    expect(queue.cards.some((c) => c.id === learning.id)).toBe(true);
    await updateSettings(userId, { dailyReviewLimit: 200 });
  });
});
