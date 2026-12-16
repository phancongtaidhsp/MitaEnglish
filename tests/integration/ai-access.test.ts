import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/db";
import { MockProvider } from "@/server/ai/mock";
import { cacheKey, runChat, runStructured } from "@/server/ai/runtime";
import { generateReadingExercise, generateVocabulary } from "@/server/ai/services";
import { saveTutorExample, sendTutorMessage } from "@/server/ai/tutor";
import { createImportJob, getImportJob, processNextImportItem, saveImportItems } from "@/server/import/service";
import { startDailySession } from "@/server/session/service";
import { updateSettings } from "@/server/settings/service";
import { findVisibleVocabulary, SHARED_SCOPE } from "@/server/vocabulary/access";
import { saveVocabulary } from "@/server/vocabulary/repository";
import { draftDocument, parseVocabularyDocument } from "@/lib/vocabulary/schema";
import { POST as generateRoute } from "@/app/api/ai/generate/route";
import { POST as evaluateRoute } from "@/app/api/ai/evaluate/route";
import { POST as readingRoute } from "@/app/api/ai/reading/route";
import { POST as readingAnswerRoute } from "@/app/api/ai/reading/answer/route";
import { POST as recommendRoute } from "@/app/api/ai/recommend/route";
import { GET as statusRoute } from "@/app/api/ai/status/route";
import { DELETE as clearCacheRoute } from "@/app/api/ai/cache/route";
import { GET as listTutorRoute, POST as tutorRoute } from "@/app/api/tutor/route";
import { DELETE as deleteConversationRoute, GET as conversationRoute } from "@/app/api/tutor/[id]/route";
import { POST as quizRoute } from "@/app/api/tutor/[id]/quiz/route";
import { GET as quizzesRoute } from "@/app/api/tutor/quizzes/route";
import { POST as tutorExampleRoute } from "@/app/api/tutor/examples/route";
import { POST as enrichRoute, PUT as applyEnrichRoute } from "@/app/api/vocabulary/[id]/enrich/route";
import { POST as quickAddRoute } from "@/app/api/vocabulary/quick-add/route";
import { GET as listImportsRoute, POST as importRoute } from "@/app/api/import/route";
import { GET as importJobRoute, POST as importActionRoute } from "@/app/api/import/[id]/route";
import { POST as sessionEvaluateRoute } from "@/app/api/sessions/[id]/evaluate/route";
import { authedRequest, createTestUser, LEGACY_OWNER_ID, requestId, seedTestData, vocabId } from "./helpers";

const ctx = <P extends Record<string, string>>(params: P = {} as P) => ({ params: Promise.resolve(params) });
const NOT_ALLOWED = "Your account has not been granted AI access.";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
type Handler<P extends Record<string, string>> = (req: NextRequest, c: { params: Promise<P> }) => Promise<Response>;

/** What every AI route needs from the database (ids of the caller's own rows). */
interface Fixture {
  sharedId: string;
  privateId: string;
  jobId: string;
  jobItemIds: string[];
}

interface AiRoute {
  name: string;
  call: (user: TestUser, fx: Fixture) => Promise<Response>;
}

const post =
  <P extends Record<string, string>>(handler: Handler<P>, path: string, body: unknown = {}, params = {} as P, method = "POST") =>
  (user: TestUser) =>
    handler(authedRequest(user, method, path, body), ctx(params));

/** Every route that calls the AI provider, or belongs to an AI-only feature (tutor, AI reading). */
const AI_ROUTES: AiRoute[] = [
  { name: "POST /api/ai/generate", call: (u) => post(generateRoute, "/api/ai/generate", { term: "zz-unknown-term" })(u) },
  {
    name: "POST /api/ai/evaluate",
    call: (u) => post(evaluateRoute, "/api/ai/evaluate", { sentence: "We mitigate risk.", target: "mitigate" })(u),
  },
  { name: "POST /api/ai/reading", call: (u, fx) => post(readingRoute, "/api/ai/reading", { vocabularyIds: [fx.sharedId] })(u) },
  {
    name: "POST /api/ai/reading/answer",
    call: (u) =>
      post(readingAnswerRoute, "/api/ai/reading/answer", {
        exerciseId: "missing",
        questionIndex: 0,
        chosenIndex: 0,
        clientRequestId: requestId("reading"),
      })(u),
  },
  { name: "POST /api/ai/recommend", call: (u) => post(recommendRoute, "/api/ai/recommend")(u) },
  { name: "POST /api/tutor", call: (u) => post(tutorRoute, "/api/tutor", { message: "Explain mitigate", task: "free" })(u) },
  { name: "POST /api/tutor/[id]/quiz", call: (u) => post(quizRoute, "/api/tutor/missing/quiz", undefined, { id: "missing" })(u) },
  {
    name: "POST /api/tutor/examples",
    call: (u, fx) =>
      post(tutorExampleRoute, "/api/tutor/examples", { vocabularyId: fx.privateId, en: "My zz-private-word works.", vi: "x" })(u),
  },
  {
    name: "POST /api/vocabulary/[id]/enrich",
    call: (u, fx) => post(enrichRoute, `/api/vocabulary/${fx.privateId}/enrich`, {}, { id: fx.privateId })(u),
  },
  {
    name: "PUT /api/vocabulary/[id]/enrich",
    call: (u, fx) =>
      post(
        applyEnrichRoute,
        `/api/vocabulary/${fx.privateId}/enrich`,
        { doc: draftDocument("zz-private-word"), model: null },
        { id: fx.privateId },
        "PUT",
      )(u),
  },
  {
    name: "POST /api/vocabulary/quick-add (useAi)",
    call: (u) => post(quickAddRoute, "/api/vocabulary/quick-add", { headword: "zz-quick-ai", useAi: true })(u),
  },
  {
    name: "POST /api/import (useAi)",
    call: (u) => post(importRoute, "/api/import", { kind: "LIST", text: "zz-import-ai", useAi: true, privacyConfirmed: true })(u),
  },
  {
    name: "POST /api/import/[id] complete",
    call: (u, fx) =>
      post(
        importActionRoute,
        `/api/import/${fx.jobId}`,
        { action: "complete", itemIds: fx.jobItemIds, privacyConfirmed: true },
        { id: fx.jobId },
      )(u),
  },
  {
    name: "POST /api/sessions/[id]/evaluate",
    call: (u) =>
      post(
        sessionEvaluateRoute,
        "/api/sessions/missing/evaluate",
        { itemId: "missing", answer: "An answer.", clientRequestId: requestId("eval") },
        { id: "missing" },
      )(u),
  },
];

async function fixtureFor(user: TestUser): Promise<Fixture> {
  const sharedId = await vocabId("mitigate");
  const privateId = (await saveVocabulary(user, draftDocument("zz-private-word"), { source: "MANUAL" })).id;
  const job = await createImportJob(user, { kind: "CSV", text: "headword,meaning_vi\nzz-csv-term,thuật ngữ\n" });
  return { sharedId, privateId, jobId: job.id, jobItemIds: job.items.map((i) => i.id) };
}

let structuredSpy: ReturnType<typeof vi.spyOn>;
let chatSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  structuredSpy = vi.spyOn(MockProvider.prototype, "generateStructured");
  chatSpy = vi.spyOn(MockProvider.prototype, "chat");
});
afterEach(() => {
  vi.restoreAllMocks();
});

const providerCalls = () => structuredSpy.mock.calls.length + chatSpy.mock.calls.length;

describe("AI access gate", () => {
  let noAi: TestUser;
  let fx: Fixture;
  beforeAll(async () => {
    await seedTestData(4);
    noAi = await createTestUser();
    fx = await fixtureFor(noAi);
  });

  it.each(AI_ROUTES.map((r) => [r.name, r] as const))(
    "USER without aiAccess gets 403 AI_NOT_ALLOWED on %s and the mock provider is never called",
    async (_name, r) => {
      const res = await r.call(noAi, fx);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: { code: "AI_NOT_ALLOWED", message: NOT_ALLOWED } });
      expect(providerCalls()).toBe(0);
      expect(await prisma.aIUsageLog.count({ where: { userId: noAi.id } })).toBe(0);
      expect(await prisma.aIResponseCache.count({ where: { userId: noAi.id } })).toBe(0);
    },
  );

  it("runtime refuses before reading the cache, even when a cached answer exists for the user", async () => {
    const schema = z.object({ ok: z.boolean() });
    const t = { task: "test.task", promptVersion: "t@1", system: "s", user: "u", schemaName: "t", schema, cacheInput: "same" };
    // A cache row the user would hit if the gate came after the lookup.
    const key = cacheKey({ task: t.task, v: t.promptVersion, model: "mock-model", provider: "mock", input: "same", userId: noAi.id });
    await prisma.aIResponseCache.create({
      data: { key, userId: noAi.id, task: t.task, model: "mock-model", promptVersion: t.promptVersion, response: { ok: true } },
    });
    await expect(runStructured(noAi, t)).rejects.toMatchObject({ code: "AI_NOT_ALLOWED", message: NOT_ALLOWED });
    await expect(runChat(noAi, "tutor.free", "s", [{ role: "user", content: "hi" }])).rejects.toMatchObject({
      code: "AI_NOT_ALLOWED",
    });
    expect((await prisma.aIResponseCache.findUniqueOrThrow({ where: { key } })).hitCount).toBe(0);
    expect(providerCalls()).toBe(0);
    await prisma.aIResponseCache.delete({ where: { key } });
  });

  it("an ADMIN may use AI without the aiAccess flag; a USER who turned AI off gets AI_DISABLED", async () => {
    const admin = await createTestUser({ role: "ADMIN", aiAccess: false });
    expect((await generateRoute(authedRequest(admin, "POST", "/api/ai/generate", { term: "zz-admin-term" }), ctx())).status).toBe(200);
    const granted = await createTestUser({ aiAccess: true });
    await updateSettings(granted.id, { aiEnabled: false });
    const res = await generateRoute(authedRequest(granted, "POST", "/api/ai/generate", { term: "zz-off-term" }), ctx());
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("AI_DISABLED");
  });

  it("admin grants aiAccess → same call succeeds (mock)", async () => {
    const user = await createTestUser();
    const before = await generateRoute(authedRequest(user, "POST", "/api/ai/generate", { term: "zz-granted-term" }), ctx());
    expect(before.status).toBe(403);
    // The admin user API arrives in Task 12; granting access is this row change.
    await prisma.user.update({ where: { id: user.id }, data: { aiAccess: true } });
    const after = await generateRoute(authedRequest(user, "POST", "/api/ai/generate", { term: "zz-granted-term" }), ctx());
    expect(after.status).toBe(200);
    expect((await after.json()).doc.headword).toBe("zz-granted-term");
    expect(structuredSpy).toHaveBeenCalledTimes(1);
    const tutor = await tutorRoute(authedRequest(user, "POST", "/api/tutor", { message: "Explain mitigate", task: "free" }), ctx());
    expect(tutor.status).toBe(200);
    expect(await prisma.aIUsageLog.count({ where: { userId: user.id } })).toBe(2);
  });

  it("AI status reports the caller's own access; clearing the system-wide cache is admin-only", async () => {
    const status = await (await statusRoute(authedRequest(noAi, "GET", "/api/ai/status"), ctx())).json();
    expect(status).toMatchObject({ enabled: false, reason: NOT_ALLOWED });
    const granted = await createTestUser({ aiAccess: true });
    const res = await clearCacheRoute(authedRequest(granted, "DELETE", "/api/ai/cache"), ctx());
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("FORBIDDEN");
    const admin = await createTestUser({ role: "ADMIN" });
    expect((await clearCacheRoute(authedRequest(admin, "DELETE", "/api/ai/cache"), ctx())).status).toBe(200);
  });

  it("AI status shows server details (base URL, budgets, system-wide spend) to admins only", async () => {
    const granted = await createTestUser({ aiAccess: true });
    const forUser = await (await statusRoute(authedRequest(granted, "GET", "/api/ai/status"), ctx())).json();
    expect(Object.keys(forUser).sort()).toEqual(["canUseAi", "enabled", "reason"]);
    expect(forUser.canUseAi).toBe(true);
    const forNoAi = await (await statusRoute(authedRequest(noAi, "GET", "/api/ai/status"), ctx())).json();
    expect(forNoAi).toEqual({ enabled: false, reason: NOT_ALLOWED, canUseAi: false });

    const admin = await createTestUser({ role: "ADMIN" });
    const forAdmin = await (await statusRoute(authedRequest(admin, "GET", "/api/ai/status"), ctx())).json();
    expect(forAdmin).toMatchObject({ canUseAi: true, spentToday: expect.any(Number), spentMonth: expect.any(Number) });
    for (const key of ["baseUrl", "dailyBudgetUsd", "monthlyBudgetUsd", "provider", "model", "hasKey", "pricingConfigured"]) {
      expect(forAdmin).toHaveProperty(key);
    }
  });
});

describe("per-user AI data", () => {
  let a: TestUser;
  let b: TestUser;
  beforeAll(async () => {
    await seedTestData(4);
    a = await createTestUser({ aiAccess: true });
    b = await createTestUser({ aiAccess: true });
  });

  it("cache entries are per user: B never receives A's cached response", async () => {
    expect((await generateVocabulary(a, "streamline")).cached).toBe(false);
    expect((await generateVocabulary(a, "streamline")).cached).toBe(true);
    expect((await generateVocabulary(b, "streamline")).cached).toBe(false);
    const rows = await prisma.aIResponseCache.findMany({ where: { task: "vocabulary.generate" } });
    expect(rows.map((r) => r.userId).sort()).toEqual([a.id, b.id].sort());
    expect(await prisma.aIUsageLog.count({ where: { userId: a.id, task: "vocabulary.generate" } })).toBe(2);
    expect(await prisma.aIUsageLog.count({ where: { userId: b.id, task: "vocabulary.generate", cached: false } })).toBe(1);
  });

  it("B cannot read A's tutor conversation or saved quizzes (404)", async () => {
    const r = await sendTutorMessage(a, { message: "Explain mitigate vs reduce", task: "compare" });
    const id = r.conversationId;
    expect((await prisma.aIConversation.findUniqueOrThrow({ where: { id } })).userId).toBe(a.id);

    expect((await conversationRoute(authedRequest(b, "GET", `/api/tutor/${id}`), ctx({ id }))).status).toBe(404);
    expect((await quizRoute(authedRequest(b, "POST", `/api/tutor/${id}/quiz`), ctx({ id }))).status).toBe(404);
    const reply = await tutorRoute(authedRequest(b, "POST", "/api/tutor", { conversationId: id, message: "hi" }), ctx());
    expect(reply.status).toBe(404);
    expect((await deleteConversationRoute(authedRequest(b, "DELETE", `/api/tutor/${id}`), ctx({ id }))).status).toBe(404);
    const bList = await (await listTutorRoute(authedRequest(b, "GET", "/api/tutor"), ctx())).json();
    expect(bList.conversations).toEqual([]);
    expect(await prisma.aIMessage.count({ where: { conversationId: id } })).toBe(2);

    const quiz = await quizRoute(authedRequest(a, "POST", `/api/tutor/${id}/quiz`), ctx({ id }));
    expect(quiz.status).toBe(200);
    const questions = (await quiz.json()).questions as { id: string }[];
    expect(questions.length).toBeGreaterThan(0);
    expect(await prisma.exercise.count({ where: { type: "AI_QUIZ", userId: a.id } })).toBe(questions.length);
    const aQuizzes = await (await quizzesRoute(authedRequest(a, "GET", "/api/tutor/quizzes"), ctx())).json();
    expect(aQuizzes.quizzes).toHaveLength(1);
    const bQuizzes = await (await quizzesRoute(authedRequest(b, "GET", "/api/tutor/quizzes"), ctx())).json();
    expect(bQuizzes.quizzes).toEqual([]);

    expect((await conversationRoute(authedRequest(a, "GET", `/api/tutor/${id}`), ctx({ id }))).status).toBe(200);
    expect((await deleteConversationRoute(authedRequest(a, "DELETE", `/api/tutor/${id}`), ctx({ id }))).status).toBe(200);
  });

  it("tutor context never exposes another user's private words", async () => {
    const hidden = (await saveVocabulary(a, draftDocument("zz-a-secret"), { source: "MANUAL" })).id;
    const r = await sendTutorMessage(b, { message: "Use this word", task: "free", vocabularyIds: [hidden] });
    const res = await conversationRoute(authedRequest(b, "GET", `/api/tutor/${r.conversationId}`), ctx({ id: r.conversationId }));
    expect(JSON.stringify(await res.json())).not.toContain("zz-a-secret");
  });

  it("AI reading passages belong to the learner; shared passages (userId null) are reused by everyone", async () => {
    const id = await vocabId("mitigate");
    const first = await generateReadingExercise(a, [id]);
    expect(first.reused).toBe(false);
    expect((await prisma.exercise.findUniqueOrThrow({ where: { id: first.id } })).userId).toBe(a.id);
    expect((await generateReadingExercise(a, [id])).id).toBe(first.id);
    const forB = await generateReadingExercise(b, [id]);
    expect(forB.id).not.toBe(first.id);
    expect(forB.reused).toBe(false);

    const otherId = (await prisma.vocabulary.findFirstOrThrow({ where: { ownerScope: SHARED_SCOPE, NOT: { id } } })).id;
    const words = (await prisma.vocabulary.findMany({ where: { id: { in: [otherId] } } })).map((v) => v.headword);
    const shared = await prisma.exercise.create({
      data: {
        type: "AI_READING",
        source: "AI",
        userId: null,
        promptVersion: (await prisma.exercise.findUniqueOrThrow({ where: { id: first.id } })).promptVersion,
        payload: { title: "Shared", passage: "P", passageVi: "P", words, questions: [] },
      },
    });
    expect((await generateReadingExercise(a, [otherId])).id).toBe(shared.id);
    expect((await generateReadingExercise(b, [otherId])).id).toBe(shared.id);
  });

  it("B gets 404 for A's session item on the AI evaluation route, before any AI call", async () => {
    const session = await startDailySession(a);
    const item = await prisma.learningSessionItem.findFirstOrThrow({ where: { sessionId: session.id } });
    structuredSpy.mockClear();
    const res = await sessionEvaluateRoute(
      authedRequest(b, "POST", `/api/sessions/${session.id}/evaluate`, {
        itemId: item.id,
        answer: "An answer.",
        clientRequestId: requestId("eval"),
      }),
      ctx({ id: session.id }),
    );
    expect(res.status).toBe(404);
    expect(providerCalls()).toBe(0);
  });

  it("a USER may save tutor examples on their own words only; shared entries need an admin (403)", async () => {
    const shared = await vocabId("mitigate");
    await expect(saveTutorExample(a, { vocabularyId: shared, en: "We mitigated it.", vi: "x" })).rejects.toMatchObject({
      code: "FORBIDDEN",
      status: 403,
    });
    const doc = parseVocabularyDocument({ headword: "zzownword", senses: [{ partOfSpeech: "NOUN", meaningVi: "từ của tôi" }] });
    const own = (await saveVocabulary(a, doc, { source: "MANUAL" })).id;
    await expect(saveTutorExample(b, { vocabularyId: own, en: "The zzownword works.", vi: "x" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await saveTutorExample(a, { vocabularyId: own, en: "The zzownword works.", vi: "Nó chạy." })).toMatchObject({
      id: own,
      headword: "zzownword",
    });
  });
});

describe("imports are per user (spec §7.4)", () => {
  let a: TestUser;
  let b: TestUser;
  beforeAll(async () => {
    await seedTestData(4);
    a = await createTestUser();
    b = await createTestUser();
  });

  it("USER import of a shared headword queues it with sourceContext, creates no duplicate", async () => {
    const shared = await vocabId("mitigate");
    const before = await prisma.vocabulary.findUniqueOrThrow({ where: { id: shared } });
    const text = JSON.stringify([{ headword: "Mitigate", sourceContext: "We mitigated the outage with a rollback." }]);
    const created = await importRoute(authedRequest(a, "POST", "/api/import", { kind: "JSON", text }), ctx());
    expect(created.status).toBe(200);
    const job = await created.json();
    expect(job.items[0].existingVocabularyId).toBe(shared);
    const loaded = await getImportJob(a.id, job.id);
    expect(loaded.items[0]).toMatchObject({ existingInSharedLibrary: true });

    const results = await saveImportItems(a, job.id, { itemIds: [job.items[0].id], duplicates: "merge" });
    expect(results[0]).toMatchObject({ outcome: "queued", vocabularyId: shared });
    expect((await getImportJob(a.id, job.id)).items[0]!.status).toBe("EXISTS_SHARED");
    expect(await prisma.vocabulary.count({ where: { normalizedKey: "mitigate" } })).toBe(1);
    const progress = await prisma.vocabularyProgress.findUniqueOrThrow({
      where: { userId_vocabularyId: { userId: a.id, vocabularyId: shared } },
    });
    expect(progress.queuedAt).not.toBeNull();
    expect(progress.sourceContext).toBe("We mitigated the outage with a rollback.");
    const after = await prisma.vocabulary.findUniqueOrThrow({ where: { id: shared } });
    expect(after.updatedAt).toEqual(before.updatedAt);
  });

  it("USER import of a new headword creates a private entry invisible to others", async () => {
    const res = await importRoute(authedRequest(a, "POST", "/api/import", { kind: "LIST", text: "zz-fresh-term" }), ctx());
    const job = await res.json();
    let guard = 0;
    while (!(await processNextImportItem(a.id, job.id)).done && guard++ < 5);
    const loaded = await getImportJob(a.id, job.id);
    const [r] = await saveImportItems(a, job.id, { itemIds: loaded.items.map((i) => i.id), duplicates: "skip" });
    expect(r).toMatchObject({ outcome: "created" });
    const row = await prisma.vocabulary.findUniqueOrThrow({ where: { id: r!.vocabularyId! } });
    expect(row).toMatchObject({ ownerId: a.id, ownerScope: a.id });
    await expect(findVisibleVocabulary(b, row.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const admin = { id: LEGACY_OWNER_ID, role: "ADMIN" as const, aiAccess: true };
    await expect(findVisibleVocabulary(admin, row.id)).rejects.toMatchObject({ code: "NOT_FOUND" });

    // The same headword imported by B is B's own new entry, not a link to A's.
    const bJob = await createImportJob(b, { kind: "LIST", text: "zz-fresh-term" });
    expect(bJob.items[0]!.existingVocabularyId).toBeNull();
  });

  it("an ADMIN import goes to the shared library", async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    const job = await createImportJob(admin, { kind: "LIST", text: "zz-admin-import" });
    await processNextImportItem(admin.id, job.id);
    const [r] = await saveImportItems(admin, job.id, { itemIds: job.items.map((i) => i.id), duplicates: "skip" });
    expect(await prisma.vocabulary.findUniqueOrThrow({ where: { id: r!.vocabularyId! } })).toMatchObject({
      ownerId: null,
      ownerScope: SHARED_SCOPE,
    });
  });

  it("B cannot see or drive A's import job (404)", async () => {
    const job = await createImportJob(a, { kind: "LIST", text: "zz-a-job-term" });
    const id = job.id;
    expect((await importJobRoute(authedRequest(b, "GET", `/api/import/${id}`), ctx({ id }))).status).toBe(404);
    for (const body of [
      { action: "process" },
      { action: "pause" },
      { action: "cancel" },
      { action: "retry", itemId: job.items[0]!.id },
      { action: "update", itemId: job.items[0]!.id, reject: true },
      { action: "save", itemIds: [job.items[0]!.id] },
    ]) {
      const res = await importActionRoute(authedRequest(b, "POST", `/api/import/${id}`, body), ctx({ id }));
      expect(res.status, body.action).toBe(404);
    }
    const list = await (await listImportsRoute(authedRequest(b, "GET", "/api/import"), ctx())).json();
    expect(list.jobs.map((j: { id: string }) => j.id)).not.toContain(id);
    const fresh = await prisma.importJob.findUniqueOrThrow({ where: { id }, include: { items: true } });
    expect(fresh.status).toBe("PENDING");
    expect(fresh.items[0]!.status).toBe("PENDING");
  });

  it("no AI call for a headword the USER already has, nor for a USER-supplied unknown topic", async () => {
    const user = await createTestUser({ aiAccess: true });
    const job = await createImportJob(user, { kind: "LIST", text: "mitigate", useAi: true, privacyConfirmed: true });
    await processNextImportItem(user.id, job.id);
    expect(providerCalls()).toBe(0);
    const [r] = await saveImportItems(user, job.id, { itemIds: job.items.map((i) => i.id), duplicates: "skip" });
    expect(r).toMatchObject({ outcome: "queued" });

    const csv = "headword,meaning_vi,topic\nzz-topic-term,nghĩa,Unknown Topic Name\n";
    const csvJob = await createImportJob(user, { kind: "CSV", text: csv });
    const done = await importActionRoute(
      authedRequest(user, "POST", `/api/import/${csvJob.id}`, {
        action: "complete",
        itemIds: csvJob.items.map((i) => i.id),
        privacyConfirmed: true,
      }),
      ctx({ id: csvJob.id }),
    );
    expect(done.status).toBe(200);
    expect((await done.json()).results[0]).toMatchObject({ ok: false, error: expect.stringMatching(/topic/i) });
    expect(providerCalls()).toBe(0);
  });

  it("quick-add: a visible shared word is queued with the pasted example as context, without an AI call", async () => {
    const user = await createTestUser({ aiAccess: true });
    const shared = await vocabId("mitigate");
    const res = await quickAddRoute(
      authedRequest(user, "POST", "/api/vocabulary/quick-add", {
        headword: "mitigate",
        example: "Feature flags mitigate risky releases.",
        useAi: true,
      }),
      ctx(),
    );
    expect(await res.json()).toMatchObject({ id: shared, existed: true, queued: true });
    expect(providerCalls()).toBe(0);
    const progress = await prisma.vocabularyProgress.findUniqueOrThrow({
      where: { userId_vocabularyId: { userId: user.id, vocabularyId: shared } },
    });
    expect(progress).toMatchObject({ sourceContext: "Feature flags mitigate risky releases." });
    expect(progress.queuedAt).not.toBeNull();
    expect(await prisma.vocabulary.count({ where: { normalizedKey: "mitigate" } })).toBe(1);

    // A new word with AI becomes the user's private entry (the AI's unknown topic is dropped, not a 400).
    const created = await quickAddRoute(
      authedRequest(user, "POST", "/api/vocabulary/quick-add", { headword: "zz-quick-new", useAi: true }),
      ctx(),
    );
    expect(created.status).toBe(200);
    const body = await created.json();
    expect(await prisma.vocabulary.findUniqueOrThrow({ where: { id: body.id } })).toMatchObject({ ownerId: user.id });
  });

  it("AI generate refuses (409, no AI call) a headword the USER can already see", async () => {
    const user = await createTestUser({ aiAccess: true });
    const res = await generateRoute(authedRequest(user, "POST", "/api/ai/generate", { term: "Mitigate" }), ctx());
    expect(res.status).toBe(409);
    expect((await res.json()).error.details).toMatchObject({ existingId: await vocabId("mitigate") });
    expect(providerCalls()).toBe(0);
  });
});
