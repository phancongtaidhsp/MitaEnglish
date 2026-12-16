import { beforeAll, describe, expect, it } from "vitest";
import { createSession } from "@/server/auth/session";
import type { Actor } from "@/server/auth/types";
import { prisma } from "@/server/db";
import { enrichOne, generateQuizFromText, listSavedQuizzes } from "@/server/ai/services";
import {
  completeImportItemsWithAi,
  createImportJob,
  getImportJob,
  processNextImportItem,
  retryImportItem,
  saveImportItems,
} from "@/server/import/service";
import { seedVocabulary } from "@/server/seed/run-seed";
import { loadSeedEntries } from "@/server/seed/load-seed";
import {
  bulkUpdateVocabulary,
  getVocabularyDocument,
  revalidateAllContent,
  saveVocabulary,
  setVerification,
} from "@/server/vocabulary/repository";
import { getVocabularyLearning, listVocabulary } from "@/server/vocabulary/queries";
import { createCollection, deleteCollection, removeFromCollection, updateCollection } from "@/server/vocabulary/collections";
import { GET as exportRoute } from "@/app/api/export/route";
import { POST as enrichRoute } from "@/app/api/vocabulary/[id]/enrich/route";
import { PATCH as patchCollectionRoute, DELETE as deleteCollectionRoute } from "@/app/api/collections/[id]/route";
import { DELETE as removeItemsRoute } from "@/app/api/collections/[id]/items/route";
import { parseCsv } from "@/lib/csv";
import { assessCompleteness } from "@/lib/vocabulary/completeness";
import { vocabularyFilterSchema } from "@/lib/vocabulary/filters";
import { CONTENT_SECTIONS } from "@/lib/vocabulary/constants";
import { draftDocument, parseVocabularyDocument, safeParseVocabularyDocument } from "@/lib/vocabulary/schema";
import type { ProvenanceMap } from "@/lib/vocabulary/sections";
import { authedRequest, LEGACY_OWNER_ID, requestId, seedTestData, vocabId } from "./helpers";

const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });

/** The claimed legacy owner: an admin, so these entries live in the shared library. */
const admin: Actor = { id: LEGACY_OWNER_ID, role: "ADMIN", aiAccess: true };
/** The legacy owner with an open session, for route calls (re-created after every reset). */
const signedInAdmin = async () => ({ token: (await createSession(LEGACY_OWNER_ID, "vitest")).token });

async function snapshot(id: string) {
  const doc = await getVocabularyDocument(admin, id);
  return JSON.stringify({ ...doc, senses: doc.senses.map(({ id: _id, ...s }) => s) });
}

describe("import merge never replaces existing content", () => {
  beforeAll(async () => {
    await seedTestData(6);
  });

  // Task 10 restores: the import service is converted to per-user ownership there.
  it.skip("merging a minimal CSV row into a complete entry leaves it unchanged and READY", async () => {
    const id = await vocabId("mitigate");
    await setVerification(admin, id, "HUMAN_VERIFIED");
    const before = await snapshot(id);
    const csv =
      "headword,meaning_vi,definition_en,cefr,part_of_speech,example\nmitigate,làm dịu,to make less bad,A2,noun,We mitigate it.\n";
    const job = await createImportJob({ kind: "CSV", text: csv });
    expect(job.items[0]?.existingVocabularyId).toBe(id);
    const results = await saveImportItems(job.id, { itemIds: job.items.map((i) => i.id), duplicates: "merge" });
    expect(results[0]).toMatchObject({ outcome: "merged", vocabularyId: id, status: "READY", changedSections: [] });
    expect(await snapshot(id)).toBe(before);
    const row = await prisma.vocabulary.findUniqueOrThrow({ where: { id } });
    expect(row.contentStatus).toBe("READY");
    expect(row.verification).toBe("HUMAN_VERIFIED"); // nothing changed, so the learner's verification stays
  });

  // Task 10 restores: the import service is converted to per-user ownership there.
  it.skip("merging fills empty sections of an incomplete entry and resets verification", async () => {
    const created = await saveVocabulary(admin, draftDocument("resilient"), { source: "MANUAL" });
    await setVerification(admin, created.id, "HUMAN_VERIFIED");
    const csv = "headword,meaning_vi,definition_en,ipa_uk\nresilient,kiên cường,able to recover quickly,/rɪˈzɪl.i.ənt/\n";
    const job = await createImportJob({ kind: "CSV", text: csv });
    const [r] = await saveImportItems(job.id, { itemIds: job.items.map((i) => i.id), duplicates: "merge" });
    expect(r?.changedSections).toEqual(expect.arrayContaining(["pronunciation", "meaning"]));
    const doc = await getVocabularyDocument(admin, created.id);
    expect(doc.senses[0]?.meaningVi).toBe("kiên cường");
    expect(doc.pronunciation.uk).toBe("/rɪˈzɪl.i.ənt/");
    const row = await prisma.vocabulary.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.verification).toBe("UNREVIEWED");
  });

  // Task 10 restores: the import service is converted to per-user ownership there.
  it.skip("retrying a CSV item keeps its parsed payload", async () => {
    const csv = "headword,meaning_vi,definition_en\nstakeholder,bên liên quan,a person with an interest in a project\n";
    const job = await createImportJob({ kind: "CSV", text: csv });
    const item = job.items[0]!;
    await retryImportItem(job.id, item.id);
    await processNextImportItem(job.id);
    const loaded = await getImportJob(job.id);
    const doc = parseVocabularyDocument(loaded.items[0]!.payload);
    expect(doc.senses[0]?.meaningVi).toBe("bên liên quan");
    expect(loaded.items[0]!.status).toBe("GENERATED");
  });

  // Task 10 restores: the import service is converted to per-user ownership there.
  it.skip("completes CSV drafts with AI only after privacy confirmation, keeping imported content", async () => {
    const csv = "headword,meaning_vi\nbacklog,việc tồn đọng\n";
    const job = await createImportJob({ kind: "CSV", text: csv });
    const itemIds = job.items.map((i) => i.id);
    await expect(completeImportItemsWithAi(job.id, { itemIds, privacyConfirmed: false })).rejects.toMatchObject({
      code: "PRIVACY_CONFIRMATION_REQUIRED",
    });
    const { results } = await completeImportItemsWithAi(job.id, { itemIds, privacyConfirmed: true });
    expect(results[0]).toMatchObject({ ok: true });
    const loaded = await getImportJob(job.id);
    const doc = parseVocabularyDocument(loaded.items[0]!.payload);
    expect(doc.senses[0]?.meaningVi).toBe("việc tồn đọng"); // imported meaning kept
    expect(doc.senses[0]?.synonyms.length).toBeGreaterThan(0); // filled by AI
    const [saved] = await saveImportItems(job.id, { itemIds, duplicates: "skip" });
    const row = await prisma.vocabulary.findUniqueOrThrow({ where: { id: saved!.vocabularyId! } });
    expect(row.contentSource).toBe("AI");
    expect(row.verification).toBe("UNREVIEWED");
  });
});

describe("bulk AI enrichment is fill-only", () => {
  beforeAll(async () => {
    await seedTestData(4);
  });

  // Task 10 restores: AI services (enrichOne) are converted to per-user ownership there.
  it.skip("does not touch a complete entry", async () => {
    const id = await vocabId("mitigate");
    const before = await snapshot(id);
    const res = await enrichRoute(
      authedRequest(await signedInAdmin(), "POST", `/api/vocabulary/${id}/enrich`, { autoSave: true }),
      ctx({ id }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ skipped: true, applied: [] });
    expect(await snapshot(id)).toBe(before);
  });

  // Task 10 restores: AI services (enrichOne) are converted to per-user ownership there.
  it.skip("fills failing sections without replacing populated ones", async () => {
    const source = loadSeedEntries().find((e) => e.doc?.headword === "mitigate")!.doc!;
    const doc = parseVocabularyDocument({ ...source, headword: "mitigate-bulk", lemma: "mitigate-bulk" });
    doc.senses[0]!.meaningVi = "nghĩa của tôi";
    const keptExample = doc.senses[0]!.examples.find((e) => e.kind === "WORKPLACE")!;
    doc.senses[0]!.examples = [keptExample];
    doc.mnemonic = "My own tip";
    // Imported content (not manual): AI may append to failing sections. The learner's own mnemonic is manual.
    const now = new Date().toISOString();
    const provenance = Object.fromEntries(
      CONTENT_SECTIONS.map((s) => [s, { source: "IMPORT" as const, manual: false, updatedAt: now }]),
    ) as ProvenanceMap;
    provenance.mnemonic = { source: "MANUAL", manual: true, updatedAt: now };
    const saved = await saveVocabulary(admin, doc, { source: "IMPORT", provenance });
    expect(saved.status).toBe("INCOMPLETE");
    await setVerification(admin, saved.id, "HUMAN_VERIFIED");

    const r = await enrichOne(saved.id);
    expect(r.applied).toContain("examples");
    const after = await getVocabularyDocument(admin, saved.id);
    expect(after.senses[0]!.meaningVi).toBe("nghĩa của tôi");
    expect(after.mnemonic).toBe("My own tip");
    expect(after.senses[0]!.examples[0]).toMatchObject({ en: keptExample.en, vi: keptExample.vi });
    expect(after.senses[0]!.examples.length).toBeGreaterThan(1);
    expect(after.senses[0]!.synonyms).toEqual(doc.senses[0]!.synonyms);
    const row = await prisma.vocabulary.findUniqueOrThrow({ where: { id: saved.id } });
    expect(row.verification).toBe("UNREVIEWED");
    expect((row.fieldProvenance as ProvenanceMap).mnemonic?.manual).toBe(true);
  });

  // Task 10 restores: AI services (enrichOne) are converted to per-user ownership there.
  it.skip("leaves manually edited sections alone", async () => {
    const created = await saveVocabulary(admin, { ...draftDocument("hand-written"), mnemonic: "Mine" }, { source: "MANUAL" });
    const doc = await getVocabularyDocument(admin, created.id);
    doc.senses = parseVocabularyDocument({ headword: "x", senses: [{ partOfSpeech: "NOUN", meaningVi: "của tôi" }] }).senses;
    await saveVocabulary(admin, doc, { id: created.id, source: "MANUAL" });
    const r = await enrichOne(created.id);
    expect(r.applied).not.toContain("meaning");
    expect(r.applied).not.toContain("mnemonic");
    const after = await getVocabularyDocument(admin, created.id);
    expect(after.senses[0]!.meaningVi).toBe("của tôi");
    expect(after.senses[0]!.definitionEn).toBe("");
    expect(after.pronunciation.uk).not.toBeNull(); // empty section filled
  });
});

describe("verification", () => {
  beforeAll(async () => {
    await seedTestData(4);
  });

  it("an AI or import save that changes content resets verification; a manual save keeps it", async () => {
    const id = await vocabId("mitigate");
    await setVerification(admin, id, "HUMAN_VERIFIED");
    const doc = await getVocabularyDocument(admin, id);
    await saveVocabulary(admin, { ...doc, mnemonic: "Manual tip" }, { id, source: "MANUAL" });
    expect((await prisma.vocabulary.findUniqueOrThrow({ where: { id } })).verification).toBe("HUMAN_VERIFIED");
    await saveVocabulary(admin, { ...doc, mnemonic: "AI tip" }, { id, source: "AI" });
    expect((await prisma.vocabulary.findUniqueOrThrow({ where: { id } })).verification).toBe("UNREVIEWED");
  });

  it("re-running the seed preserves HUMAN_VERIFIED on unchanged entries", async () => {
    const entries = await seedTestData(3);
    const id = await vocabId(entries[1]!.doc!.headword);
    await setVerification(admin, id, "HUMAN_VERIFIED");
    const summary = await seedVocabulary(prisma, entries);
    expect(summary.unchanged).toBe(3);
    expect((await prisma.vocabulary.findUniqueOrThrow({ where: { id } })).verification).toBe("HUMAN_VERIFIED");
  });
});

describe("bulk edit and revalidation", () => {
  beforeAll(async () => {
    await seedTestData(4);
  });

  it("recomputes status after bulk content edits (clearing CEFR demotes READY)", async () => {
    const id = await vocabId("mitigate");
    await bulkUpdateVocabulary(admin, { ids: [id], cefr: null, priority: 5, category: "SOFTWARE_ENGINEERING" });
    let row = await prisma.vocabulary.findUniqueOrThrow({ where: { id } });
    expect(row.cefr).toBeNull();
    expect(row.priority).toBe(5);
    expect(row.categoryKey).toBe("SOFTWARE_ENGINEERING");
    expect(row.contentStatus).toBe("INCOMPLETE");
    expect(row.completenessScore).toBeLessThan(100);
    expect((row.fieldProvenance as Record<string, { manual: boolean }>).basics?.manual).toBe(true);
    await bulkUpdateVocabulary(admin, { ids: [id], cefr: "C1" });
    row = await prisma.vocabulary.findUniqueOrThrow({ where: { id } });
    expect(row.contentStatus).toBe("READY");
  });

  it("revalidateAllContent re-checks stored records against the current rules", async () => {
    const id = await vocabId("mitigate");
    // Simulate a rule change / out-of-band data change: the stored status no longer matches the content.
    await prisma.pronunciation.deleteMany({ where: { vocabularyId: id } });
    const other = (await prisma.vocabulary.findFirstOrThrow({ where: { id: { not: id }, contentStatus: "READY" } })).id;
    await prisma.vocabulary.update({ where: { id: other }, data: { contentStatus: "INCOMPLETE" } });
    const before = await prisma.vocabulary.findUniqueOrThrow({ where: { id: other } });

    const r = await revalidateAllContent();
    expect(r.changed).toBeGreaterThanOrEqual(2);
    expect(r.demoted).toBeGreaterThanOrEqual(1);
    expect((await prisma.vocabulary.findUniqueOrThrow({ where: { id } })).contentStatus).toBe("INCOMPLETE");
    expect((await prisma.vocabulary.findUniqueOrThrow({ where: { id: other } })).contentStatus).toBe("READY");
    // A second pass changes nothing (rows are only written when needed).
    expect((await revalidateAllContent()).changed).toBe(0);
    expect(before.id).toBe(other);
  });
});

describe("collections", () => {
  beforeAll(async () => {
    await seedTestData(4);
  });

  it("renames, removes entries and deletes a collection without deleting vocabulary", async () => {
    const id = await vocabId("mitigate");
    const session = await signedInAdmin();
    const collection = await createCollection(admin.id, { name: "Sprint words" });
    await bulkUpdateVocabulary(admin, { ids: [id], addToCollection: "Sprint words" });
    await createCollection(admin.id, { name: "Other" });

    const renamed = await patchCollectionRoute(
      authedRequest(session, "PATCH", `/api/collections/${collection.id}`, { name: "Sprint 12" }),
      ctx({ id: collection.id }),
    );
    expect(renamed.status).toBe(200);
    expect((await prisma.collection.findUniqueOrThrow({ where: { id: collection.id } })).name).toBe("Sprint 12");
    await expect(updateCollection(admin.id, collection.id, { name: "Other" })).rejects.toMatchObject({ code: "CONFLICT" });

    const listed = await listVocabulary(admin, vocabularyFilterSchema.parse({ collection: "Sprint 12" }));
    expect(listed.items.map((i) => i.id)).toEqual([id]);

    const removed = await removeItemsRoute(
      authedRequest(session, "DELETE", `/api/collections/${collection.id}/items`, { vocabularyIds: [id] }),
      ctx({ id: collection.id }),
    );
    expect(await removed.json()).toEqual({ removed: 1 });
    expect(await prisma.collectionItem.count({ where: { collectionId: collection.id } })).toBe(0);

    await bulkUpdateVocabulary(admin, { ids: [id], addToCollection: "Sprint 12" });
    const deleted = await deleteCollectionRoute(
      authedRequest(session, "DELETE", `/api/collections/${collection.id}`),
      ctx({ id: collection.id }),
    );
    expect(await deleted.json()).toMatchObject({ removedItems: 1 });
    expect(await prisma.collection.findUnique({ where: { id: collection.id } })).toBeNull();
    expect(await prisma.vocabulary.findUnique({ where: { id } })).not.toBeNull();
    await expect(deleteCollection(admin.id, collection.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(removeFromCollection(admin.id, collection.id, [id])).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("library filters, sort and learning history", () => {
  let ids: string[] = [];
  beforeAll(async () => {
    const entries = await seedTestData(4);
    ids = await Promise.all(entries.map((e) => vocabId(e.doc!.headword)));
    const values = [
      { recognitionAccuracy: 1, productionAccuracy: 0.2, recognitionReviews: 1, productionReviews: 4 }, // overall 0.36
      { recognitionAccuracy: 0.6, productionAccuracy: 0.6, recognitionReviews: 2, productionReviews: 2 }, // 0.6
      { recognitionAccuracy: 0.95, productionAccuracy: 0.95, recognitionReviews: 3, productionReviews: 1 }, // 0.95
    ];
    for (const [i, v] of values.entries()) {
      const key = { userId: admin.id, vocabularyId: ids[i]! };
      await prisma.vocabularyProgress.upsert({ where: { userId_vocabularyId: key }, create: { ...key, weakReasons: [], ...v }, update: v });
    }
  });

  it("filters by overall accuracy and combines it with the recognition filter", async () => {
    const low = await listVocabulary(admin, vocabularyFilterSchema.parse({ maxAccuracy: "50" }));
    expect(low.items.map((i) => i.id)).toEqual([ids[0]]); // recognition is 100% but overall is 36%
    const mid = await listVocabulary(admin, vocabularyFilterSchema.parse({ minAccuracy: "50", maxAccuracy: "100" }));
    expect(new Set(mid.items.map((i) => i.id))).toEqual(new Set([ids[1], ids[2]]));
    const combined = await listVocabulary(admin, vocabularyFilterSchema.parse({ minAccuracy: "50", recognition: "low" }));
    expect(combined.items.map((i) => i.id)).toEqual([ids[1]]);
  });

  it("sorts by most recently introduced", async () => {
    // introducedAt written directly (introduction is converted with the review services in Task 7).
    const introduce = (vocabularyId: string, introducedAt: Date) =>
      prisma.vocabularyProgress.upsert({
        where: { userId_vocabularyId: { userId: admin.id, vocabularyId } },
        create: { userId: admin.id, vocabularyId, weakReasons: [], introducedAt },
        update: { introducedAt },
      });
    await introduce(ids[2]!, new Date("2026-01-01T10:00:00Z"));
    await introduce(ids[0]!, new Date("2026-02-01T10:00:00Z"));
    const list = await listVocabulary(admin, vocabularyFilterSchema.parse({ sort: "introduced" }));
    expect(list.items.slice(0, 2).map((i) => i.id)).toEqual([ids[0], ids[2]]);
  });

  it("shows milestones, a timeline and readable legacy multiple-choice answers", async () => {
    const id = ids[0]!;
    await prisma.vocabularyProgress.update({
      where: { userId_vocabularyId: { userId: admin.id, vocabularyId: id } },
      data: { weakSince: new Date("2026-02-03T00:00:00Z") },
    });
    await prisma.exerciseAttempt.create({
      data: {
        userId: admin.id,
        exerciseType: "MCQ_WORD",
        vocabularyId: id,
        skill: "RECOGNITION",
        context: "PRACTICE",
        prompt: { type: "MCQ_WORD", data: { options: ["alpha", "beta", "gamma"] } },
        userAnswer: "2",
        expectedAnswer: "alpha",
        isCorrect: false,
        gradingMethod: "INCORRECT",
        clientRequestId: requestId("legacy"),
        dayKey: "2026-02-02",
        createdAt: new Date("2026-02-02T00:00:00Z"),
      },
    });
    const learning = await getVocabularyLearning(admin, id);
    expect(learning.milestones.introducedAt).toBe("2026-02-01T10:00:00.000Z");
    expect(learning.milestones.weakSince).toBe("2026-02-03T00:00:00.000Z");
    expect(learning.attempts[0]).toMatchObject({ userAnswer: "gamma", createdAt: "2026-02-02T00:00:00.000Z" });
    expect(learning.timeline.map((e) => e.kind)).toEqual(expect.arrayContaining(["milestone", "attempt"]));
    expect(learning.timeline[0]!.at >= learning.timeline[learning.timeline.length - 1]!.at).toBe(true);
  });
});

describe("AI quizzes", () => {
  beforeAll(async () => {
    await seedTestData(2);
  });

  // Task 10 restores: AI quizzes are converted to per-user ownership there.
  it.skip("does not store duplicate quiz rows for the same input and lists saved quizzes", async () => {
    const first = await generateQuizFromText("Tutor: let's practise the word mock.", 5);
    const again = await generateQuizFromText("Tutor: let's practise the word mock.", 5);
    expect(again.map((q) => q.id)).toEqual(first.map((q) => q.id));
    expect(await prisma.exercise.count({ where: { type: "AI_QUIZ" } })).toBe(first.length);
    expect(first[0]).not.toHaveProperty("quizKey");

    await generateQuizFromText("A different conversation.", 5);
    const quizzes = await listSavedQuizzes(10);
    expect(quizzes).toHaveLength(2);
    expect(quizzes[0]!.questions[0]).toMatchObject({ question: expect.any(String), options: expect.any(Array) });
    expect(quizzes[0]!.title).toMatch(/^Quiz: /);
  });
});

describe("vocabulary export route", () => {
  beforeAll(async () => {
    await seedTestData(5);
  });

  it("exports JSON documents that round-trip through the canonical schema", async () => {
    const res = await exportRoute(authedRequest(await signedInAdmin(), "GET", "/api/export?format=json"), ctx({}));
    expect(res.headers.get("Content-Type")).toContain("application/json");
    const body = (await res.json()) as { format: string; entries: unknown[] };
    expect(body.format).toBe("vocabflow-vocabulary");
    expect(body.entries).toHaveLength(await prisma.vocabulary.count({ where: { contentStatus: { not: "ARCHIVED" } } }));
    for (const entry of body.entries) {
      const parsed = safeParseVocabularyDocument(entry);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        const original = await getVocabularyDocument(admin, await vocabId(parsed.data.headword));
        expect(assessCompleteness(parsed.data).score).toBe(assessCompleteness(original).score);
      }
    }
  });

  it("exports CSV with a header and one row per entry (optionally by ids)", async () => {
    const session = await signedInAdmin();
    const res = await exportRoute(authedRequest(session, "GET", "/api/export?format=csv"), ctx({}));
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    const rows = parseCsv(await res.text());
    expect(rows[0]).toEqual(expect.arrayContaining(["headword", "meaning_vi", "ipa_uk", "status"]));
    expect(rows.length - 1).toBe(await prisma.vocabulary.count({ where: { contentStatus: { not: "ARCHIVED" } } }));
    const id = await vocabId("mitigate");
    const one = parseCsv(await (await exportRoute(authedRequest(session, "GET", `/api/export?format=csv&ids=${id}`), ctx({}))).text());
    expect(one).toHaveLength(2);
    expect(one[1]![0]).toBe("mitigate");
  });
});
