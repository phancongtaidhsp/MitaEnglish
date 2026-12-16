import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import type { Actor } from "@/server/auth/types";
import { updateSystemSettings } from "@/server/settings/system";
import { getAiConfig } from "@/server/ai/config";
import { applyEnrichment, evaluateSentence, generateVocabulary, previewEnrichment } from "@/server/ai/services";
import { sendTutorMessage } from "@/server/ai/tutor";
import { createBackup, previewRestore, restoreBackup } from "@/server/backup/service";
import { createImportJob, getImportJob, processNextImportItem, saveImportItems } from "@/server/import/service";
import { getVocabularyDocument, saveVocabulary } from "@/server/vocabulary/repository";
import { draftDocument } from "@/lib/vocabulary/schema";
import { loadSeedEntries } from "@/server/seed/load-seed";
import { LEGACY_OWNER_ID, seedTestData } from "./helpers";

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

describe("backup and restore", () => {
  beforeAll(async () => {
    await seedTestData(6);
  });

  it("round-trips the whole database with replace mode and writes a safety backup", async () => {
    const backup = await createBackup();
    expect(JSON.stringify(backup)).not.toMatch(/OPENAI_API_KEY|sk-/);
    const counts = await prisma.vocabulary.count();
    await saveVocabulary(admin, draftDocument("temporary-word"), { source: "MANUAL" });
    const preview = await previewRestore(backup);
    expect(preview.counts.vocabulary).toBe(counts);
    const result = await restoreBackup(backup, "replace");
    expect(result.safetyBackup).toMatch(/safety-before-restore/);
    expect(await prisma.vocabulary.count()).toBe(counts);
    expect(await prisma.vocabulary.findFirst({ where: { headword: "temporary-word" } })).toBeNull();
  });

  it("merges without duplicating existing entries", async () => {
    const backup = await createBackup();
    const before = await prisma.vocabulary.count();
    const result = await restoreBackup(backup, "merge");
    expect(await prisma.vocabulary.count()).toBe(before);
    expect(result.stats.vocabulary!.skipped).toBe(before);
  });

  it("rejects invalid backups", async () => {
    await expect(previewRestore({ hello: "world" })).rejects.toMatchObject({ code: "INVALID_BACKUP" });
    await expect(previewRestore({ format: "vocabflow-backup", schemaVersion: 99, exportedAt: "x", tables: {} })).rejects.toMatchObject({
      code: "UNSUPPORTED_BACKUP",
    });
  });
});

describe("merge restore keeps new words under existing parents", () => {
  it("restores a deleted word whose category and topic still exist", async () => {
    await seedTestData(5);
    const backup = await createBackup();
    const victim = await prisma.vocabulary.findFirstOrThrow({
      where: { categoryKey: { not: null }, topicId: { not: null } },
      include: { senses: true },
    });
    await prisma.vocabulary.delete({ where: { id: victim.id } });
    const result = await restoreBackup(backup, "merge");
    const restored = await prisma.vocabulary.findUnique({ where: { id: victim.id }, include: { senses: true } });
    expect(restored).not.toBeNull();
    expect(restored!.senses).toHaveLength(victim.senses.length);
    expect(result.stats.vocabulary!.inserted).toBe(1);
  });
});
