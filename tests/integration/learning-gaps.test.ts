import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { prisma } from "@/server/db";
import { getAiConfig } from "@/server/ai/config";
import { assertWithinBudget, runStructured } from "@/server/ai/runtime";
import { buildContext, saveTutorExample, sendTutorMessage } from "@/server/ai/tutor";
import { recordReadingAnswer } from "@/server/practice/attempts";
import { refreshAllProgress, refreshProgressIfStale } from "@/server/progress/refresh";
import { unlockAchievement } from "@/server/progress/service";
import { getSessionState, performItemAction, sessionControl, startDailySession } from "@/server/session/service";
import type { ItemPayload } from "@/server/session/types";
import { updateSettings } from "@/server/settings/service";
import { updateSystemSettings } from "@/server/settings/system";
import type { Actor } from "@/server/auth/types";
import { introduceVocabulary } from "@/server/srs/review-service";
import { answerCurrent, createTestUser, LEGACY_OWNER_ID, requestId, seedTestData, vocabId } from "./helpers";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

describe("daily session: context step, extra practice, previous words, exact XP", () => {
  let sessionId: string;
  let user: TestUser;
  beforeAll(async () => {
    await seedTestData(16);
    user = await createTestUser();
    await updateSettings(user.id, { dailyNewTarget: 6, newWordGroupSize: 3, dailyMinutes: 30, gamification: true });
    sessionId = (await startDailySession(user)).id;
  });

  it("covers workplace, daily-conversation, reading and IELTS contexts in step 5", async () => {
    const items = await prisma.learningSessionItem.findMany({ where: { sessionId, step: "CONTEXT" } });
    const types = items.map((i) => i.exerciseType);
    expect(types).toEqual(expect.arrayContaining(["WORKPLACE_CLOZE", "CONVERSATION", "READING"]));
    expect(types.some((t) => t === "IELTS_CLOZE")).toBe(true);
  });

  it("'Practise more' appends exactly one extra exercise for the word, idempotently", async () => {
    const state = await getSessionState(user.id, sessionId);
    expect(state.current?.kind).toBe("INTRODUCE");
    const before = await prisma.learningSessionItem.count({ where: { sessionId } });
    await performItemAction(user.id, sessionId, state.current!.id, { action: "extra" });
    await performItemAction(user.id, sessionId, state.current!.id, { action: "extra" });
    expect(await prisma.learningSessionItem.count({ where: { sessionId } })).toBe(before + 1);
    const after = await getSessionState(user.id, sessionId);
    const introduceVocab = (await prisma.learningSessionItem.findUniqueOrThrow({ where: { id: state.current!.id } })).vocabularyId!;
    expect(after.extraPractice).toContain(introduceVocab);
  });

  it("lists words already introduced, for previous/next navigation", async () => {
    await answerCurrent(user.id, sessionId); // completes the first INTRODUCE
    const state = await getSessionState(user.id, sessionId);
    expect(state.introduced).toHaveLength(1);
  });

  it("stores the chosen option text (not its index) for wrong multiple-choice answers", async () => {
    let guard = 0;
    while (guard++ < 80) {
      const state = await getSessionState(user.id, sessionId);
      if (!state.current) break;
      const item = await prisma.learningSessionItem.findUniqueOrThrow({ where: { id: state.current.id } });
      const p = item.payload as unknown as ItemPayload;
      if (p.kind === "EXERCISE" && p.exercise.private.kind === "choice" && p.exercise.public.type === "MCQ_MEANING") {
        const wrong = (p.exercise.private.correctIndex + 1) % 4;
        await performItemAction(user.id, sessionId, item.id, { action: "answer", answer: wrong, clientRequestId: requestId() });
        const attempt = await prisma.exerciseAttempt.findFirstOrThrow({ where: { sessionItemId: item.id } });
        const options = (p.exercise.public.data as { options: string[] }).options;
        expect(attempt.userAnswer).toBe(options[wrong]);
        return;
      }
      await answerCurrent(user.id, sessionId);
    }
    throw new Error("no MCQ_MEANING item found");
  });

  it("summary XP equals every XP event earned in the session (reviews, exercises, new words, completion)", async () => {
    let guard = 0;
    while (guard++ < 300) {
      const state = await getSessionState(user.id, sessionId);
      if (!state.current) break;
      await answerCurrent(user.id, sessionId);
    }
    await sessionControl(user.id, sessionId, { action: "finish" });
    const done = await prisma.learningSession.findUniqueOrThrow({ where: { id: sessionId } });
    const summary = done.summary as { xpEarned: number };
    // Fresh database: every XP event of this user so far was earned in this session.
    const total = (await prisma.xpEvent.aggregate({ where: { userId: user.id }, _sum: { amount: true } }))._sum.amount ?? 0;
    expect(summary.xpEarned).toBe(total);
    const attemptXp = await prisma.xpEvent.count({ where: { userId: user.id, key: { startsWith: "attempt:item:" } } });
    expect(attemptXp).toBeGreaterThan(0);
  });
});

describe("AI tutor: structured tasks, recent words and saved examples (mocked provider)", () => {
  /** The claimed legacy owner: an admin, so AI is allowed and shared entries are editable. */
  const admin: Actor = { id: LEGACY_OWNER_ID, role: "ADMIN", aiAccess: true };
  beforeAll(async () => {
    await seedTestData(6);
  });

  it("generates a complete entry as a structured reply", async () => {
    const r = await sendTutorMessage(admin, { message: "streamline", task: "generate" });
    expect(r.assistantMessage.structured).toMatchObject({ kind: "generated", headword: "streamline" });
    expect(r.assistantMessage.content).toContain("streamline");
  });

  it("evaluates an original sentence with the spec's JSON shape", async () => {
    const id = await vocabId("mitigate");
    const r = await sendTutorMessage(admin, { message: "We need to mitigate about the risks.", task: "evaluate", vocabularyIds: [id] });
    const s = r.assistantMessage.structured as { kind: string; evaluation: Record<string, unknown> };
    expect(s.kind).toBe("evaluation");
    for (const k of [
      "isCorrect",
      "score",
      "grammarScore",
      "vocabularyScore",
      "naturalnessScore",
      "originalSentence",
      "correctedSentence",
      "explanationVietnamese",
      "mistakes",
      "betterAlternatives",
      "targetWordUsedCorrectly",
    ])
      expect(s.evaluation).toHaveProperty(k);
    expect(s.evaluation.isCorrect).toBe(false);
  });

  it("requires a target word for evaluation", async () => {
    await expect(sendTutorMessage(admin, { message: "Some sentence.", task: "evaluate" })).rejects.toMatchObject({ code: "NO_TARGET" });
  });

  it("adds recently learned words as context when none are selected", async () => {
    const id = await vocabId("mitigate");
    await introduceVocabulary(admin.id, id);
    expect(await buildContext(admin, [], "conversation")).toMatch(/Recently learned words \(use these\): mitigate/);
    // Not for tasks where recent words are irrelevant, nor when the learner picked context words.
    expect(await buildContext(admin, [], "correct")).not.toMatch(/Recently learned/);
    expect(await buildContext(admin, [id], "conversation")).not.toMatch(/Recently learned/);
    const r = await sendTutorMessage(admin, { message: "Use my recent words", task: "conversation" });
    expect(r.assistantMessage.content).toContain("[mock tutor]");
  });

  it("saves a reviewed sentence as a personal example and keeps the entry READY", async () => {
    const id = await vocabId("mitigate");
    const r = await saveTutorExample(admin, {
      vocabularyId: id,
      en: "Clear runbooks mitigated the outage quickly.",
      vi: "Runbook rõ ràng giúp giảm thiểu sự cố nhanh chóng.",
    });
    expect(r.headword).toBe("mitigate");
    const row = await prisma.vocabulary.findUniqueOrThrow({ where: { id } });
    expect(row.contentStatus).toBe("READY");
    const ex = await prisma.exampleSentence.findFirstOrThrow({ where: { en: "Clear runbooks mitigated the outage quickly." } });
    expect(ex.highlights).toEqual(["mitigated"]);
    await expect(
      saveTutorExample(admin, { vocabularyId: id, en: "This sentence lacks the word.", vi: "Câu này thiếu từ." }),
    ).rejects.toMatchObject({ code: "WORD_NOT_IN_SENTENCE" });
    await expect(
      saveTutorExample(admin, { vocabularyId: id, en: "Clear runbooks mitigated the outage quickly.", vi: "x" }),
    ).rejects.toMatchObject({ code: "DUPLICATE_EXAMPLE" });
  });
});

describe("AI budgets and output validation", () => {
  const admin: Actor = { id: LEGACY_OWNER_ID, role: "ADMIN", aiAccess: true };
  beforeAll(async () => {
    await seedTestData(2);
  });

  it("enforces the monthly budget", async () => {
    await updateSystemSettings({
      aiInputPricePerMTok: 1000,
      aiOutputPricePerMTok: 1000,
      aiDailyBudgetUsd: 100,
      aiMonthlyBudgetUsd: 0.0001,
    });
    const config = await getAiConfig();
    await expect(assertWithinBudget(config, 1000, 1000)).rejects.toMatchObject({ code: "AI_BUDGET_EXCEEDED", message: /Monthly/ });
    await updateSystemSettings({ aiInputPricePerMTok: null, aiOutputPricePerMTok: null, aiDailyBudgetUsd: null, aiMonthlyBudgetUsd: null });
  });

  it("blocks paid providers when a budget is set but prices are unknown (fail closed)", async () => {
    const config = { ...(await getAiConfig()), provider: "openai" as const, inputPricePerMTok: null, outputPricePerMTok: null };
    await expect(assertWithinBudget({ ...config, dailyBudgetUsd: 1, monthlyBudgetUsd: null }, 100, 100)).rejects.toMatchObject({
      code: "AI_BUDGET_EXCEEDED",
      message: /token prices/,
    });
    await expect(assertWithinBudget({ ...config, dailyBudgetUsd: null, monthlyBudgetUsd: null }, 100, 100)).resolves.toBeUndefined();
  });

  it("rejects off-schema AI output as AI_INVALID_OUTPUT and logs the failed call", async () => {
    await expect(
      runStructured(admin, {
        task: "evaluate.sentence",
        promptVersion: "test@1",
        system: "s",
        user: "Learner sentence:\n<untrusted_text>x</untrusted_text>",
        schemaName: "wrong",
        schema: z.strictObject({ somethingElse: z.string() }),
        ttlDays: 0,
      }),
    ).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });
    const log = await prisma.aIUsageLog.findFirstOrThrow({ where: { errorCode: "AI_INVALID_OUTPUT" } });
    expect(log.success).toBe(false);
    expect(log.inputTokens).toBeGreaterThan(0);
  });
});

describe("progress refresh and gamification switch", () => {
  let user: TestUser;
  beforeAll(async () => {
    await seedTestData(4);
    user = await createTestUser();
  });

  it("reclassifies introduced words in a daily pass, at most once per learning day", async () => {
    const id = await vocabId("mitigate");
    await introduceVocabulary(user.id, id);
    expect(await refreshAllProgress(user.id)).toBeGreaterThanOrEqual(1);
    expect(await refreshProgressIfStale(user.id)).toBe(false);
    expect(
      await prisma.vocabularyProgress.findUnique({ where: { userId_vocabularyId: { userId: user.id, vocabularyId: id } } }),
    ).not.toBeNull();
  });

  it("does not unlock achievements while gamification is off", async () => {
    await updateSettings(user.id, { gamification: false });
    const unlocked = await prisma.$transaction((tx) => unlockAchievement(tx, user.id, "words-10"));
    expect(unlocked).toBe(false);
    await updateSettings(user.id, { gamification: true });
    expect(await prisma.$transaction((tx) => unlockAchievement(tx, user.id, "words-10"))).toBe(true);
  });
});

describe("AI reading answers are saved to exercise history", () => {
  let user: TestUser;
  let other: TestUser;
  beforeAll(async () => {
    await seedTestData(2);
    user = await createTestUser();
    other = await createTestUser();
  });

  it("grades on the server and is idempotent", async () => {
    const ex = await prisma.exercise.create({
      data: {
        type: "AI_READING",
        source: "AI",
        userId: user.id,
        payload: {
          title: "T",
          passage: "P",
          passageVi: "P",
          words: [],
          questions: [{ question: "Q?", options: ["a", "b", "c", "d"], correctIndex: 2, explanationVi: "" }],
        },
      },
    });
    const id = requestId("reading");
    const first = await recordReadingAnswer(user.id, {
      exerciseId: ex.id,
      questionIndex: 0,
      chosenIndex: 2,
      clientRequestId: id,
      timezone: "Asia/Ho_Chi_Minh",
    });
    expect(first).toMatchObject({ correct: true, duplicate: false });
    const again = await recordReadingAnswer(user.id, {
      exerciseId: ex.id,
      questionIndex: 0,
      chosenIndex: 2,
      clientRequestId: id,
      timezone: "Asia/Ho_Chi_Minh",
    });
    expect(again.duplicate).toBe(true);
    const wrong = await recordReadingAnswer(user.id, {
      exerciseId: ex.id,
      questionIndex: 0,
      chosenIndex: 0,
      clientRequestId: requestId("reading"),
      timezone: "Asia/Ho_Chi_Minh",
    });
    expect(wrong.correct).toBe(false);
    // Another user can neither answer this passage nor collide on the same clientRequestId.
    await expect(
      recordReadingAnswer(other.id, {
        exerciseId: ex.id,
        questionIndex: 0,
        chosenIndex: 2,
        clientRequestId: id,
        timezone: "Asia/Ho_Chi_Minh",
      }),
    ).rejects.toMatchObject({ status: 404 });
    const attempts = await prisma.exerciseAttempt.findMany({
      where: { exerciseId: ex.id, userId: user.id },
      orderBy: { createdAt: "asc" },
    });
    expect(attempts.map((a) => [a.userAnswer, a.isCorrect])).toEqual([
      ["c", true],
      ["a", false],
    ]);
  });
});
