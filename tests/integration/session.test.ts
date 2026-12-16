import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { updateSettings } from "@/server/settings/service";
import { getSessionState, performItemAction, sessionControl, startDailySession, startPracticeSession } from "@/server/session/service";
import type { ItemPayload } from "@/server/session/types";
import { requestId, seedTestData } from "./helpers";

/** Answer the current item using the stored answer key; `wrong` answers objective items incorrectly. */
async function answerCurrent(sessionId: string, wrong = false) {
  const state = await getSessionState(sessionId);
  const current = state.current;
  if (!current) return false;
  const item = await prisma.learningSessionItem.findUniqueOrThrow({ where: { id: current.id } });
  const payload = item.payload as unknown as ItemPayload;
  if (payload.kind === "INTRODUCE") {
    await performItemAction(sessionId, item.id, { action: "complete" });
  } else if (payload.kind === "FLASHCARD") {
    await performItemAction(sessionId, item.id, { action: "review", rating: wrong ? 1 : 3, clientRequestId: requestId() });
  } else if (payload.kind === "REVIEW_BLOCK") {
    const block = (current as { reviewBlock?: { done: boolean; card?: { cardId: string } } }).reviewBlock!;
    if (block.done || !block.card) await performItemAction(sessionId, item.id, { action: "finish-block" });
    else
      await performItemAction(sessionId, item.id, { action: "review", rating: 3, cardId: block.card.cardId, clientRequestId: requestId() });
  } else {
    const p = payload.exercise.private;
    if (p.kind === "subjective") {
      if (item.optional) await performItemAction(sessionId, item.id, { action: "skip" });
      else await performItemAction(sessionId, item.id, { action: "self", correct: !wrong, clientRequestId: requestId() });
      return true;
    }
    const answer =
      p.kind === "choice"
        ? wrong
          ? (p.correctIndex + 1) % 4
          : p.correctIndex
        : p.kind === "text"
          ? wrong
            ? "zzzz"
            : p.accepted[0]
          : p.kind === "blanks"
            ? p.accepted.map((a) => (wrong ? "zzzz" : a[0]))
            : p.kind === "sentence"
              ? wrong
                ? "zzzz"
                : p.accepted[0]
              : p.pairs;
    await performItemAction(sessionId, item.id, { action: "answer", answer, clientRequestId: requestId() });
  }
  return true;
}

describe("daily learning session", () => {
  let sessionId: string;
  beforeAll(async () => {
    await seedTestData(20);
    await updateSettings({ dailyNewTarget: 5, newWordGroupSize: 5, dailyMinutes: 30 });
  });

  it("builds a guided session with the expected steps", async () => {
    const session = await startDailySession();
    sessionId = session.id;
    const state = await getSessionState(sessionId);
    const steps = state.steps.map((s) => s.step);
    expect(steps).toEqual(expect.arrayContaining(["NEW", "RETRIEVAL", "CONTEXT", "PRODUCTION"]));
    expect(state.current?.step).toBe("NEW");
  });

  it("resumes the same session (recovery after refresh)", async () => {
    const again = await startDailySession();
    expect(again.id).toBe(sessionId);
    const before = await getSessionState(sessionId);
    await answerCurrent(sessionId);
    const after = await getSessionState(sessionId);
    expect(after.session.doneItems).toBe(before.session.doneItems + 1);
  });

  it("supports pause and resume", async () => {
    await sessionControl(sessionId, { action: "pause", activeMs: 5000 });
    expect((await prisma.learningSession.findUniqueOrThrow({ where: { id: sessionId } })).status).toBe("PAUSED");
    await sessionControl(sessionId, { action: "resume" });
    expect((await prisma.learningSession.findUniqueOrThrow({ where: { id: sessionId } })).status).toBe("ACTIVE");
  });

  it("runs to completion, adds a mistake-review step for wrong answers, and summarises", async () => {
    let wrongOnce = false;
    let guard = 0;
    while (guard++ < 200) {
      const state = await getSessionState(sessionId);
      if (!state.current) break;
      const wrong = !wrongOnce && state.current.kind === "EXERCISE" && state.current.step === "RETRIEVAL";
      if (wrong) wrongOnce = true;
      await answerCurrent(sessionId, wrong);
    }
    const state = await getSessionState(sessionId);
    expect(state.finished).toBe(true);
    expect(state.steps.some((s) => s.step === "MISTAKES")).toBe(true);
    await sessionControl(sessionId, { action: "finish" });
    const done = await prisma.learningSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(done.status).toBe("COMPLETED");
    const summary = done.summary as { newWords: unknown[]; accuracy: number; xpEarned: number };
    expect(summary.newWords).toHaveLength(5);
    expect(summary.accuracy).toBeGreaterThan(0.5);
    expect(summary.xpEarned).toBeGreaterThan(0);
    expect(await prisma.userAchievement.findUnique({ where: { achievementKey: "first-session" } })).not.toBeNull();
  });

  it("does not award session XP twice", async () => {
    await sessionControl(sessionId, { action: "finish" });
    expect(await prisma.xpEvent.count({ where: { key: `session:${sessionId}` } })).toBe(1);
  });

  it("keeps practice history separate from FSRS scheduling", async () => {
    const cardsBefore = await prisma.flashcard.findMany({ orderBy: { id: "asc" } });
    const practice = await startPracticeSession({ types: ["MCQ_WORD", "FILL_BLANK"], source: "recent", count: 4 });
    for (let i = 0; i < 4; i++) await answerCurrent(practice.id);
    const cardsAfter = await prisma.flashcard.findMany({ orderBy: { id: "asc" } });
    expect(cardsAfter).toEqual(cardsBefore);
    expect(await prisma.exerciseAttempt.count({ where: { sessionId: practice.id } })).toBeGreaterThanOrEqual(4);
  });
});

describe("session robustness", () => {
  it("skips items of a word deleted during the session instead of getting stuck", async () => {
    await seedTestData(12);
    await updateSettings({ dailyNewTarget: 5, newWordGroupSize: 5 });
    const s = await startDailySession();
    const state = await getSessionState(s.id);
    const item = await prisma.learningSessionItem.findUniqueOrThrow({ where: { id: state.current!.id } });
    await prisma.vocabulary.delete({ where: { id: item.vocabularyId! } });
    const after = await getSessionState(s.id);
    expect(after.current?.id).not.toBe(item.id);
    expect(await prisma.learningSessionItem.count({ where: { sessionId: s.id, vocabularyId: item.vocabularyId, status: "PENDING" } })).toBe(
      0,
    );
  });

  it("records a duplicated exercise answer only once (no double XP)", async () => {
    await seedTestData(8);
    const words = await prisma.vocabulary.findMany({ where: { contentStatus: "READY" }, take: 4, select: { id: true } });
    const { introduceVocabulary } = await import("@/server/srs/review-service");
    for (const w of words) await introduceVocabulary(w.id);
    const practice = await startPracticeSession({ types: ["MCQ_WORD"], source: "recent", count: 2 });
    const state = await getSessionState(practice.id);
    const item = await prisma.learningSessionItem.findUniqueOrThrow({ where: { id: state.current!.id } });
    const p = (item.payload as unknown as ItemPayload & { kind: "EXERCISE" }).exercise.private as { correctIndex: number };
    await Promise.all([
      performItemAction(practice.id, item.id, { action: "answer", answer: p.correctIndex, clientRequestId: requestId("a") }),
      performItemAction(practice.id, item.id, { action: "answer", answer: p.correctIndex, clientRequestId: requestId("b") }),
    ]);
    expect(await prisma.exerciseAttempt.count({ where: { sessionItemId: item.id } })).toBe(1);
    expect(await prisma.xpEvent.count({ where: { key: { startsWith: `attempt:item:${item.id}` } } })).toBe(1);
  });
});
