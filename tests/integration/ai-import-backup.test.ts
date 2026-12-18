import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import type { Actor } from "@/server/auth/types";
import { updateSystemSettings } from "@/server/settings/system";
import { getAiConfig } from "@/server/ai/config";
import { applyEnrichment, evaluateSentence, generateVocabulary, previewEnrichment } from "@/server/ai/services";
import { sendTutorMessage } from "@/server/ai/tutor";
import {
  BACKUP_FORMAT_VERSION,
  createBackup,
  listSafetyBackups,
  previewRestore,
  restoreBackup,
  writeSafetyBackup,
} from "@/server/backup/service";
import { ensureUserDefaults } from "@/server/auth/defaults";
import { getSettings, updateSettings } from "@/server/settings/service";
import { GET as backupGET } from "@/app/api/backup/route";
import { POST as bulkPOST } from "@/app/api/vocabulary/bulk/route";
import { createImportJob, getImportJob, processNextImportItem, saveImportItems } from "@/server/import/service";
import { getVocabularyDocument, saveVocabulary } from "@/server/vocabulary/repository";
import { draftDocument, parseVocabularyDocument } from "@/lib/vocabulary/schema";
import { loadSeedEntries } from "@/server/seed/load-seed";
import { recordAttempt } from "@/server/practice/attempts";
import type { GradedAnswer } from "@/server/practice/grade";
import type { GeneratedExercise } from "@/lib/practice/types";
import { LEGACY_OWNER_ID, authedRequest, createTestUser, requestId, seedTestData } from "./helpers";
import v1Fixture from "../fixtures/backup-v1.json";

/** The claimed legacy owner (an admin): imports and saved entries go to the shared library. */
const admin: Actor = { id: LEGACY_OWNER_ID, role: "ADMIN", aiAccess: true };

describe("AI integration (mocked provider)", () => {
  beforeAll(async () => {
    await seedTestData(6);
    await updateSystemSettings({ aiInputPricePerMTok: null, aiOutputPricePerMTok: null, aiDailyBudgetUsd: null });
  });

  it("is enabled with the mock provider in tests", async () => {
    const c = await getAiConfig();
    expect(c.provider).toBe("mock");
    expect(c.enabled).toBe(true);
  });

  it("generates a structured vocabulary document and caches the response", async () => {
    const a = await generateVocabulary(admin, "streamline");
    expect(a.doc.headword).toBe("streamline");
    expect(a.cached).toBe(false);
    const b = await generateVocabulary(admin, "streamline");
    expect(b.cached).toBe(true);
    expect(await prisma.aIUsageLog.count({ where: { task: "vocabulary.generate", cached: true } })).toBe(1);
    const cache = await prisma.aIResponseCache.findFirstOrThrow({ where: { task: "vocabulary.generate" } });
    expect(cache.hitCount).toBe(1);
  });

  it("previews enrichment without saving and preserves manual sections", async () => {
    const created = await saveVocabulary(admin, { ...draftDocument("blueprint"), mnemonic: "Mine" }, { source: "MANUAL" });
    const preview = await previewEnrichment(admin, created.id);
    expect(preview.preserved).toContain("mnemonic");
    expect(preview.after.mnemonic).toBe("Mine");
    expect(preview.after.senses.length).toBeGreaterThan(0);
    expect((await getVocabularyDocument(admin, created.id)).senses).toHaveLength(0);
    const saved = await applyEnrichment(admin, created.id, preview.after, preview.model);
    expect(saved.report.score).toBeGreaterThan(preview.reportBefore.score);
    const row = await prisma.vocabulary.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.verification).toBe("UNREVIEWED");
  });

  it("returns structured sentence evaluations", async () => {
    const r = await evaluateSentence(admin, {
      sentence: "We need to mitigate about the risks.",
      target: "mitigate",
      meaningVi: "giảm thiểu",
      task: "test",
    });
    expect(r.isCorrect).toBe(false);
    expect(r.mistakes.length).toBeGreaterThan(0);
    expect(r.score).toBeGreaterThanOrEqual(0);
    expect(r.score).toBeLessThanOrEqual(100);
  });

  it("stores tutor conversations", async () => {
    const r = await sendTutorMessage(admin, { message: "Explain mitigate vs reduce", task: "compare" });
    const msgs = await prisma.aIMessage.findMany({ where: { conversationId: r.conversationId } });
    expect(msgs).toHaveLength(2);
  });

  it("enforces daily budgets when pricing is configured", async () => {
    await updateSystemSettings({ aiInputPricePerMTok: 1000, aiOutputPricePerMTok: 1000, aiDailyBudgetUsd: 0.0001 });
    await expect(generateVocabulary(admin, "unprecedented-term")).rejects.toMatchObject({ code: "AI_BUDGET_EXCEEDED" });
    await updateSystemSettings({ aiInputPricePerMTok: null, aiOutputPricePerMTok: null, aiDailyBudgetUsd: null });
  });

  it("reports AI as unavailable when the provider has no key", async () => {
    const previous = process.env.AI_PROVIDER;
    process.env.AI_PROVIDER = "openai";
    const c = await getAiConfig();
    expect(c.enabled).toBe(false);
    expect(c.reason).toMatch(/OPENAI_API_KEY/);
    process.env.AI_PROVIDER = previous;
  });
});

describe("import", () => {
  beforeAll(async () => {
    await seedTestData(4);
  });

  it("imports a word list without AI as drafts, detecting existing entries", async () => {
    const existing = (await prisma.vocabulary.findFirstOrThrow()).headword;
    const job = await createImportJob(admin, { kind: "LIST", text: `- resilient\n2. take ownership\n${existing}\nresilient` });
    expect(job.items).toHaveLength(3);
    expect(job.items.find((i) => i.term === existing)?.existingVocabularyId).toBeTruthy();
    let guard = 0;
    while (!(await processNextImportItem(admin.id, job.id)).done && guard++ < 10);
    const loaded = await getImportJob(admin.id, job.id);
    expect(loaded.status).toBe("COMPLETED");
    const results = await saveImportItems(admin, job.id, { itemIds: loaded.items.map((i) => i.id), duplicates: "skip" });
    expect(results.filter((r) => r.outcome === "created")).toHaveLength(2);
    expect(results.filter((r) => r.outcome === "skipped")).toHaveLength(1);
    expect(results.find((r) => r.term === "resilient")?.status).toBe("INCOMPLETE");
  });

  it("imports complete JSON documents as READY", async () => {
    const doc = loadSeedEntries().find((e) => e.doc?.headword === "workaround")!.doc!;
    const job = await createImportJob(admin, { kind: "JSON", text: JSON.stringify([doc]) });
    const results = await saveImportItems(admin, job.id, { itemIds: job.items.map((i) => i.id), duplicates: "skip" });
    expect(results[0], JSON.stringify(results)).toMatchObject({ outcome: "created", status: "READY" });
  });

  it("requires privacy confirmation before sending text to AI", async () => {
    await expect(
      createImportJob(admin, { kind: "TEXT", text: "Confidential roadmap text", useAi: true, privacyConfirmed: false }),
    ).rejects.toMatchObject({ code: "PRIVACY_CONFIRMATION_REQUIRED" });
  });

  it("imports CSV rows", async () => {
    const csv = 'headword,meaning_vi,definition_en,cefr\nleverage,tận dụng,"to use something, to gain an advantage",C1\n';
    const job = await createImportJob(admin, { kind: "CSV", text: csv });
    expect(job.items[0]?.term).toBe("leverage");
  });
});

// ───────────────────────── Backup and restore (per user, spec §7.8) ─────────────────────────

const v1Backup = v1Fixture as unknown;
const noParams = { params: Promise.resolve({}) };

/** Give `user` a private word (with a sense and a tag) and learning data on the shared word "mitigate". */
async function giveLearningData(user: Actor, marker: string, dailyNewTarget: number) {
  await ensureUserDefaults(user.id);
  await updateSettings(user.id, { dailyNewTarget });
  const doc = parseVocabularyDocument({
    headword: `${marker}word`,
    mnemonic: `${marker} mnemonic`,
    tags: [`${marker}-tag`],
    senses: [{ partOfSpeech: "NOUN", meaningVi: `${marker} nghĩa`, definitionEn: `${marker} definition` }],
  });
  const own = await saveVocabulary(user, doc, { source: "MANUAL", scope: "private" });
  const ownSense = await prisma.vocabularySense.findFirstOrThrow({ where: { vocabularyId: own.id } });
  const mitigate = await sharedId("mitigate");
  const sharedSense = await prisma.vocabularySense.findFirstOrThrow({ where: { vocabularyId: mitigate }, orderBy: { order: "asc" } });
  const day = new Date("2026-12-02T09:00:00Z");
  await prisma.flashcard.create({ data: { userId: user.id, senseId: ownSense.id, vocabularyId: own.id, kind: "RECOGNITION", due: day } });
  const sharedCard = await prisma.flashcard.create({
    data: { userId: user.id, senseId: sharedSense.id, vocabularyId: mitigate, kind: "RECOGNITION", due: day, reps: 2, state: 2 },
  });
  await prisma.reviewLog.create({
    data: {
      userId: user.id,
      cardId: sharedCard.id,
      vocabularyId: mitigate,
      kind: "RECOGNITION",
      rating: 3,
      state: 1,
      due: day,
      stability: 1,
      difficulty: 5,
      elapsedDays: 0,
      lastElapsedDays: 0,
      scheduledDays: 1,
      learningSteps: 0,
      reviewedAt: day,
      clientRequestId: "same-request",
      previousCard: {},
      dayKey: "2026-12-02",
    },
  });
  await prisma.vocabularyProgress.create({
    data: { userId: user.id, vocabularyId: mitigate, isFavorite: true, personalNotes: `${marker} notes`, weakReasons: [] },
  });
  await prisma.xpEvent.create({ data: { userId: user.id, key: "review:same", amount: 5, reason: "review", dayKey: "2026-12-02" } });
  await prisma.dailyProgress.create({ data: { userId: user.id, dayKey: "2026-12-02", reviews: 1, xp: 5 } });
  await prisma.collection.create({ data: { userId: user.id, name: "Same name", items: { create: { vocabularyId: mitigate } } } });
  await prisma.aIConversation.create({
    data: {
      userId: user.id,
      title: `${marker} chat`,
      contextVocabularyIds: [mitigate, own.id],
      messages: { create: { role: "user", content: `${marker} question` } },
    },
  });
  return { ownId: own.id };
}

async function sharedId(normalizedKey: string) {
  return (await prisma.vocabulary.findFirstOrThrow({ where: { ownerScope: "shared", normalizedKey } })).id;
}

/** Every per-user row of `userId`, for "unchanged" comparisons. */
async function snapshot(userId: string) {
  return JSON.stringify(
    await Promise.all([
      prisma.flashcard.findMany({ where: { userId }, orderBy: { id: "asc" } }),
      prisma.reviewLog.findMany({ where: { userId }, orderBy: { id: "asc" } }),
      prisma.vocabularyProgress.findMany({ where: { userId }, orderBy: { vocabularyId: "asc" } }),
      prisma.vocabulary.findMany({
        where: { ownerId: userId },
        include: { senses: true, tags: { include: { tag: true } } },
        orderBy: { id: "asc" },
      }),
      prisma.xpEvent.findMany({ where: { userId }, orderBy: { id: "asc" } }),
      prisma.dailyProgress.findMany({ where: { userId } }),
      prisma.collection.findMany({ where: { userId }, include: { items: true } }),
      prisma.aIConversation.findMany({ where: { userId }, include: { messages: true } }),
      prisma.setting.findMany({ where: { userId } }),
      prisma.userProfile.findMany({ where: { userId } }),
      prisma.learningSession.findMany({ where: { userId }, include: { items: { orderBy: { order: "asc" } } }, orderBy: { id: "asc" } }),
    ]),
  );
}

describe("per-user backup and restore", () => {
  let a: Awaited<ReturnType<typeof createTestUser>>;
  let b: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    await seedTestData(6);
    a = await createTestUser();
    b = await createTestUser();
    await giveLearningData(a, "alpha", 7);
    await giveLearningData(b, "bravo", 12);
  });

  it("contains only the user's own rows and nothing about accounts", async () => {
    expect(BACKUP_FORMAT_VERSION).toBe(2);
    const backup = await createBackup(a.id);
    expect(backup.schemaVersion).toBe(2);
    const json = JSON.stringify(backup);
    for (const secret of [b.id, "bravo", a.id, a.email, b.email, a.sessionId, "passwordHash", "admin@example.com", "OPENAI_API_KEY"]) {
      expect(json, secret).not.toContain(secret);
    }
    for (const table of [
      "user",
      "oAuthAccount",
      "authSession",
      "authAttempt",
      "emailToken",
      "safetyBackup",
      "systemSetting",
      "aIResponseCache",
    ]) {
      expect(backup.tables).not.toHaveProperty(table);
    }
    expect(backup.tables.vocabulary!.map((v) => v.headword)).toEqual(["alphaword"]);
    expect(backup.tables.flashcard).toHaveLength(2);
    expect(backup.tables.reviewLog).toHaveLength(1);
    expect(backup.tables.collection).toHaveLength(1);
    // Shared content is not copied, only referenced so it can be re-linked.
    expect(backup.sharedVocabulary.map((s) => s.normalizedKey)).toEqual(["mitigate"]);
    expect(backup.tables.vocabularySense!.every((s) => s.vocabularyId === backup.tables.vocabulary![0]!.id)).toBe(true);
  });

  it("previews a backup against the user's own data", async () => {
    const preview = await previewRestore(a, await createBackup(a.id));
    expect(preview).toMatchObject({ schemaVersion: 2, target: "private", duplicateVocabulary: 1, missingSharedReferences: 0 });
    expect(preview.counts.flashcard).toBe(2);
    expect(preview.counts.vocabulary).toBe(1);
  });

  it("never removes or adds AI cost records on restore", async () => {
    const u = await createTestUser();
    await prisma.aIUsageLog.create({ data: { userId: u.id, task: "test", provider: "mock", model: "mock", costUsd: 2, success: true } });
    const backup = await createBackup(u.id);
    expect(backup.tables.aIUsageLog).toHaveLength(1);
    // A doctored backup with no spend, then one with extra spend.
    await restoreBackup(u, { ...backup, tables: { ...backup.tables, aIUsageLog: [] } }, "replace");
    expect(await prisma.aIUsageLog.count({ where: { userId: u.id } })).toBe(1);
    const extra = { ...backup.tables.aIUsageLog![0]!, id: "doctored-usage-row", costUsd: 999 };
    await restoreBackup(u, { ...backup, tables: { ...backup.tables, aIUsageLog: [extra] } }, "merge");
    expect(await prisma.aIUsageLog.aggregate({ where: { userId: u.id }, _sum: { costUsd: true } })).toMatchObject({ _sum: { costUsd: 2 } });
  });

  it("replace-restore brings the user's data back and leaves other users untouched", async () => {
    const backup = await createBackup(a.id);
    const bBefore = await snapshot(b.id);
    const sharedBefore = await prisma.vocabulary.count({ where: { ownerScope: "shared" } });
    await saveVocabulary(a, draftDocument("alphatemp"), { source: "MANUAL" });
    await prisma.reviewLog.deleteMany({ where: { userId: a.id } });
    await updateSettings(a.id, { dailyNewTarget: 3 });

    const result = await restoreBackup(a, backup, "replace");
    expect(result.safetyBackup).toMatch(/^safety-before-restore-/);
    expect(await prisma.vocabulary.findMany({ where: { ownerId: a.id }, select: { headword: true } })).toEqual([{ headword: "alphaword" }]);
    expect(await prisma.flashcard.count({ where: { userId: a.id } })).toBe(2);
    expect(await prisma.reviewLog.count({ where: { userId: a.id } })).toBe(1);
    expect((await getSettings(a.id)).dailyNewTarget).toBe(7);
    const progress = await prisma.vocabularyProgress.findUniqueOrThrow({
      where: { userId_vocabularyId: { userId: a.id, vocabularyId: await sharedId("mitigate") } },
    });
    expect(progress).toMatchObject({ isFavorite: true, personalNotes: "alpha notes" });
    const tag = await prisma.tag.findFirstOrThrow({ where: { name: "alpha-tag" }, include: { items: true } });
    expect(tag.ownerScope).toBe(a.id);
    expect(tag.items).toHaveLength(1);
    expect(await snapshot(b.id)).toEqual(bBefore);
    expect(await prisma.vocabulary.count({ where: { ownerScope: "shared" } })).toBe(sharedBefore);
  });

  it("merge-restore of an unchanged backup adds nothing", async () => {
    const backup = await createBackup(a.id);
    const before = await snapshot(a.id);
    const result = await restoreBackup(a, backup, "merge");
    expect(result.safetyBackup).toMatch(/^safety-before-merge-/);
    expect(await snapshot(a.id)).toEqual(before);
    expect(result.stats.flashcard).toEqual({ inserted: 0, skipped: 2 });
    expect(result.stats.reviewLog).toEqual({ inserted: 0, skipped: 1 });
  });

  it("merge-restore brings back a deleted private word with its senses and cards", async () => {
    const backup = await createBackup(a.id);
    const victim = await prisma.vocabulary.findFirstOrThrow({ where: { ownerId: a.id }, include: { senses: true } });
    await prisma.vocabulary.delete({ where: { id: victim.id } });
    expect(await prisma.flashcard.count({ where: { userId: a.id } })).toBe(1);
    const result = await restoreBackup(a, backup, "merge");
    const restored = await prisma.vocabulary.findFirstOrThrow({
      where: { ownerId: a.id, normalizedKey: "alphaword" },
      include: { senses: true },
    });
    expect(restored.senses).toHaveLength(victim.senses.length);
    expect(restored.mnemonic).toBe("alpha mnemonic");
    expect(await prisma.flashcard.count({ where: { userId: a.id, vocabularyId: restored.id } })).toBe(1);
    expect(result.stats.vocabulary!.inserted).toBe(1);
  });

  it("restoring one user's file into another account copies it under that account only", async () => {
    const c = await createTestUser();
    const backup = await createBackup(a.id);
    const aBefore = await snapshot(a.id);
    await restoreBackup(c, backup, "replace");
    const own = await prisma.vocabulary.findMany({ where: { ownerId: c.id } });
    expect(own.map((v) => [v.headword, v.ownerScope])).toEqual([["alphaword", c.id]]);
    expect(await prisma.flashcard.count({ where: { userId: c.id } })).toBe(2);
    expect(await prisma.reviewLog.count({ where: { userId: c.id } })).toBe(1);
    expect(await prisma.collection.count({ where: { userId: c.id } })).toBe(1);
    expect(await snapshot(a.id)).toEqual(aBefore);
  });

  it("skips references to shared entries that are gone or hidden from the user, and counts them", async () => {
    const hidden = await saveVocabulary(admin, draftDocument("secretdraft"), { source: "MANUAL" });
    const backup = await createBackup(a.id);
    const template = backup.tables.vocabularyProgress![0]!;
    backup.sharedVocabulary.push(
      { id: "gone-id", normalizedKey: "gone", headword: "gone", senses: [] },
      { id: hidden.id, normalizedKey: "secretdraft", headword: "secretdraft", senses: [] },
    );
    backup.tables.vocabularyProgress!.push({ ...template, vocabularyId: "gone-id" }, { ...template, vocabularyId: hidden.id });
    const preview = await previewRestore(a, backup);
    expect(preview.missingSharedReferences).toBe(2);
    const result = await restoreBackup(a, backup, "merge");
    expect(result.stats.sharedVocabulary).toMatchObject({ linked: 1, missing: 2 });
    expect(await prisma.vocabularyProgress.count({ where: { userId: a.id, vocabularyId: { in: ["gone-id", hidden.id] } } })).toBe(0);
  });

  it("rejects invalid backups", async () => {
    await expect(previewRestore(a, { hello: "world" })).rejects.toMatchObject({ code: "INVALID_BACKUP" });
    await expect(previewRestore(a, { format: "vocabflow-backup", schemaVersion: 99, exportedAt: "x", tables: {} })).rejects.toMatchObject({
      code: "UNSUPPORTED_BACKUP",
    });
    await expect(
      previewRestore(a, { format: "vocabflow-backup", schemaVersion: 2, exportedAt: "x", tables: { user: [] } }),
    ).rejects.toMatchObject({ code: "INVALID_BACKUP" });
  });

  it("restores an open session as abandoned with its pending items skipped", async () => {
    const word = await prisma.vocabulary.findFirstOrThrow({ where: { ownerId: a.id } });
    await prisma.learningSession.create({
      data: {
        userId: a.id,
        type: "DAILY",
        status: "ACTIVE",
        dayKey: "2026-12-16",
        title: "Open session",
        config: { vocabularyIds: [word.id] },
        items: {
          create: [
            {
              order: 0,
              step: "NEW",
              kind: "INTRODUCE",
              vocabularyId: word.id,
              payload: { kind: "INTRODUCE", vocabularyId: word.id },
              status: "DONE",
            },
            { order: 1, step: "RETRIEVAL", kind: "EXERCISE", vocabularyId: word.id, payload: { kind: "EXERCISE", vocabularyId: word.id } },
          ],
        },
      },
    });
    const backup = await createBackup(a.id);
    const c = await createTestUser();
    for (const user of [a, c]) {
      await restoreBackup(user, backup, "replace");
      const restoredWord = await prisma.vocabulary.findFirstOrThrow({ where: { ownerId: user.id, normalizedKey: "alphaword" } });
      expect(restoredWord.id).not.toBe(word.id);
      const session = await prisma.learningSession.findFirstOrThrow({
        where: { userId: user.id, title: "Open session" },
        include: { items: { orderBy: { order: "asc" } } },
      });
      expect(session.status).toBe("ABANDONED");
      expect(session.completedAt).not.toBeNull();
      expect(session.items.map((i) => [i.status, i.vocabularyId])).toEqual([
        ["DONE", restoredWord.id],
        ["SKIPPED", restoredWord.id],
      ]);
      expect(await prisma.learningSession.count({ where: { userId: user.id, status: { in: ["ACTIVE", "PAUSED"] } } })).toBe(0);
    }
  });

  it("ignores user ids, foreign parents and nested writes in a crafted file", async () => {
    const bConversation = await prisma.aIConversation.findFirstOrThrow({ where: { userId: b.id } });
    const bCollection = await prisma.collection.findFirstOrThrow({ where: { userId: b.id } });
    const bSession = await prisma.learningSession.create({
      data: { userId: b.id, type: "DAILY", status: "COMPLETED", dayKey: "2026-12-02", title: "B session", config: {} },
    });
    const bWord = await prisma.vocabulary.findFirstOrThrow({ where: { ownerId: b.id } });
    const bCard = await prisma.flashcard.findFirstOrThrow({ where: { userId: b.id } });
    const bBefore = await snapshot(b.id);
    const now = new Date().toISOString();

    const backup = await createBackup(a.id);
    const t = backup.tables;
    // Every row claims to belong to B.
    for (const rows of Object.values(t)) for (const row of rows) row.userId = b.id;
    for (const v of t.vocabulary!) Object.assign(v, { ownerId: b.id, ownerScope: b.id });
    // Rows whose parent is B's, with no such parent in the file.
    t.aIMessage!.push({ id: "crafted-msg", conversationId: bConversation.id, role: "user", content: "injected", createdAt: now });
    t.collectionItem!.push({ collectionId: bCollection.id, vocabularyId: t.vocabulary![0]!.id, addedAt: now });
    t.learningSessionItem = [
      ...(t.learningSessionItem ?? []),
      { id: "crafted-item", sessionId: bSession.id, order: 99, step: "NEW", kind: "INTRODUCE", payload: {}, status: "PENDING" },
    ];
    t.vocabularyProgress!.push({ ...t.vocabularyProgress![0]!, vocabularyId: bWord.id });
    t.reviewLog!.push({ ...t.reviewLog![0]!, id: "crafted-log", cardId: bCard.id, clientRequestId: "crafted-req" });
    backup.sharedVocabulary.push({ id: bWord.id, normalizedKey: bWord.normalizedKey, headword: bWord.headword, senses: [] });
    // Nested writes.
    Object.assign(t.flashcard![0]!, {
      user: { connect: { id: b.id } },
      reviewLogs: { create: [{ userId: b.id, clientRequestId: "nested-req", rating: 3 }] },
    });
    Object.assign(t.aIConversation![0]!, { user: { connect: { id: b.id } }, messages: { create: [{ role: "user", content: "nested" }] } });
    Object.assign(t.collection![0]!, { user: { connect: { id: b.id } } });

    const result = await restoreBackup(a, backup, "replace");
    expect(await snapshot(b.id)).toEqual(bBefore);
    expect(await prisma.aIMessage.count({ where: { content: { in: ["injected", "nested"] } } })).toBe(0);
    expect(await prisma.learningSessionItem.count({ where: { sessionId: bSession.id } })).toBe(0);
    expect(await prisma.vocabularyProgress.count({ where: { userId: a.id, vocabularyId: bWord.id } })).toBe(0);
    expect(await prisma.reviewLog.count({ where: { clientRequestId: { in: ["crafted-req", "nested-req"] } } })).toBe(0);
    // What was restored belongs to A.
    expect(await prisma.vocabulary.findMany({ where: { ownerId: a.id }, select: { ownerScope: true } })).toEqual([{ ownerScope: a.id }]);
    expect(await prisma.flashcard.count({ where: { userId: a.id } })).toBe(2);
    expect(await prisma.aIConversation.count({ where: { userId: a.id } })).toBe(1);
    expect(await prisma.collection.count({ where: { userId: a.id } })).toBe(1);
    expect(result.stats.aIMessage!.skipped).toBe(1);
    expect(result.stats.collectionItem!.skipped).toBe(1);
    expect(result.stats.learningSessionItem!.skipped).toBe(1);
    expect(result.stats.vocabularyProgress!.skipped).toBe(1);
    expect(result.stats.reviewLog!.skipped).toBe(1);
    expect(result.stats.sharedVocabulary).toMatchObject({ missing: 1 });
  });

  it("practice attempts refuse a word the learner cannot read", async () => {
    const aWord = await prisma.vocabulary.findFirstOrThrow({ where: { ownerId: a.id } });
    const exercise = {
      public: { type: "CLOZE", skill: "PRODUCTION", vocabularyId: aWord.id, data: {} },
      private: {},
      explanationVi: "",
      senseIndex: 0,
      vocabularyIds: [aWord.id],
    } as unknown as GeneratedExercise;
    const graded: GradedAnswer = {
      feedback: { correct: true, score: 100, expected: "x", explanationVi: "", method: "EXACT", typo: false, wrongForm: false },
      perVocabulary: [],
    };
    const attempt = (userId: string) =>
      prisma.$transaction((tx) =>
        recordAttempt(tx, userId, {
          exercise,
          answerText: "x",
          graded,
          context: "PRACTICE",
          clientRequestId: requestId("guard"),
          timezone: "Asia/Ho_Chi_Minh",
        }),
      );
    await expect(attempt(b.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await prisma.exerciseAttempt.count({ where: { userId: b.id, vocabularyId: aWord.id } })).toBe(0);
    await expect(attempt(a.id)).resolves.toMatchObject({ duplicate: false });
  });

  it("GET /api/backup downloads only the caller's data", async () => {
    const res = await backupGET(authedRequest(b, "GET", "/api/backup"), noParams);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(a.id);
    expect(text).not.toContain("alpha");
    expect(JSON.parse(text)).toMatchObject({ schemaVersion: 2 });
  });
});

describe("v1 backups restored by an admin", () => {
  beforeAll(async () => {
    await seedTestData(6);
  });

  it("puts the vocabulary in the shared library (fill-only) and every learner row on the admin", async () => {
    const mitigateBefore = await prisma.vocabulary.findFirstOrThrow({ where: { ownerScope: "shared", normalizedKey: "mitigate" } });
    const usageBefore = await prisma.aIUsageLog.count({ where: { userId: admin.id } });
    const result = await restoreBackup(admin, v1Backup, "replace");
    expect(result.safetyBackup).toMatch(/^safety-before-restore-/);

    const entries = await prisma.vocabulary.findMany({ where: { normalizedKey: { in: ["deprecate", "throughput", "mitigate"] } } });
    expect(entries.map((v) => [v.normalizedKey, v.ownerScope, v.ownerId]).sort()).toEqual([
      ["deprecate", "shared", null],
      ["mitigate", "shared", null],
      ["throughput", "shared", null],
    ]);
    const mitigateAfter = await prisma.vocabulary.findUniqueOrThrow({ where: { id: mitigateBefore.id } });
    expect(mitigateAfter.mnemonic).toBe(mitigateBefore.mnemonic);
    const deprecate = entries.find((v) => v.normalizedKey === "deprecate")!;
    const throughput = entries.find((v) => v.normalizedKey === "throughput")!;
    expect(deprecate.mnemonic).toBe("de-PRE-cate: mark as outdated");
    const topic = await prisma.topic.findUniqueOrThrow({ where: { name: "Legacy APIs" } });
    expect(deprecate.topicId).toBe(topic.id);
    const tag = await prisma.tag.findFirstOrThrow({ where: { name: "legacy-api" }, include: { items: true } });
    expect(tag.ownerScope).toBe("shared");
    expect(tag.items.map((i) => i.vocabularyId)).toEqual([deprecate.id]);

    const cards = await prisma.flashcard.findMany({ where: { userId: admin.id } });
    expect(cards).toHaveLength(3);
    expect(cards.filter((c) => c.vocabularyId === mitigateBefore.id)).toHaveLength(1);
    expect(await prisma.reviewLog.count({ where: { userId: admin.id } })).toBe(2);

    const progress = await prisma.vocabularyProgress.findUniqueOrThrow({
      where: { userId_vocabularyId: { userId: admin.id, vocabularyId: deprecate.id } },
    });
    expect(progress).toMatchObject({
      isFavorite: true,
      personalNotes: "Seen in API changelogs",
      sourceContext: "We will deprecate the v1 endpoints next quarter.",
      learningStatus: "LEARNING",
    });
    expect(progress.introducedAt).not.toBeNull();
    const known = await prisma.vocabularyProgress.findUniqueOrThrow({
      where: { userId_vocabularyId: { userId: admin.id, vocabularyId: throughput.id } },
    });
    expect(known.knownAt).not.toBeNull();

    expect((await getSettings(admin.id)).dailyNewTarget).toBe(7);
    const setting = await prisma.setting.findUniqueOrThrow({ where: { userId_key: { userId: admin.id, key: "app" } } });
    expect(setting.value).not.toHaveProperty("aiModel");
    const prefs = await prisma.userCategoryPref.findMany({ where: { userId: admin.id }, orderBy: { categoryKey: "asc" } });
    expect(prefs.map((p) => [p.categoryKey, p.enabled, p.priority, p.target])).toEqual([
      ["IELTS_SPEAKING", false, 2, 200],
      ["WORKPLACE", true, 5, 320],
    ]);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: admin.id } })).displayName).toBe("Old Learner");

    const collection = await prisma.collection.findFirstOrThrow({
      where: { userId: admin.id, name: "Old favourites" },
      include: { items: true },
    });
    expect(collection.items.map((i) => i.vocabularyId)).toEqual([deprecate.id]);
    expect(await prisma.xpEvent.count({ where: { userId: admin.id, key: "review:v1-log-1" } })).toBe(1);
    expect(await prisma.dailyProgress.count({ where: { userId: admin.id, dayKey: "2026-12-02" } })).toBe(1);
    expect(await prisma.userAchievement.count({ where: { userId: admin.id, achievementKey: "first-session" } })).toBe(1);
    const attempt = await prisma.exerciseAttempt.findFirstOrThrow({ where: { userId: admin.id } });
    expect(attempt).toMatchObject({ vocabularyId: deprecate.id, confusedWithId: mitigateBefore.id });
    expect(await prisma.exercise.count({ where: { userId: admin.id } })).toBe(1);
    const conversation = await prisma.aIConversation.findFirstOrThrow({ where: { userId: admin.id }, include: { messages: true } });
    expect(conversation.contextVocabularyIds).toEqual([deprecate.id]);
    expect(conversation.messages).toHaveLength(1);
    // AI cost records are never restored (they feed the system-wide budget).
    expect(await prisma.aIUsageLog.count({ where: { userId: admin.id } })).toBe(usageBefore);
    const item = await prisma.importJobItem.findFirstOrThrow({ where: { job: { userId: admin.id } } });
    expect(item.savedVocabularyId).toBe(deprecate.id);
    const session = await prisma.learningSession.findFirstOrThrow({ where: { userId: admin.id }, include: { items: true } });
    expect(session.items[0]).toMatchObject({ vocabularyId: deprecate.id });
  });

  it("merging the same v1 file again adds nothing", async () => {
    const before = await snapshot(admin.id);
    const sharedBefore = await prisma.vocabulary.count({ where: { ownerScope: "shared" } });
    await restoreBackup(admin, v1Backup, "merge");
    expect(await snapshot(admin.id)).toEqual(before);
    expect(await prisma.vocabulary.count({ where: { ownerScope: "shared" } })).toBe(sharedBefore);
  });
});

describe("v1 backups restored by a regular user", () => {
  beforeAll(async () => {
    await seedTestData(6);
  });

  it("creates private entries, links words already in the shared library and writes nothing shared", async () => {
    const u = await createTestUser();
    const sharedBefore = await prisma.vocabulary.count({ where: { ownerScope: "shared" } });
    const result = await restoreBackup(u, v1Backup, "merge");
    expect(result.safetyBackup).toMatch(/^safety-before-merge-/);

    const own = await prisma.vocabulary.findMany({ where: { ownerId: u.id }, orderBy: { normalizedKey: "asc" } });
    expect(own.map((v) => [v.normalizedKey, v.ownerScope])).toEqual([
      ["deprecate", u.id],
      ["throughput", u.id],
    ]);
    // Users cannot create topics: the unknown topic is dropped.
    expect(own[0]!.topicId).toBeNull();
    expect(await prisma.topic.count({ where: { name: "Legacy APIs" } })).toBe(0);
    expect(await prisma.vocabulary.count({ where: { ownerScope: "shared" } })).toBe(sharedBefore);
    const tag = await prisma.tag.findFirstOrThrow({ where: { name: "legacy-api" } });
    expect(tag.ownerScope).toBe(u.id);

    const mitigate = await sharedId("mitigate");
    const cards = await prisma.flashcard.findMany({ where: { userId: u.id } });
    expect(cards).toHaveLength(3);
    expect(cards.filter((c) => c.vocabularyId === mitigate)).toHaveLength(1);
    expect(await prisma.reviewLog.count({ where: { userId: u.id } })).toBe(2);
    const progress = await prisma.vocabularyProgress.findUniqueOrThrow({
      where: { userId_vocabularyId: { userId: u.id, vocabularyId: own[0]!.id } },
    });
    expect(progress).toMatchObject({ isFavorite: true, personalNotes: "Seen in API changelogs" });
    expect(await prisma.flashcard.count({ where: { userId: admin.id } })).toBe(0);
    expect(await prisma.vocabularyProgress.count({ where: { userId: admin.id } })).toBe(0);
  });
});

describe("safety backups", () => {
  beforeAll(async () => {
    await seedTestData(2);
  });

  it("are stored in the database for the user only, newest 10 kept", async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    const label = await writeSafetyBackup(a.id, "before-delete");
    expect(label).toMatch(/^safety-before-delete-.*\.json$/);
    const row = await prisma.safetyBackup.findFirstOrThrow({ where: { userId: a.id } });
    expect(JSON.parse(row.payload)).toMatchObject({ schemaVersion: 2 });
    expect(row.size).toBe(Buffer.byteLength(row.payload));
    expect((await listSafetyBackups(a.id)).map((f) => f.file)).toEqual([label]);
    expect(await listSafetyBackups(b.id)).toEqual([]);
    await expect(writeSafetyBackup(a.id, "../evil")).rejects.toThrow();
    for (let i = 0; i < 11; i++) await writeSafetyBackup(a.id, "before-merge");
    expect(await prisma.safetyBackup.count({ where: { userId: a.id } })).toBe(10);
    expect(await prisma.safetyBackup.count({ where: { userId: a.id, reason: "before-delete" } })).toBe(0);
  });

  it("the bulk delete route saves a safety backup listed for the caller", async () => {
    const a = await createTestUser();
    const own = await saveVocabulary(a, draftDocument("bulkdeleteword"), { source: "MANUAL" });
    const res = await bulkPOST(authedRequest(a, "POST", "/api/vocabulary/bulk", { action: "delete", ids: [own.id] }), noParams);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { safetyBackup: string };
    expect(body.safetyBackup).toMatch(/^safety-before-delete-/);
    const list = await backupGET(authedRequest(a, "GET", "/api/backup?list=1"), noParams);
    expect(((await list.json()) as { safetyBackups: { file: string }[] }).safetyBackups.map((f) => f.file)).toContain(body.safetyBackup);
  });
});
