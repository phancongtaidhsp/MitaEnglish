import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import {
  archiveVocabulary,
  deleteVocabulary,
  getVocabularyDocument,
  restoreVocabulary,
  saveVocabulary,
} from "@/server/vocabulary/repository";
import { listVocabulary } from "@/server/vocabulary/queries";
import { introduceVocabulary } from "@/server/srs/review-service";
import { seedVocabulary } from "@/server/seed/run-seed";
import { vocabularyFilterSchema } from "@/lib/vocabulary/filters";
import { draftDocument, parseVocabularyDocument } from "@/lib/vocabulary/schema";
import type { ProvenanceMap } from "@/lib/vocabulary/sections";
import { seedTestData } from "./helpers";

const mitigateJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../content/seed/entries/workplace/mitigate.json"), "utf8"));

describe("vocabulary CRUD", () => {
  beforeAll(async () => {
    await seedTestData(10);
  });

  it("creates a draft as INCOMPLETE with missing fields recorded", async () => {
    const r = await saveVocabulary({ doc: draftDocument("serendipity"), source: "MANUAL" });
    expect(r.status).toBe("INCOMPLETE");
    const row = await prisma.vocabulary.findUniqueOrThrow({ where: { id: r.id } });
    expect((row.missingFields as unknown[]).length).toBeGreaterThan(0);
    expect(row.completenessScore).toBeLessThan(100);
  });

  it("keeps an explicit draft as DRAFT", async () => {
    const r = await saveVocabulary({ doc: draftDocument("ephemeral"), source: "MANUAL", keepAsDraft: true });
    expect(r.status).toBe("DRAFT");
  });

  it("promotes an entry to READY when it becomes complete", async () => {
    const created = await saveVocabulary({ doc: draftDocument("mitigate-copy"), source: "MANUAL" });
    const full = parseVocabularyDocument({ ...mitigateJson, headword: "mitigate-copy" });
    const updated = await saveVocabulary({ id: created.id, doc: full, source: "MANUAL" });
    expect(updated.status).toBe("READY");
  });

  it("rejects duplicates by normalized headword", async () => {
    await expect(saveVocabulary({ doc: draftDocument("  SERENDIPITY "), source: "MANUAL" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("database constraint forbids READY status for incomplete content", async () => {
    const r = await saveVocabulary({ doc: draftDocument("constraint-check"), source: "MANUAL" });
    await expect(prisma.vocabulary.update({ where: { id: r.id }, data: { contentStatus: "READY" } })).rejects.toThrow();
  });

  it("records manual provenance for edited sections and keeps sense ids (and cards)", async () => {
    const id = (await prisma.vocabulary.findFirstOrThrow({ where: { headword: "mitigate-copy" } })).id;
    await introduceVocabulary(id);
    const cardsBefore = await prisma.flashcard.findMany({ where: { vocabularyId: id }, orderBy: { id: "asc" } });
    expect(cardsBefore).toHaveLength(2);
    const doc = await getVocabularyDocument(id);
    doc.mnemonic = "My own memory tip";
    await saveVocabulary({ id, doc, source: "MANUAL" });
    const row = await prisma.vocabulary.findUniqueOrThrow({ where: { id } });
    expect((row.fieldProvenance as ProvenanceMap).mnemonic?.manual).toBe(true);
    const cardsAfter = await prisma.flashcard.findMany({ where: { vocabularyId: id }, orderBy: { id: "asc" } });
    expect(cardsAfter.map((c) => c.id)).toEqual(cardsBefore.map((c) => c.id));
  });

  it("archives, restores and deletes", async () => {
    const id = (await prisma.vocabulary.findFirstOrThrow({ where: { headword: "serendipity" } })).id;
    await archiveVocabulary([id]);
    expect((await prisma.vocabulary.findUniqueOrThrow({ where: { id } })).contentStatus).toBe("ARCHIVED");
    await restoreVocabulary([id]);
    expect((await prisma.vocabulary.findUniqueOrThrow({ where: { id } })).contentStatus).toBe("INCOMPLETE");
    await deleteVocabulary([id]);
    expect(await prisma.vocabulary.findUnique({ where: { id } })).toBeNull();
  });

  it("filters and paginates the library", async () => {
    const all = await listVocabulary(vocabularyFilterSchema.parse({ pageSize: 6 }));
    expect(all.items.length).toBeLessThanOrEqual(6);
    expect(all.total).toBeGreaterThan(6);
    const incomplete = await listVocabulary(vocabularyFilterSchema.parse({ completeness: "incomplete" }));
    expect(incomplete.items.every((i) => i.completenessScore < 100)).toBe(true);
    const search = await listVocabulary(vocabularyFilterSchema.parse({ q: "giảm thiểu" }));
    expect(search.items.some((i) => i.headword.startsWith("mitigate"))).toBe(true);
  });
});

describe("database seeding", () => {
  it("is idempotent and never overwrites learner edits", async () => {
    const entries = await seedTestData(5);
    const again = await seedVocabulary(prisma, entries);
    expect(again.created).toBe(0);
    expect(again.unchanged).toBe(5);

    const first = await prisma.vocabulary.findFirstOrThrow({ where: { headword: entries[0]!.doc!.headword } });
    const doc = await getVocabularyDocument(first.id);
    doc.mnemonic = "Edited by me";
    await saveVocabulary({ id: first.id, doc, source: "MANUAL" });
    const third = await seedVocabulary(prisma, entries);
    expect(third.skippedEdited).toBe(1);
    expect((await getVocabularyDocument(first.id)).mnemonic).toBe("Edited by me");
  });
});
