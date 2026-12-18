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
  saveVocabularyTx,
} from "@/server/vocabulary/repository";
import { listVocabulary } from "@/server/vocabulary/queries";
import { seedVocabulary } from "@/server/seed/run-seed";
import type { Actor } from "@/server/auth/types";
import { vocabularyFilterSchema } from "@/lib/vocabulary/filters";
import { draftDocument, parseVocabularyDocument } from "@/lib/vocabulary/schema";
import type { ProvenanceMap } from "@/lib/vocabulary/sections";
import { LEGACY_OWNER_ID, seedTestData } from "./helpers";

/** The claimed legacy owner: an admin, so these entries live in the shared library. */
const admin: Actor = { id: LEGACY_OWNER_ID, role: "ADMIN", aiAccess: true };

const mitigateJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../content/seed/entries/workplace/mitigate.json"), "utf8"));

describe("vocabulary CRUD", () => {
  beforeAll(async () => {
    await seedTestData(10);
  });

  it("creates a draft as INCOMPLETE with missing fields recorded", async () => {
    const r = await saveVocabulary(admin, draftDocument("serendipity"), { source: "MANUAL" });
    expect(r.status).toBe("INCOMPLETE");
    const row = await prisma.vocabulary.findUniqueOrThrow({ where: { id: r.id } });
    expect((row.missingFields as unknown[]).length).toBeGreaterThan(0);
    expect(row.completenessScore).toBeLessThan(100);
  });

  it("keeps an explicit draft as DRAFT", async () => {
    const r = await saveVocabulary(admin, draftDocument("ephemeral"), { source: "MANUAL", keepAsDraft: true });
    expect(r.status).toBe("DRAFT");
  });

  it("promotes an entry to READY when it becomes complete", async () => {
    const created = await saveVocabulary(admin, draftDocument("mitigate-copy"), { source: "MANUAL" });
    const full = parseVocabularyDocument({ ...mitigateJson, headword: "mitigate-copy" });
    const updated = await saveVocabulary(admin, full, { id: created.id, source: "MANUAL" });
    expect(updated.status).toBe("READY");
  });

  it("rejects duplicates by normalized headword", async () => {
    await expect(saveVocabulary(admin, draftDocument("  SERENDIPITY "), { source: "MANUAL" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("database constraint forbids READY status for incomplete content", async () => {
    const r = await saveVocabulary(admin, draftDocument("constraint-check"), { source: "MANUAL" });
    await expect(prisma.vocabulary.update({ where: { id: r.id }, data: { contentStatus: "READY" } })).rejects.toThrow();
  });

  it("records manual provenance for edited sections and keeps sense ids (and cards)", async () => {
    const id = (await prisma.vocabulary.findFirstOrThrow({ where: { headword: "mitigate-copy" } })).id;
    // Cards created directly (introduction is converted with the review services in Task 7).
    const sense = await prisma.vocabularySense.findFirstOrThrow({ where: { vocabularyId: id } });
    for (const kind of ["RECOGNITION", "PRODUCTION"] as const) {
      await prisma.flashcard.create({ data: { userId: admin.id, senseId: sense.id, vocabularyId: id, kind, due: new Date() } });
    }
    const cardsBefore = await prisma.flashcard.findMany({ where: { vocabularyId: id }, orderBy: { id: "asc" } });
    expect(cardsBefore).toHaveLength(2);
    const doc = await getVocabularyDocument(admin, id);
    doc.mnemonic = "My own memory tip";
    await saveVocabulary(admin, doc, { id, source: "MANUAL" });
    const row = await prisma.vocabulary.findUniqueOrThrow({ where: { id } });
    expect((row.fieldProvenance as ProvenanceMap).mnemonic?.manual).toBe(true);
    const cardsAfter = await prisma.flashcard.findMany({ where: { vocabularyId: id }, orderBy: { id: "asc" } });
    expect(cardsAfter.map((c) => c.id)).toEqual(cardsBefore.map((c) => c.id));
  });

  it("archives, restores and deletes", async () => {
    const id = (await prisma.vocabulary.findFirstOrThrow({ where: { headword: "serendipity" } })).id;
    await archiveVocabulary(admin, [id]);
    expect((await prisma.vocabulary.findUniqueOrThrow({ where: { id } })).contentStatus).toBe("ARCHIVED");
    await restoreVocabulary(admin, [id]);
    expect((await prisma.vocabulary.findUniqueOrThrow({ where: { id } })).contentStatus).toBe("INCOMPLETE");
    await deleteVocabulary(admin, [id]);
    expect(await prisma.vocabulary.findUnique({ where: { id } })).toBeNull();
  });

  it("filters and paginates the library", async () => {
    const all = await listVocabulary(admin, vocabularyFilterSchema.parse({ pageSize: 6 }));
    expect(all.items.length).toBeLessThanOrEqual(6);
    expect(all.total).toBeGreaterThan(6);
    const incomplete = await listVocabulary(admin, vocabularyFilterSchema.parse({ completeness: "incomplete" }));
    expect(incomplete.items.every((i) => i.completenessScore < 100)).toBe(true);
    const search = await listVocabulary(admin, vocabularyFilterSchema.parse({ q: "giảm thiểu" }));
    expect(search.items.some((i) => i.headword.startsWith("mitigate"))).toBe(true);
    // Case does not matter, on SQLite and on PostgreSQL alike.
    const upper = await listVocabulary(admin, vocabularyFilterSchema.parse({ q: "MITIGATE" }));
    expect(upper.items.some((i) => i.headword.startsWith("mitigate"))).toBe(true);
  });
});

describe("database seeding", () => {
  it("is idempotent and never overwrites learner edits", async () => {
    const entries = await seedTestData(5);
    const again = await seedVocabulary(prisma, entries);
    expect(again.created).toBe(0);
    expect(again.unchanged).toBe(5);

    const first = await prisma.vocabulary.findFirstOrThrow({ where: { headword: entries[0]!.doc!.headword } });
    const doc = await getVocabularyDocument(admin, first.id);
    doc.mnemonic = "Edited by me";
    await saveVocabulary(admin, doc, { id: first.id, source: "MANUAL" });
    const third = await seedVocabulary(prisma, entries);
    expect(third.skippedEdited).toBe(1);
    expect((await getVocabularyDocument(admin, first.id)).mnemonic).toBe("Edited by me");
  });

  it("writes only the shared library and keeps senses that learners have cards for", async () => {
    const entries = await seedTestData(3);
    const rows = await prisma.vocabulary.findMany();
    expect(rows.every((r) => r.ownerId === null && r.ownerScope === "shared")).toBe(true);

    // An unedited seed entry that gained a sense (e.g. an older seed version), and someone learns that sense.
    const headword = entries[0]!.doc!.headword;
    const id = await prisma.vocabulary.findFirstOrThrow({ where: { headword } }).then((r) => r.id);
    const doc = await getVocabularyDocument(admin, id);
    const extra = { ...doc.senses[0]!, id: undefined, meaningVi: "nghĩa cũ" };
    await prisma.$transaction((tx) =>
      saveVocabularyTx(tx, "system", { ...doc, senses: [...doc.senses, extra] }, { id, source: "SEED", provenance: {} }),
    );
    const sense = await prisma.vocabularySense.findFirstOrThrow({ where: { vocabularyId: id, order: doc.senses.length } });
    await prisma.flashcard.create({
      data: { userId: admin.id, senseId: sense.id, vocabularyId: id, kind: "RECOGNITION", due: new Date() },
    });

    const summary = await seedVocabulary(prisma, entries);
    expect(summary.skippedInUse.map((s) => s.reason)).toEqual(["People are learning this word; archive it instead."]);
    expect(await prisma.vocabularySense.count({ where: { vocabularyId: id } })).toBe(doc.senses.length + 1);
  });
});
