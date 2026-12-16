import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { AppError, conflict, notFound } from "@/server/errors";
import { assessCompleteness, type CompletenessReport } from "@/lib/vocabulary/completeness";
import type { ContentSourceKind, ContentStatus, VerificationStatus } from "@/lib/vocabulary/constants";
import { normalizedKey, normalizeDocument, type VocabularyDocument } from "@/lib/vocabulary/schema";
import { changedSections, updateProvenance, type ProvenanceMap } from "@/lib/vocabulary/sections";
import { documentInclude, rowToDocument, senseChildrenData, usageNoteRows } from "./mapper";

type Tx = Prisma.TransactionClient;

export interface SaveVocabularyInput {
  id?: string;
  doc: VocabularyDocument;
  /** Who produced this version of the content. */
  source: ContentSourceKind;
  keepAsDraft?: boolean;
  aiModel?: string | null;
  promptVersion?: string | null;
  /** Replace provenance entirely (seed/import); otherwise changed sections are recorded. */
  provenance?: ProvenanceMap;
  verification?: VerificationStatus;
  /** Currently ignored: queuedAt moved to per-user VocabularyProgress; per-user handling is restored in Task 6. */
  queue?: boolean;
}

export interface SaveVocabularyResult {
  id: string;
  status: ContentStatus;
  report: CompletenessReport;
  created: boolean;
}

export function deriveContentStatus(report: CompletenessReport, opts: { keepAsDraft: boolean; archived: boolean }): ContentStatus {
  if (opts.archived) return "ARCHIVED";
  if (opts.keepAsDraft) return "DRAFT";
  return report.ready ? "READY" : "INCOMPLETE";
}

async function resolveTopicId(tx: Tx, name: string | null, categoryKey: string | null): Promise<string | null> {
  if (!name) return null;
  const topic = await tx.topic.upsert({
    where: { name },
    create: { name, categoryKey },
    update: {},
  });
  return topic.id;
}

async function writeSenses(tx: Tx, vocabularyId: string, doc: VocabularyDocument, provenance: ProvenanceMap): Promise<void> {
  const existing = await tx.vocabularySense.findMany({ where: { vocabularyId }, orderBy: { order: "asc" } });
  const unmatched = new Map(existing.map((s) => [s.id, s]));
  const assignments: (string | null)[] = doc.senses.map((s) => {
    if (s.id && unmatched.has(s.id)) {
      unmatched.delete(s.id);
      return s.id;
    }
    return null;
  });
  // Senses without an id reuse remaining existing senses in order (keeps card history on edits).
  const leftovers = [...unmatched.values()];
  for (let i = 0; i < assignments.length; i++) {
    if (assignments[i] === null && leftovers.length > 0 && !doc.senses[i]!.id) {
      const reuse = leftovers.shift()!;
      unmatched.delete(reuse.id);
      assignments[i] = reuse.id;
    }
  }
  if (unmatched.size > 0) {
    await tx.vocabularySense.deleteMany({ where: { id: { in: [...unmatched.keys()] } } });
  }
  // Move kept senses out of the way of the (vocabularyId, order) unique constraint.
  for (const [i, id] of assignments.entries()) {
    if (id) await tx.vocabularySense.update({ where: { id }, data: { order: -1 - i } });
  }

  const sources = {
    synonyms: provenance.synonyms?.source ?? "MANUAL",
    collocations: provenance.collocations?.source ?? "MANUAL",
    examples: provenance.examples?.source ?? "MANUAL",
  } as const;

  for (const [order, sense] of doc.senses.entries()) {
    const fields = {
      order,
      partOfSpeech: sense.partOfSpeech,
      grammar: sense.grammar as Prisma.InputJsonValue,
      meaningVi: sense.meaningVi,
      definitionEn: sense.definitionEn,
      senseNoteVi: sense.senseNoteVi,
      synonymException: sense.synonymException,
      collocationException: sense.collocationException,
    };
    const id = assignments[order];
    let senseId: string;
    if (id) {
      await tx.vocabularySense.update({ where: { id }, data: fields });
      await Promise.all([
        tx.exampleSentence.deleteMany({ where: { senseId: id } }),
        tx.synonym.deleteMany({ where: { senseId: id } }),
        tx.antonym.deleteMany({ where: { senseId: id } }),
        tx.collocation.deleteMany({ where: { senseId: id } }),
      ]);
      senseId = id;
    } else {
      const created = await tx.vocabularySense.create({ data: { ...fields, vocabularyId } });
      senseId = created.id;
    }
    const children = senseChildrenData(sense, sources);
    if (children.examples.length) await tx.exampleSentence.createMany({ data: children.examples.map((e) => ({ ...e, senseId })) });
    if (children.synonyms.length) await tx.synonym.createMany({ data: children.synonyms.map((e) => ({ ...e, senseId })) });
    if (children.antonyms.length) await tx.antonym.createMany({ data: children.antonyms.map((e) => ({ ...e, senseId })) });
    if (children.collocations.length) await tx.collocation.createMany({ data: children.collocations.map((e) => ({ ...e, senseId })) });
  }
}

/** Ensure an introduced entry has recognition + production cards for every sense. */
export async function ensureCardsForVocabulary(tx: Tx, vocabularyId: string, now = new Date()): Promise<number> {
  const senses = await tx.vocabularySense.findMany({ where: { vocabularyId }, include: { flashcards: true } });
  let created = 0;
  for (const sense of senses) {
    for (const kind of ["RECOGNITION", "PRODUCTION"] as const) {
      if (!sense.flashcards.some((c) => c.kind === kind)) {
        await tx.flashcard.create({ data: { senseId: sense.id, vocabularyId, kind, due: now } });
        created++;
      }
    }
  }
  return created;
}

/** Create or update an entry inside an existing transaction (no locking). */
export async function saveVocabularyTx(tx: Tx, input: SaveVocabularyInput): Promise<SaveVocabularyResult> {
  const doc = normalizeDocument(input.doc);
  const key = normalizedKey(doc.headword);
  const report = assessCompleteness(doc);

  const existing = input.id ? await tx.vocabulary.findUnique({ where: { id: input.id }, include: documentInclude }) : null;
  if (input.id && !existing) throw notFound("Vocabulary");

  const clash = await tx.vocabulary.findUnique({
    where: { ownerScope_normalizedKey: { ownerScope: "shared", normalizedKey: key } },
    select: { id: true, headword: true },
  });
  if (clash && clash.id !== input.id) {
    throw conflict(`"${clash.headword}" is already in your library`, { existingId: clash.id });
  }

  const before = existing ? rowToDocument(existing) : null;
  const changed = changedSections(before, doc);
  const currentProvenance = (existing?.fieldProvenance ?? {}) as ProvenanceMap;
  const provenance = input.provenance ?? updateProvenance(currentProvenance, changed, input.source, input.aiModel ?? null);
  // Content changed by AI or an import is no longer what the learner verified.
  const verification: VerificationStatus | undefined =
    input.verification ??
    (existing && (input.source === "AI" || input.source === "IMPORT") && changed.length > 0 ? "UNREVIEWED" : undefined);

  const keepAsDraft = input.keepAsDraft ?? existing?.keepAsDraft ?? false;
  const status = deriveContentStatus(report, { keepAsDraft, archived: existing?.contentStatus === "ARCHIVED" });
  const topicId = await resolveTopicId(tx, doc.topic, doc.category);

  const scalar = {
    headword: doc.headword,
    normalizedKey: key,
    lemma: doc.lemma,
    type: doc.type,
    cefr: doc.cefr,
    cefrEstimated: doc.cefrSource !== "REFERENCE",
    categoryKey: doc.category,
    topicId,
    subtopic: doc.subtopic,
    priority: doc.priority,
    formality: doc.formality,
    registerNote: doc.registerNote,
    ukUsNote: doc.ukUsNote,
    mnemonic: doc.mnemonic,
    // doc.sourceContext is not stored here any more (it is per user now); per-user handling is restored in Task 6.
    contentStatus: status,
    keepAsDraft,
    completenessScore: report.score,
    missingFields: report.errors as unknown as Prisma.InputJsonValue,
    fieldProvenance: provenance as Prisma.InputJsonValue,
    ...(input.aiModel !== undefined ? { aiModel: input.aiModel } : {}),
    ...(input.promptVersion !== undefined ? { promptVersion: input.promptVersion } : {}),
    ...(verification ? { verification } : {}),
  };

  const vocabulary = existing
    ? await tx.vocabulary.update({ where: { id: existing.id }, data: scalar })
    : await tx.vocabulary.create({ data: { ...scalar, contentSource: input.source } });
  const id = vocabulary.id;

  await tx.pronunciation.deleteMany({ where: { vocabularyId: id } });
  const prons = (["UK", "US"] as const)
    .map((accent) => ({ accent, ipa: doc.pronunciation[accent === "UK" ? "uk" : "us"] }))
    .filter((p): p is { accent: "UK" | "US"; ipa: string } => !!p.ipa);
  if (prons.length) await tx.pronunciation.createMany({ data: prons.map((p) => ({ ...p, vocabularyId: id })) });

  await writeSenses(tx, id, doc, provenance);

  await tx.wordFamily.deleteMany({ where: { vocabularyId: id } });
  if (doc.wordFamily.length)
    await tx.wordFamily.createMany({ data: doc.wordFamily.map((w, order) => ({ ...w, order, vocabularyId: id })) });

  await tx.usageNote.deleteMany({ where: { vocabularyId: id } });
  const notes = usageNoteRows(doc);
  if (notes.length) await tx.usageNote.createMany({ data: notes.map((n) => ({ ...n, vocabularyId: id })) });

  await tx.vocabularyTag.deleteMany({ where: { vocabularyId: id } });
  for (const name of [...new Set(doc.tags.map((t) => t.toLowerCase()))]) {
    const tag = await tx.tag.upsert({
      where: { ownerScope_name: { ownerScope: "shared", name } },
      create: { ownerScope: "shared", name },
      update: {},
    });
    await tx.vocabularyTag.create({ data: { vocabularyId: id, tagId: tag.id } });
  }

  return { id, status, report, created: !existing };
}

export async function saveVocabulary(input: SaveVocabularyInput): Promise<SaveVocabularyResult> {
  return withWriteLock(() => prisma.$transaction((tx) => saveVocabularyTx(tx, input), { timeout: 30_000 }));
}

export async function getVocabularyDocument(id: string): Promise<VocabularyDocument> {
  const row = await prisma.vocabulary.findUnique({ where: { id }, include: documentInclude });
  if (!row) throw notFound("Vocabulary");
  return rowToDocument(row);
}

export async function findVocabularyByHeadword(headword: string) {
  return prisma.vocabulary.findUnique({
    where: { normalizedKey: normalizedKey(headword) },
    select: { id: true, headword: true, contentStatus: true },
  });
}

/** Bulk lookup of which headwords already exist (for synonyms, imports and links). */
export async function existingHeadwords(words: string[]): Promise<Map<string, { id: string; status: ContentStatus }>> {
  const keys = [...new Set(words.map(normalizedKey))];
  if (keys.length === 0) return new Map();
  const rows = await prisma.vocabulary.findMany({
    where: { normalizedKey: { in: keys } },
    select: { id: true, normalizedKey: true, contentStatus: true },
  });
  return new Map(rows.map((r) => [r.normalizedKey, { id: r.id, status: r.contentStatus as ContentStatus }]));
}

export async function setFavorite(id: string, isFavorite: boolean) {
  return withWriteLock(() => prisma.vocabulary.update({ where: { id }, data: { isFavorite }, select: { id: true, isFavorite: true } }));
}

export async function setPersonalNotes(id: string, personalNotes: string | null) {
  return withWriteLock(() =>
    prisma.vocabulary.update({ where: { id }, data: { personalNotes: personalNotes?.trim() || null }, select: { id: true } }),
  );
}

export async function setQueued(id: string, queued: boolean) {
  return withWriteLock(() =>
    prisma.vocabulary.update({ where: { id }, data: { queuedAt: queued ? new Date() : null }, select: { id: true, queuedAt: true } }),
  );
}

export async function setVerification(id: string, verification: VerificationStatus) {
  return withWriteLock(() => prisma.vocabulary.update({ where: { id }, data: { verification }, select: { id: true } }));
}

/**
 * Recompute completeness and content status from the stored content (after bulk edits,
 * restores or rule changes). The row is only written when something changed, so
 * `updatedAt` stays meaningful.
 */
export async function recomputeStatus(id: string, tx: Tx = prisma as unknown as Tx) {
  const row = await tx.vocabulary.findUnique({ where: { id }, include: documentInclude });
  if (!row) throw notFound("Vocabulary");
  const report = assessCompleteness(rowToDocument(row));
  const status = deriveContentStatus(report, { keepAsDraft: row.keepAsDraft, archived: row.contentStatus === "ARCHIVED" });
  const changed =
    status !== row.contentStatus ||
    report.score !== row.completenessScore ||
    JSON.stringify(report.errors) !== JSON.stringify(row.missingFields ?? []);
  if (changed) {
    await tx.vocabulary.update({
      where: { id },
      data: { contentStatus: status, completenessScore: report.score, missingFields: report.errors as unknown as Prisma.InputJsonValue },
    });
  }
  return { status, report, changed, previousStatus: row.contentStatus as ContentStatus };
}

/**
 * Revalidate every entry against the current completeness rules (e.g. after the
 * rules or the seed change). Runs in small transactions; returns how many rows changed.
 */
export async function revalidateAllContent(db: PrismaClient = prisma): Promise<{ checked: number; changed: number; demoted: number }> {
  const ids = (await db.vocabulary.findMany({ select: { id: true }, orderBy: { id: "asc" } })).map((r) => r.id);
  let changed = 0;
  let demoted = 0;
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    await withWriteLock(() =>
      db.$transaction(
        async (tx) => {
          for (const id of chunk) {
            const r = await recomputeStatus(id, tx as Tx);
            if (r.changed) changed++;
            if (r.previousStatus === "READY" && r.status !== "READY") demoted++;
          }
        },
        { timeout: 60_000 },
      ),
    );
  }
  return { checked: ids.length, changed, demoted };
}

export async function archiveVocabulary(ids: string[]) {
  return withWriteLock(() =>
    prisma.vocabulary.updateMany({ where: { id: { in: ids } }, data: { contentStatus: "ARCHIVED", archivedAt: new Date() } }),
  );
}

export async function restoreVocabulary(ids: string[]) {
  return withWriteLock(async () => {
    await prisma.$transaction(async (tx) => {
      for (const id of ids) {
        const row = await tx.vocabulary.findUnique({ where: { id }, include: documentInclude });
        if (!row) continue;
        const report = assessCompleteness(rowToDocument(row));
        await tx.vocabulary.update({
          where: { id },
          data: {
            archivedAt: null,
            contentStatus: deriveContentStatus(report, { keepAsDraft: row.keepAsDraft, archived: false }),
            completenessScore: report.score,
          },
        });
      }
    });
    return { count: ids.length };
  });
}

export async function deleteVocabulary(ids: string[]) {
  if (ids.length === 0) throw new AppError("BAD_REQUEST", "Nothing selected");
  return withWriteLock(() => prisma.vocabulary.deleteMany({ where: { id: { in: ids } } }));
}

export interface BulkUpdateInput {
  ids: string[];
  category?: string | null;
  cefr?: string | null;
  priority?: number;
  favorite?: boolean;
  addTags?: string[];
  addToCollection?: string;
  queue?: boolean;
}

export async function bulkUpdateVocabulary(input: BulkUpdateInput) {
  return withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      const data: Prisma.VocabularyUpdateManyMutationInput & { categoryKey?: string | null } = {};
      if (input.category !== undefined) data.categoryKey = input.category;
      if (input.cefr !== undefined) data.cefr = input.cefr;
      if (input.priority !== undefined) data.priority = input.priority;
      if (input.favorite !== undefined) data.isFavorite = input.favorite;
      if (input.queue !== undefined) data.queuedAt = input.queue ? new Date() : null;
      const contentChanged = input.category !== undefined || input.cefr !== undefined || input.priority !== undefined;
      if (contentChanged) {
        // A learner's bulk edit of basics is a manual edit (the seed must not overwrite it), and
        // completeness/status must follow the new values (e.g. clearing CEFR cannot leave an entry READY).
        const rows = await tx.vocabulary.findMany({ where: { id: { in: input.ids } }, select: { id: true, fieldProvenance: true } });
        for (const row of rows) {
          const provenance = updateProvenance((row.fieldProvenance ?? {}) as ProvenanceMap, ["basics"], "MANUAL");
          await tx.vocabulary.update({ where: { id: row.id }, data: { ...data, fieldProvenance: provenance as Prisma.InputJsonValue } });
          await recomputeStatus(row.id, tx);
        }
      } else if (Object.keys(data).length) {
        await tx.vocabulary.updateMany({ where: { id: { in: input.ids } }, data });
      }
      for (const name of input.addTags ?? []) {
        const tag = await tx.tag.upsert({ where: { name: name.toLowerCase() }, create: { name: name.toLowerCase() }, update: {} });
        for (const vocabularyId of input.ids) {
          await tx.vocabularyTag.upsert({
            where: { vocabularyId_tagId: { vocabularyId, tagId: tag.id } },
            create: { vocabularyId, tagId: tag.id },
            update: {},
          });
        }
      }
      if (input.addToCollection) {
        const collection = await tx.collection.upsert({
          where: { name: input.addToCollection },
          create: { name: input.addToCollection },
          update: {},
        });
        for (const vocabularyId of input.ids) {
          await tx.collectionItem.upsert({
            where: { collectionId_vocabularyId: { collectionId: collection.id, vocabularyId } },
            create: { collectionId: collection.id, vocabularyId },
            update: {},
          });
        }
      }
      return { count: input.ids.length };
    }),
  );
}
