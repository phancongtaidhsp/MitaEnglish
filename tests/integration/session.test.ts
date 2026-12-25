import { beforeAll, describe, expect, it } from "vitest";
import { GET as sessionGet, PATCH as sessionPatch } from "@/app/api/sessions/[id]/route";
import { GET as itemGet, POST as itemPost } from "@/app/api/sessions/[id]/items/[itemId]/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import { introduceVocabulary, markAsKnown } from "@/server/srs/review-service";
import { setFavorite, setHidden } from "@/server/vocabulary/repository";
import { prisma } from "@/server/db";
import { updateSettings } from "@/server/settings/service";
import { loadDistractorPool, loadTargets } from "@/server/practice/content";
import {
  buildSessionSummary,
  getResumableSession,
  getSessionState,
  performItemAction,
  pickNewWords,
  planDailySession,
  sessionControl,
  startDailySession,
  startPracticeSession,
  startWeakSession,
} from "@/server/session/service";
import type { ItemPayload } from "@/server/session/types";
import { answerCurrent, authedRequest, createTestUser, requestId, seedTestData, vocabId } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });

describe("daily learning session", () => {
  let sessionId: string;
  let user: TestUser;
  beforeAll(async () => {
    await seedTestData(20);
    user = await createTestUser();
    await updateSettings(user.id, { dailyNewTarget: 5, newWordGroupSize: 5 });
  });

  it("builds a guided session with the expected steps", async () => {
    const session = await startDailySession(user);
    sessionId = session.id;
    const state = await getSessionState(user.id, sessionId);
    const steps = state.steps.map((s) => s.step);
    expect(steps).toEqual(expect.arrayContaining(["NEW", "RETRIEVAL", "CONTEXT", "PRODUCTION"]));
    expect(state.current?.step).toBe("NEW");
  });

  it("resumes the same session (recovery after refresh)", async () => {
    const again = await startDailySession(user);
    expect(again.id).toBe(sessionId);
    const before = await getSessionState(user.id, sessionId);
    await answerCurrent(user.id, sessionId);
    const after = await getSessionState(user.id, sessionId);
    expect(after.session.doneItems).toBe(before.session.doneItems + 1);
  });

  it("supports pause and resume", async () => {
    await sessionControl(user.id, sessionId, { action: "pause" });
    expect((await prisma.learningSession.findUniqueOrThrow({ where: { id: sessionId } })).status).toBe("PAUSED");
    await sessionControl(user.id, sessionId, { action: "resume" });
    expect((await prisma.learningSession.findUniqueOrThrow({ where: { id: sessionId } })).status).toBe("ACTIVE");
  });

  it("runs to completion, adds a mistake-review step for wrong answers, and summarises", async () => {
    let wrongOnce = false;
    let guard = 0;
    while (guard++ < 200) {
      const state = await getSessionState(user.id, sessionId);
      if (!state.current) break;
      const wrong = !wrongOnce && state.current.kind === "EXERCISE" && state.current.step === "RETRIEVAL";
      if (wrong) wrongOnce = true;
      await answerCurrent(user.id, sessionId, wrong);
    }
    const state = await getSessionState(user.id, sessionId);
    expect(state.finished).toBe(true);
    expect(state.steps.some((s) => s.step === "MISTAKES")).toBe(true);
    await sessionControl(user.id, sessionId, { action: "finish" });
    const done = await prisma.learningSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(done.status).toBe("COMPLETED");
    const summary = done.summary as { newWords: unknown[]; accuracy: number; xpEarned: number };
    expect(summary.newWords).toHaveLength(5);
    expect(summary.accuracy).toBeGreaterThan(0.5);
    expect(summary.xpEarned).toBeGreaterThan(0);
    expect(
      await prisma.userAchievement.findUnique({ where: { userId_achievementKey: { userId: user.id, achievementKey: "first-session" } } }),
    ).not.toBeNull();
  });

  it("does not award session XP twice", async () => {
    await sessionControl(user.id, sessionId, { action: "finish" });
    expect(await prisma.xpEvent.count({ where: { userId: user.id, key: `session:${sessionId}` } })).toBe(1);
  });

  it("keeps practice history separate from FSRS scheduling", async () => {
    const cardsBefore = await prisma.flashcard.findMany({ orderBy: { id: "asc" } });
    const practice = await startPracticeSession(user, { types: ["MCQ_WORD", "FILL_BLANK"], source: "recent", count: 4 });
    for (let i = 0; i < 4; i++) await answerCurrent(user.id, practice.id);
    const cardsAfter = await prisma.flashcard.findMany({ orderBy: { id: "asc" } });
    expect(cardsAfter).toEqual(cardsBefore);
    expect(await prisma.exerciseAttempt.count({ where: { sessionId: practice.id } })).toBeGreaterThanOrEqual(4);
  });
});

describe("session robustness", () => {
  it("skips items of a word deleted during the session instead of getting stuck", async () => {
    await seedTestData(12);
    const user = await createTestUser();
    await updateSettings(user.id, { dailyNewTarget: 5, newWordGroupSize: 5 });
    const s = await startDailySession(user);
    const state = await getSessionState(user.id, s.id);
    const item = await prisma.learningSessionItem.findUniqueOrThrow({ where: { id: state.current!.id } });
    await prisma.vocabulary.delete({ where: { id: item.vocabularyId! } });
    const after = await getSessionState(user.id, s.id);
    expect(after.current?.id).not.toBe(item.id);
    expect(await prisma.learningSessionItem.count({ where: { sessionId: s.id, vocabularyId: item.vocabularyId, status: "PENDING" } })).toBe(
      0,
    );
  });

  it("records a duplicated exercise answer only once (no double XP)", async () => {
    await seedTestData(8);
    const user = await createTestUser();
    const words = await prisma.vocabulary.findMany({ where: { contentStatus: "READY" }, take: 4, select: { id: true } });
    for (const w of words) await introduceVocabulary(user.id, w.id);
    const practice = await startPracticeSession(user, { types: ["MCQ_WORD"], source: "recent", count: 2 });
    const state = await getSessionState(user.id, practice.id);
    const item = await prisma.learningSessionItem.findUniqueOrThrow({ where: { id: state.current!.id } });
    const p = (item.payload as unknown as ItemPayload & { kind: "EXERCISE" }).exercise.private as { correctIndex: number };
    await Promise.all([
      performItemAction(user.id, practice.id, item.id, { action: "answer", answer: p.correctIndex, clientRequestId: requestId("a") }),
      performItemAction(user.id, practice.id, item.id, { action: "answer", answer: p.correctIndex, clientRequestId: requestId("b") }),
    ]);
    expect(await prisma.exerciseAttempt.count({ where: { sessionItemId: item.id } })).toBe(1);
    expect(await prisma.xpEvent.count({ where: { userId: user.id, key: { startsWith: `attempt:item:${item.id}` } } })).toBe(1);
  });
});

describe("sessions are private to their owner", () => {
  let alice: TestUser;
  let bob: TestUser;
  let sessionId: string;

  beforeAll(async () => {
    await seedTestData(14);
    alice = await createTestUser({ email: "alice-sessions@example.com" });
    bob = await createTestUser({ email: "bob-sessions@example.com" });
    await updateSettings(alice.id, { dailyNewTarget: 4, newWordGroupSize: 4 });
    sessionId = (await startDailySession(alice)).id;
  });

  const snapshot = async () => ({
    session: await prisma.learningSession.findUniqueOrThrow({ where: { id: sessionId } }),
    items: await prisma.learningSessionItem.findMany({
      where: { sessionId },
      orderBy: { order: "asc" },
      select: { id: true, status: true, result: true },
    }),
    attempts: await prisma.exerciseAttempt.count(),
    xp: await prisma.xpEvent.count(),
  });

  it("answers 404 when another user reads or acts on a session and item", async () => {
    const itemId = (await prisma.learningSessionItem.findFirstOrThrow({ where: { sessionId }, orderBy: { order: "asc" } })).id;
    const before = await snapshot();
    await expect(getSessionState(bob.id, sessionId)).rejects.toMatchObject({ status: 404 });
    await expect(performItemAction(bob.id, sessionId, itemId, { action: "complete" })).rejects.toMatchObject({ status: 404 });
    await expect(sessionControl(bob.id, sessionId, { action: "abandon" })).rejects.toMatchObject({ status: 404 });
    await expect(buildSessionSummary(bob.id, sessionId)).rejects.toMatchObject({ status: 404 });

    const get = await sessionGet(authedRequest(bob, "GET", `/api/sessions/${sessionId}`), ctx({ id: sessionId }));
    expect(get.status).toBe(404);
    const patch = await sessionPatch(
      authedRequest(bob, "PATCH", `/api/sessions/${sessionId}`, { action: "abandon" }),
      ctx({ id: sessionId }),
    );
    expect(patch.status).toBe(404);
    const post = await itemPost(
      authedRequest(bob, "POST", `/api/sessions/${sessionId}/items/${itemId}`, { action: "complete" }),
      ctx({ id: sessionId, itemId }),
    );
    expect(post.status).toBe(404);
    expect(await snapshot()).toEqual(before);
    // The owner still sees it, and it is the only resumable session for her.
    expect((await getSessionState(alice.id, sessionId)).session.status).toBe("ACTIVE");
    expect((await getResumableSession(alice.id))?.id).toBe(sessionId);
    expect(await getResumableSession(bob.id)).toBeNull();
  });

  it("gives each user their own daily session on the same day", async () => {
    const bobs = await startDailySession(bob);
    expect(bobs.id).not.toBe(sessionId);
    expect((await getResumableSession(bob.id))?.id).toBe(bobs.id);
    const res = await sessionsPost(authedRequest(bob, "POST", "/api/sessions", { type: "DAILY" }), ctx({}));
    expect((await res.json()).id).toBe(bobs.id);
    // Playing Bob's session changes nothing of Alice's.
    const before = await snapshot();
    while ((await getSessionState(bob.id, bobs.id)).current) await answerCurrent(bob.id, bobs.id);
    expect(await prisma.learningSessionItem.count({ where: { sessionId, status: { not: "PENDING" } } })).toBe(
      before.items.filter((i) => i.status !== "PENDING").length,
    );
    expect(await prisma.flashcard.count({ where: { userId: alice.id } })).toBe(0);
  });
});

describe("new-word selection is per user", () => {
  let alice: TestUser;
  let bob: TestUser;
  let admin: TestUser;

  beforeAll(async () => {
    await seedTestData(14);
    alice = await createTestUser({ email: "alice-picks@example.com" });
    bob = await createTestUser({ email: "bob-picks@example.com" });
    admin = await createTestUser({ email: "admin-picks@example.com", role: "ADMIN" });
  });

  it("never introduces another user's private words", async () => {
    const mine = await prisma.vocabulary.findMany({
      where: { contentStatus: "READY" },
      take: 4,
      orderBy: { headword: "asc" },
      select: { id: true },
    });
    for (const w of mine) await prisma.vocabulary.update({ where: { id: w.id }, data: { ownerId: bob.id, ownerScope: bob.id } });
    const privateIds = new Set(mine.map((w) => w.id));
    try {
      await updateSettings(alice.id, { dailyNewTarget: 10, newWordGroupSize: 5 });
      const session = await startDailySession(alice);
      const items = await prisma.learningSessionItem.findMany({ where: { sessionId: session.id, vocabularyId: { not: null } } });
      expect(items.length).toBeGreaterThan(0);
      expect(items.filter((i) => privateIds.has(i.vocabularyId!))).toEqual([]);
      expect((await pickNewWords(alice, 50)).some((id) => privateIds.has(id))).toBe(false);
      // The owner does get them.
      expect((await pickNewWords(bob, 50)).filter((id) => privateIds.has(id))).toHaveLength(4);
      // Exercise distractors never leak them either.
      const pool = await loadDistractorPool(alice);
      expect(pool.filter((p) => privateIds.has(p.id))).toEqual([]);
      expect((await loadDistractorPool(bob)).filter((p) => privateIds.has(p.id))).toHaveLength(4);
      expect(await loadTargets(alice, [...privateIds])).toEqual([]);
      expect(await loadTargets(bob, [...privateIds])).toHaveLength(4);
    } finally {
      for (const w of mine) await prisma.vocabulary.update({ where: { id: w.id }, data: { ownerId: null, ownerScope: "shared" } });
    }
  });

  it("disabling a category for Alice does not change Bob's picks", async () => {
    const withCategory = await prisma.vocabulary.findMany({
      where: { contentStatus: "READY", categoryKey: { not: null } },
      select: { id: true, categoryKey: true },
    });
    const key = withCategory[0]!.categoryKey!;
    const inCategory = new Set(withCategory.filter((w) => w.categoryKey === key).map((w) => w.id));
    const bobBefore = await pickNewWords(bob, 100);
    expect(bobBefore.some((id) => inCategory.has(id))).toBe(true);

    await prisma.userCategoryPref.create({ data: { userId: alice.id, categoryKey: key, enabled: false } });
    expect((await pickNewWords(alice, 100)).some((id) => inCategory.has(id))).toBe(false);
    expect(await pickNewWords(bob, 100)).toEqual(bobBefore);

    // A personal "enabled" wins over the system default (category disabled for everyone).
    await prisma.userCategoryPref.update({
      where: { userId_categoryKey: { userId: alice.id, categoryKey: key } },
      data: { enabled: null },
    });
    await prisma.roadmapCategory.update({ where: { key }, data: { enabled: false } });
    try {
      expect((await pickNewWords(alice, 100)).some((id) => inCategory.has(id))).toBe(false);
      await prisma.userCategoryPref.update({
        where: { userId_categoryKey: { userId: alice.id, categoryKey: key } },
        data: { enabled: true },
      });
      expect((await pickNewWords(alice, 100)).some((id) => inCategory.has(id))).toBe(true);
      expect((await pickNewWords(bob, 100)).some((id) => inCategory.has(id))).toBe(false);
    } finally {
      await prisma.roadmapCategory.update({ where: { key }, data: { enabled: true } });
      await prisma.userCategoryPref.deleteMany({ where: { userId: alice.id } });
    }
  });

  it("skips words the user introduced, knows or hid, and archived shared words, but only for that user", async () => {
    const words = await prisma.vocabulary.findMany({
      where: { contentStatus: "READY" },
      take: 6,
      orderBy: { headword: "asc" },
      select: { id: true },
    });
    const [introduced, known, hidden, archived] = words.map((w) => w.id) as [string, string, string, string];
    await introduceVocabulary(alice.id, introduced);
    await markAsKnown(alice.id, known);
    await setHidden(alice.id, hidden, true);
    await prisma.vocabulary.update({ where: { id: archived }, data: { contentStatus: "ARCHIVED", archivedAt: new Date() } });
    try {
      for (const actor of [alice, admin]) {
        const picks = await pickNewWords(actor, 100);
        expect(picks).not.toContain(archived);
      }
      const alicePicks = await pickNewWords(alice, 100);
      for (const id of [introduced, known, hidden]) expect(alicePicks).not.toContain(id);
      const bobPicks = await pickNewWords(bob, 100);
      for (const id of [introduced, known, hidden]) expect(bobPicks).toContain(id);
      expect((await planDailySession(alice.id)).newCount).toBeLessThanOrEqual(alicePicks.length);
    } finally {
      await prisma.vocabulary.update({ where: { id: archived }, data: { contentStatus: "READY", archivedAt: null } });
    }
  });

  it("queued words come first, per user", async () => {
    const [w] = await prisma.vocabulary.findMany({
      where: { contentStatus: "READY" },
      orderBy: { headword: "desc" },
      take: 1,
      select: { id: true },
    });
    await prisma.vocabularyProgress.upsert({
      where: { userId_vocabularyId: { userId: bob.id, vocabularyId: w!.id } },
      create: { userId: bob.id, vocabularyId: w!.id, weakReasons: [], queuedAt: new Date() },
      update: { queuedAt: new Date() },
    });
    expect((await pickNewWords(bob, 3))[0]).toBe(w!.id);
    expect((await pickNewWords(alice, 3))[0]).not.toBe(w!.id);
  });
});

describe("practice sources read the user's own progress", () => {
  let alice: TestUser;
  let bob: TestUser;
  let w1: string;
  let w2: string;

  beforeAll(async () => {
    await seedTestData(8);
    alice = await createTestUser({ email: "alice-practice@example.com" });
    bob = await createTestUser({ email: "bob-practice@example.com" });
    w1 = await vocabId("mitigate");
    w2 = (await prisma.vocabulary.findFirstOrThrow({ where: { id: { not: w1 }, contentStatus: "READY" } })).id;
  });

  const vocabIdsOf = async (sessionId: string) => [
    ...new Set(
      (await prisma.learningSessionItem.findMany({ where: { sessionId, vocabularyId: { not: null } } })).map((i) => i.vocabularyId!),
    ),
  ];

  it("the favorites source uses only the caller's favourites", async () => {
    await setFavorite(alice.id, w1, true);
    await setFavorite(bob.id, w2, true);
    const a = await startPracticeSession(alice, { types: ["MCQ_WORD"], source: "favorites", count: 4 });
    expect(await vocabIdsOf(a.id)).toEqual([w1]);
    const b = await startPracticeSession(bob, { types: ["MCQ_WORD"], source: "favorites", count: 4 });
    expect(await vocabIdsOf(b.id)).toEqual([w2]);
    const carol = await createTestUser({ email: "carol-practice@example.com" });
    await expect(startPracticeSession(carol, { types: ["MCQ_WORD"], source: "favorites" })).rejects.toMatchObject({
      code: "NOTHING_TO_STUDY",
    });
  });

  it("weak words and recent words are the caller's own", async () => {
    await introduceVocabulary(alice.id, w1);
    await prisma.vocabularyProgress.update({
      where: { userId_vocabularyId: { userId: alice.id, vocabularyId: w1 } },
      data: { isWeak: true, weakScore: 5, weakReasons: ["LOW_ACCURACY"] },
    });
    const weak = await startWeakSession(alice);
    expect(await vocabIdsOf(weak.id)).toEqual([w1]);
    await expect(startWeakSession(bob)).rejects.toMatchObject({ code: "NOTHING_TO_STUDY" });
    await expect(startPracticeSession(bob, { types: ["MCQ_WORD"], source: "weak" })).rejects.toMatchObject({ code: "NOTHING_TO_STUDY" });
    await expect(startPracticeSession(bob, { types: ["MCQ_WORD"], source: "recent" })).rejects.toMatchObject({ code: "NOTHING_TO_STUDY" });
    // Selecting another user's private word by id finds nothing.
    await prisma.vocabulary.update({ where: { id: w2 }, data: { ownerId: bob.id, ownerScope: bob.id } });
    try {
      await expect(startPracticeSession(alice, { types: ["MCQ_WORD"], source: "selected", vocabularyIds: [w2] })).rejects.toMatchObject({
        code: "NOTHING_TO_STUDY",
      });
      const own = await startPracticeSession(bob, { types: ["MCQ_WORD"], source: "selected", vocabularyIds: [w2], count: 2 });
      expect(await vocabIdsOf(own.id)).toEqual([w2]);
    } finally {
      await prisma.vocabulary.update({ where: { id: w2 }, data: { ownerId: null, ownerScope: "shared" } });
    }
  });

  it("attempt XP and progress of two users on one word stay separate", async () => {
    await introduceVocabulary(alice.id, w1);
    await introduceVocabulary(bob.id, w1);
    for (const u of [alice, bob]) {
      const p = await startPracticeSession(u, { types: ["MCQ_WORD"], source: "recent", count: 2 });
      await answerCurrent(u.id, p.id);
    }
    expect(await prisma.exerciseAttempt.count({ where: { userId: alice.id } })).toBe(1);
    expect(await prisma.exerciseAttempt.count({ where: { userId: bob.id } })).toBe(1);
    expect(await prisma.xpEvent.count({ where: { userId: alice.id, key: { startsWith: "attempt:" } } })).toBe(1);
    expect(await prisma.xpEvent.count({ where: { userId: bob.id, key: { startsWith: "attempt:" } } })).toBe(1);
  });
});

describe("daily plan is chosen by number of words", () => {
  it("gives the full new-word target, minus words learned today, whatever the time it takes", async () => {
    await seedTestData(30);
    const user = await createTestUser();
    // 20 new words take ~50 minutes: the old time-based planner cut this to 11 for a 30-minute day.
    await updateSettings(user.id, { dailyNewTarget: 20, newWordGroupSize: 5 });
    const plan = await planDailySession(user.id);
    expect(plan.newCount).toBe(20);
    expect(plan.notes).toEqual([]);
    await introduceVocabulary(user.id, await vocabId("mitigate"));
    expect((await planDailySession(user.id)).newCount).toBe(19);
  });
});

describe("back and restart", () => {
  let user: TestUser;
  beforeAll(async () => {
    await seedTestData(20);
    user = await createTestUser();
    await updateSettings(user.id, { dailyNewTarget: 5, newWordGroupSize: 5 });
  });

  const step = async (id: string) => (await getSessionState(user.id, id)).current?.step;
  const patch = (id: string, action: string) => sessionPatch(authedRequest(user, "PATCH", `/api/sessions/${id}`, { action }), ctx({ id }));
  const look = (id: string, itemId: string, reviewLogId?: string, who: TestUser = user) =>
    itemGet(
      authedRequest(who, "GET", `/api/sessions/${id}/items/${itemId}${reviewLogId ? `?review=${reviewLogId}` : ""}`),
      ctx({ id, itemId }),
    );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- shape checked by the assertions
  const body = async (res: Response): Promise<any> => {
    expect(res.status).toBe(200);
    return res.json();
  };

  it("looks back at passed screens without changing the session or the schedule", async () => {
    const { id } = await startDailySession(user);
    expect((await getSessionState(user.id, id)).passed).toEqual([]);
    while ((await step(id)) !== "RETRIEVAL") await answerCurrent(user.id, id);
    // Pass a recall flashcard and an exercise.
    const seen = new Map<string, string>();
    while (!seen.has("EXERCISE") || !seen.has("FLASHCARD")) {
      const current = (await getSessionState(user.id, id)).current!;
      seen.set(current.kind, current.id);
      await answerCurrent(user.id, id);
    }
    const before = await getSessionState(user.id, id);
    expect(before.passed).toHaveLength(before.session.doneItems);

    const intro = await body(await look(id, before.passed[0]!.itemId));
    expect(intro.vocabulary).toBeTruthy();
    const card = await body(await look(id, seen.get("FLASHCARD")!));
    expect(card.flashcard.answer.headword).toBeTruthy();
    expect(card.rating).toBeGreaterThan(0);
    const exercise = await body(await look(id, seen.get("EXERCISE")!));
    expect(exercise.feedback.correct).toBe(true);
    expect(exercise.answer).not.toBeNull();
    // The screen still open is not readable: that would give the answer away.
    expect((await look(id, before.current!.id)).status).toBe(404);

    expect(await getSessionState(user.id, id)).toEqual(before);
    // "Back" no longer rewinds the session on the server.
    expect((await patch(id, "back")).status).toBe(422);
  });

  it("looks back at each rated card of a review block, until the session is restarted", async () => {
    const learner = await createTestUser();
    await updateSettings(learner.id, { dailyNewTarget: 1, newWordGroupSize: 5 });
    for (const v of await prisma.vocabulary.findMany({ where: { contentStatus: "READY" }, take: 2 }))
      await introduceVocabulary(learner.id, v.id);
    await prisma.flashcard.updateMany({
      where: { userId: learner.id },
      data: {
        state: 2,
        reps: 3,
        stability: 5,
        difficulty: 5,
        due: new Date(Date.now() - 86_400_000),
        lastReview: new Date(Date.now() - 6 * 86_400_000),
      },
    });
    const { id } = await startDailySession(learner);
    for (let i = 0; i < 50 && (await getSessionState(learner.id, id)).current?.kind !== "REVIEW_BLOCK"; i++)
      await answerCurrent(learner.id, id);
    const start = (await getSessionState(learner.id, id)).passed.length;
    await answerCurrent(learner.id, id);
    const { passed } = await getSessionState(learner.id, id);
    expect(passed).toHaveLength(start + 1);
    const last = passed.at(-1)!;
    expect(last.reviewLogId).toBeTruthy();
    const screen = await body(await look(id, last.itemId, last.reviewLogId, learner));
    expect(screen.flashcard.answer.headword).toBeTruthy();
    expect(screen.rating).toBeGreaterThan(0);
    expect((await look(id, last.itemId, undefined, learner)).status).toBe(404);

    const res = await sessionPatch(authedRequest(learner, "PATCH", `/api/sessions/${id}`, { action: "restart" }), ctx({ id }));
    expect(res.status).toBe(200);
    expect((await getSessionState(learner.id, id)).passed).toEqual([]);
  });

  it("restarts a completed session without counting it twice", async () => {
    const { id } = await startDailySession(user, { extra: true });
    for (let i = 0; i < 300 && (await answerCurrent(user.id, id)); i++);
    await sessionControl(user.id, id, { action: "finish" });
    const key = (await prisma.dailyProgress.findFirstOrThrow({ where: { userId: user.id } })).dayKey;
    const completed = async () =>
      (await prisma.dailyProgress.findUniqueOrThrow({ where: { userId_dayKey: { userId: user.id, dayKey: key } } })).sessionsCompleted;
    const before = await completed();
    const reviews = () => prisma.reviewLog.count({ where: { userId: user.id, sessionId: id } });
    const reviewsBefore = await reviews();
    expect((await getSessionState(user.id, id)).canRestart).toBe(true);

    expect((await patch(id, "restart")).status).toBe(200);
    const state = await getSessionState(user.id, id);
    expect(state.session.status).toBe("ACTIVE");
    expect(state.session.doneItems).toBe(0);
    expect(state.summary).toBeNull();
    expect(state.steps.some((s) => s.step === "MISTAKES")).toBe(false);

    for (let i = 0; i < 300 && (await answerCurrent(user.id, id)); i++);
    await sessionControl(user.id, id, { action: "finish" });
    expect((await prisma.learningSession.findUniqueOrThrow({ where: { id } })).status).toBe("COMPLETED");
    expect(await completed()).toBe(before);
    expect(await reviews()).toBe(reviewsBefore);
  });

  it("hides another user's session", async () => {
    const { id } = await startDailySession(user, { extra: true });
    const other = await createTestUser();
    const res = await sessionPatch(authedRequest(other, "PATCH", `/api/sessions/${id}`, { action: "restart" }), ctx({ id }));
    expect(res.status).toBe(404);
  });
});

describe("large libraries", () => {
  // Prisma loads relations with `IN (…parent ids)`; with SQLite's old 999-parameter default, starting
  // any session failed once the library passed 999 entries (src/server/db-factory.ts).
  it("starts daily and extra sessions with more than 999 entries", async () => {
    await seedTestData(1050);
    expect(await prisma.vocabulary.count({ where: { contentStatus: "READY" } })).toBeGreaterThan(999);
    const user = await createTestUser();
    expect((await loadDistractorPool(user)).length).toBeGreaterThan(999);
    const daily = await startDailySession(user);
    const extra = await startDailySession(user, { extra: true });
    expect(extra.id).not.toBe(daily.id);
    expect((await getSessionState(user.id, extra.id)).current).not.toBeNull();
  }, 300_000);
});
