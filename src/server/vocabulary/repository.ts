import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { Actor } from "@/server/auth/types";
import { prisma, withWriteLock } from "@/server/db";
import { AppError, badRequest, conflict, notFound } from "@/server/errors";
import { assessCompleteness, type CompletenessReport } from "@/lib/vocabulary/completeness";
import type { ContentSourceKind, ContentStatus, VerificationStatus } from "@/lib/vocabulary/constants";
import { normalizedKey, normalizeDocument, type VocabularyDocument } from "@/lib/vocabulary/schema";
import { changedSections, updateProvenance, type ProvenanceMap } from "@/lib/vocabulary/sections";
import {
  actorById,
  assertCanEdit,
  assertContentEditable,
  assertSharedRemovable,
  findVisibleVocabulary,
  ownerScopeFor,
  SHARED_SCOPE,
  visibleVocabularyWhere,
  type LibraryTarget,
} from "./access";
import { documentInclude, rowToDocument, senseChildrenData, usageNoteRows } from "./mapper";
import { sameJson } from "@/lib/json";

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

/**
 * Who writes an entry: a signed-in actor (access rules apply, personal fields go to their
 * progress), or `"system"` for the seed and maintenance scripts (shared library, no checks).
 */
export type VocabularyWriter = Actor | "system";

export interface SaveVocabularyOptions {
  /** Update this entry; omitted = create. */
  id?: string;
  /** Who produced this version of the content. */
  source: ContentSourceKind;
  keepAsDraft?: boolean;
  aiModel?: string | null;
  promptVersion?: string | null;
  /** Replace provenance entirely (seed/import); otherwise changed sections are recorded. */
  provenance?: ProvenanceMap;
  verification?: VerificationStatus;
  /** Put the entry in the saving user's learning queue. */
  queue?: boolean;
  /** New entries only. Default: shared for admins, private for users. */
  scope?: LibraryTarget;
}

export interface SaveVocabularyResult {
  id: string;
  status: ContentStatus;
  report: CompletenessReport;
  created: boolean;
}

const toIds = (ids: string | string[]) => [...new Set(Array.isArray(ids) ? ids : [ids])];

export function deriveContentStatus(report: CompletenessReport, opts: { keepAsDraft: boolean; archived: boolean }): ContentStatus {
  if (opts.archived) return "ARCHIVED";
  if (opts.keepAsDraft) return "DRAFT";
  return report.ready ? "READY" : "INCOMPLETE";
}

/** Topics are global and admin-managed: a USER may only pick an existing one. */
async function resolveTopicId(tx: Tx, name: string | null, categoryKey: string | null, canCreate: boolean): Promise<string | null> {
  if (!name) return null;
  if (!canCreate) {
    const existing = await tx.topic.findUnique({ where: { name }, select: { id: true } });
    if (!existing) throw badRequest(`The topic "${name}" does not exist. Choose one of the existing topics.`);
    return existing.id;
  }
  const topic = await tx.topic.upsert({
    where: { name },
    create: { name, categoryKey },
    update: {},
  });
  return topic.id;
}

/**
 * Tag for an entry in `entryScope`. Shared entries use shared tags; private entries reuse a
 * shared tag of that name when there is one, else a tag in the owner's own scope.
 */
async function tagIdFor(tx: Tx, entryScope: string, name: string): Promise<string> {
  if (entryScope !== SHARED_SCOPE) {
    const shared = await tx.tag.findUnique({ where: { ownerScope_name: { ownerScope: SHARED_SCOPE, name } }, select: { id: true } });
    if (shared) return shared.id;
  }
  const tag = await tx.tag.upsert({
    where: { ownerScope_name: { ownerScope: entryScope, name } },
    create: { ownerScope: entryScope, name },
    update: {},
  });
  return tag.id;
}

async function writeSenses(
  tx: Tx,
  vocabularyId: string,
  doc: VocabularyDocument,
  provenance: ProvenanceMap,
  opts: { shared: boolean },
): Promise<void> {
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
    // Removing a sense of a shared entry would delete other learners' cards with it.
    if (opts.shared) await assertSharedRemovable(vocabularyId, [...unmatched.keys()], tx);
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

/** Ensure `userId` has recognition + production cards for every sense of an introduced entry. */
export async function ensureCardsForVocabulary(tx: Tx, userId: string, vocabularyId: string, now = new Date()): Promise<number> {
  const senses = await tx.vocabularySense.findMany({ where: { vocabularyId }, include: { flashcards: { where: { userId } } } });
  let created = 0;
  for (const sense of senses) {
    for (const kind of ["RECOGNITION", "PRODUCTION"] as const) {
      if (!sense.flashcards.some((c) => c.kind === kind)) {
        await tx.flashcard.create({ data: { userId, senseId: sense.id, vocabularyId, kind, due: now } });
        created++;
      }
    }
  }
  return created;
}

/** Store the saving user's queue flag and source context (personal, in VocabularyProgress). */
async function syncPersonalFields(tx: Tx, userId: string, vocabularyId: string, input: { queue?: boolean; sourceContext: string | null }) {
  const where = { userId_vocabularyId: { userId, vocabularyId } };
  const current = await tx.vocabularyProgress.findUnique({ where, select: { sourceContext: true } });
  const data: { queuedAt?: Date; sourceContext?: string | null } = {};
  if (input.queue) data.queuedAt = new Date();
  if ((current?.sourceContext ?? null) !== input.sourceContext) data.sourceContext = input.sourceContext;
  if (Object.keys(data).length === 0) return;
  await tx.vocabularyProgress.upsert({ where, create: { userId, vocabularyId, weakReasons: [], ...data }, update: data });
}

/**
 * Create or update an entry inside an existing transaction (no locking).
 * An actor needs edit rights on an existing entry (404 / 403); a new entry goes to the shared
 * library for admins and to the actor's private scope for users (`opts.scope` overrides).
 */
export async function saveVocabularyTx(
  tx: Tx,
  writer: VocabularyWriter,
  input: VocabularyDocument,
  opts: SaveVocabularyOptions,
): Promise<SaveVocabularyResult> {
  const actor = writer === "system" ? null : writer;
  const doc = normalizeDocument(input);
  const key = normalizedKey(doc.headword);
  const report = assessCompleteness(doc);

  if (opts.id && actor) await assertContentEditable(actor, opts.id, tx);
  const existing = opts.id ? await tx.vocabulary.findUnique({ where: { id: opts.id }, include: documentInclude }) : null;
  if (opts.id && !existing) throw notFound("Vocabulary");

  const ownerScope = existing
    ? existing.ownerScope
    : actor
      ? ownerScopeFor(actor, opts.scope ?? (actor.role === "ADMIN" ? "shared" : "private"))
      : SHARED_SCOPE;
  const shared = ownerScope === SHARED_SCOPE;

  const clash = await tx.vocabulary.findUnique({
    where: { ownerScope_normalizedKey: { ownerScope, normalizedKey: key } },
    select: { id: true, headword: true },
  });
  if (clash && clash.id !== opts.id) {
    throw conflict(`"${clash.headword}" is already in ${shared ? "the shared library" : "your library"}`, { existingId: clash.id });
  }
  // A private copy of a shared word the user can already see would only duplicate it.
  if (actor && !shared && existing?.normalizedKey !== key) {
    const visibleShared = await tx.vocabulary.findFirst({
      where: { AND: [{ ownerScope: SHARED_SCOPE, normalizedKey: key }, visibleVocabularyWhere(actor)] },
      select: { id: true, headword: true },
    });
    if (visibleShared) {
      throw conflict(`"${visibleShared.headword}" is already in the shared library`, { existingId: visibleShared.id });
    }
  }

  const before = existing ? rowToDocument(existing) : null;
  const changed = changedSections(before, doc);
  const currentProvenance = (existing?.fieldProvenance ?? {}) as ProvenanceMap;
  const provenance = opts.provenance ?? updateProvenance(currentProvenance, changed, opts.source, opts.aiModel ?? null);
  // Content changed by AI or an import is no longer what the learner verified.
  const verification: VerificationStatus | undefined =
    opts.verification ?? (existing && (opts.source === "AI" || opts.source === "IMPORT") && changed.length > 0 ? "UNREVIEWED" : undefined);

  const keepAsDraft = opts.keepAsDraft ?? existing?.keepAsDraft ?? false;
  const status = deriveContentStatus(report, { keepAsDraft, archived: existing?.contentStatus === "ARCHIVED" });
  const topicId = await resolveTopicId(tx, doc.topic, doc.category, !actor || actor.role === "ADMIN");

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
    contentStatus: status,
    keepAsDraft,
    completenessScore: report.score,
    missingFields: report.errors as unknown as Prisma.InputJsonValue,
    fieldProvenance: provenance as Prisma.InputJsonValue,
    ...(opts.aiModel !== undefined ? { aiModel: opts.aiModel } : {}),
    ...(opts.promptVersion !== undefined ? { promptVersion: opts.promptVersion } : {}),
    ...(verification ? { verification } : {}),
  };

  const vocabulary = existing
    ? await tx.vocabulary.update({ where: { id: existing.id }, data: scalar })
    : await tx.vocabulary.create({
        data: { ...scalar, contentSource: opts.source, ownerScope, ownerId: shared ? null : ownerScope },
      });
  const id = vocabulary.id;

  await tx.pronunciation.deleteMany({ where: { vocabularyId: id } });
  const prons = (["UK", "US"] as const)
    .map((accent) => ({ accent, ipa: doc.pronunciation[accent === "UK" ? "uk" : "us"] }))
    .filter((p): p is { accent: "UK" | "US"; ipa: string } => !!p.ipa);
  if (prons.length) await tx.pronunciation.createMany({ data: prons.map((p) => ({ ...p, vocabularyId: id })) });

  await writeSenses(tx, id, doc, provenance, { shared: shared && !!existing });

  await tx.wordFamily.deleteMany({ where: { vocabularyId: id } });
  if (doc.wordFamily.length)
    await tx.wordFamily.createMany({ data: doc.wordFamily.map((w, order) => ({ ...w, order, vocabularyId: id })) });

  await tx.usageNote.deleteMany({ where: { vocabularyId: id } });
  const notes = usageNoteRows(doc);
  if (notes.length) await tx.usageNote.createMany({ data: notes.map((n) => ({ ...n, vocabularyId: id })) });

  await tx.vocabularyTag.deleteMany({ where: { vocabularyId: id } });
  for (const name of [...new Set(doc.tags.map((t) => t.toLowerCase()))]) {
    await tx.vocabularyTag.create({ data: { vocabularyId: id, tagId: await tagIdFor(tx, ownerScope, name) } });
  }

  if (actor) await syncPersonalFields(tx, actor.id, id, { queue: opts.queue, sourceContext: doc.sourceContext });

  return { id, status, report, created: !existing };
}

export async function saveVocabulary(actor: Actor, doc: VocabularyDocument, opts: SaveVocabularyOptions): Promise<SaveVocabularyResult> {
  return withWriteLock(() => prisma.$transaction((tx) => saveVocabularyTx(tx, actor, doc, opts), { timeout: 30_000 }));
}

/** The document as `actor` sees it (their own source context included). */
export async function getVocabularyDocument(actor: Actor, id: string): Promise<VocabularyDocument> {
  await findVisibleVocabulary(actor, id, { readable: true });
  const [row, progress] = await Promise.all([
    prisma.vocabulary.findUnique({ where: { id }, include: documentInclude }),
    prisma.vocabularyProgress.findUnique({
      where: { userId_vocabularyId: { userId: actor.id, vocabularyId: id } },
      select: { sourceContext: true },
    }),
  ]);
  if (!row) throw notFound("Vocabulary");
  return rowToDocument(row, { sourceContext: progress?.sourceContext ?? null });
}

const headwordSelect = { id: true, headword: true, contentStatus: true, ownerId: true } as const;

/** The actor's own entry for this headword, else the shared one when the actor can see it. */
export async function findVocabularyByHeadword(actor: Actor, headword: string) {
  const key = normalizedKey(headword);
  const own = await prisma.vocabulary.findUnique({
    where: { ownerScope_normalizedKey: { ownerScope: actor.id, normalizedKey: key } },
    select: headwordSelect,
  });
  if (own) return own;
  return prisma.vocabulary.findFirst({
    where: { AND: [{ ownerScope: SHARED_SCOPE, normalizedKey: key }, visibleVocabularyWhere(actor)] },
    select: headwordSelect,
  });
}

/** Bulk lookup of which headwords the actor can already see (own entries win over shared ones). */
export async function existingHeadwords(actor: Actor, words: string[]): Promise<Map<string, { id: string; status: ContentStatus }>> {
  const keys = [...new Set(words.map(normalizedKey))];
  if (keys.length === 0) return new Map();
  const rows = await prisma.vocabulary.findMany({
    where: { AND: [{ normalizedKey: { in: keys } }, visibleVocabularyWhere(actor)] },
    select: { id: true, normalizedKey: true, contentStatus: true, ownerId: true },
  });
  const result = new Map<string, { id: string; status: ContentStatus }>();
  for (const r of rows) {
    if (!result.has(r.normalizedKey) || r.ownerId) result.set(r.normalizedKey, { id: r.id, status: r.contentStatus as ContentStatus });
  }
  return result;
}

type PersonalData = {
  isFavorite?: boolean;
  personalNotes?: string | null;
  queuedAt?: Date | null;
  hiddenAt?: Date | null;
  sourceContext?: string | null;
};

/** Upsert the user's own progress row for an entry they can see (no edit rights needed). */
async function writePersonal(userId: string, vocabularyId: string, data: PersonalData) {
  return withWriteLock(async () => {
    await findVisibleVocabulary(await actorById(userId), vocabularyId, { readable: true });
    return prisma.vocabularyProgress.upsert({
      where: { userId_vocabularyId: { userId, vocabularyId } },
      create: { userId, vocabularyId, weakReasons: [], ...data },
      update: data,
      select: { vocabularyId: true, isFavorite: true, personalNotes: true, queuedAt: true, hiddenAt: true },
    });
  });
}

export async function setFavorite(userId: string, vocabularyId: string, isFavorite: boolean) {
  const r = await writePersonal(userId, vocabularyId, { isFavorite });
  return { id: r.vocabularyId, isFavorite: r.isFavorite };
}

export async function setPersonalNotes(userId: string, vocabularyId: string, personalNotes: string | null) {
  const r = await writePersonal(userId, vocabularyId, { personalNotes: personalNotes?.trim() || null });
  return { id: r.vocabularyId };
}

/**
 * Queue (or unqueue) an entry for the user. `sourceContext`, when given, becomes their own context
 * for the word (spec §7.4: importing or quick-adding a shared word keeps the pasted context).
 */
export async function setQueued(userId: string, vocabularyId: string, queued: boolean, opts: { sourceContext?: string | null } = {}) {
  const context = opts.sourceContext?.trim();
  const r = await writePersonal(userId, vocabularyId, {
    queuedAt: queued ? new Date() : null,
    ...(context ? { sourceContext: context } : {}),
  });
  return { id: r.vocabularyId, queuedAt: r.queuedAt };
}

/** "Don't teach me this word any more" — personal, never touches the entry. */
export async function setHidden(userId: string, vocabularyId: string, hidden: boolean) {
  const r = await writePersonal(userId, vocabularyId, { hiddenAt: hidden ? new Date() : null });
  return { id: r.vocabularyId, hidden: r.hiddenAt !== null };
}

export async function setVerification(actor: Actor, id: string, verification: VerificationStatus) {
  return withWriteLock(async () => {
    await assertContentEditable(actor, id);
    return prisma.vocabulary.update({ where: { id }, data: { verification }, select: { id: true } });
  });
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
    status !== row.contentStatus || report.score !== row.completenessScore || !sameJson(report.errors, row.missingFields ?? []);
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

export async function archiveVocabulary(actor: Actor, ids: string | string[]) {
  const list = toIds(ids);
  return withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      for (const id of list) await assertContentEditable(actor, id, tx);
      return tx.vocabulary.updateMany({ where: { id: { in: list } }, data: { contentStatus: "ARCHIVED", archivedAt: new Date() } });
    }),
  );
}

export async function restoreVocabulary(actor: Actor, ids: string | string[]) {
  const list = toIds(ids);
  return withWriteLock(async () => {
    await prisma.$transaction(async (tx) => {
      for (const id of list) await assertContentEditable(actor, id, tx);
      for (const id of list) {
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
    return { count: list.length };
  });
}

/**
 * Throws unless `actor` may permanently delete every entry: edit rights (404 / 403), and for
 * shared entries nobody may have cards or reviews, and nobody but `actor` personal data (409).
 * Routes call it before the safety backup.
 */
export async function assertVocabularyDeletable(actor: Actor, ids: string | string[], db: Db = prisma): Promise<void> {
  for (const id of toIds(ids)) {
    const row = await findVisibleVocabulary(actor, id, { db });
    assertCanEdit(actor, row);
    if (row.ownerId === null) await assertSharedRemovable(id, undefined, db, { actorId: actor.id });
  }
}

export async function deleteVocabulary(actor: Actor, ids: string | string[]) {
  const list = toIds(ids);
  if (list.length === 0) throw new AppError("BAD_REQUEST", "Nothing selected");
  return withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      await assertVocabularyDeletable(actor, list, tx);
      return tx.vocabulary.deleteMany({ where: { id: { in: list } } });
    }),
  );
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

/**
 * Bulk edit. Content changes (category, CEFR, priority, tags) need edit rights on every entry;
 * favourite, queue and collections are the actor's own and need only visibility.
 */
export async function bulkUpdateVocabulary(actor: Actor, input: BulkUpdateInput) {
  const ids = toIds(input.ids);
  return withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      const contentChanged = input.category !== undefined || input.cefr !== undefined || input.priority !== undefined;
      const needsEdit = contentChanged || (input.addTags?.length ?? 0) > 0;
      const rows = [];
      for (const id of ids) {
        const row = await findVisibleVocabulary(actor, id, { db: tx, readable: !needsEdit });
        if (needsEdit) assertCanEdit(actor, row);
        rows.push(row);
      }

      const data: Prisma.VocabularyUpdateManyMutationInput & { categoryKey?: string | null } = {};
      if (input.category !== undefined) data.categoryKey = input.category;
      if (input.cefr !== undefined) data.cefr = input.cefr;
      if (input.priority !== undefined) data.priority = input.priority;
      if (contentChanged) {
        // A bulk edit of basics is a manual edit (the seed must not overwrite it), and
        // completeness/status must follow the new values (e.g. clearing CEFR cannot leave an entry READY).
        const current = await tx.vocabulary.findMany({ where: { id: { in: ids } }, select: { id: true, fieldProvenance: true } });
        for (const row of current) {
          const provenance = updateProvenance((row.fieldProvenance ?? {}) as ProvenanceMap, ["basics"], "MANUAL");
          await tx.vocabulary.update({ where: { id: row.id }, data: { ...data, fieldProvenance: provenance as Prisma.InputJsonValue } });
          await recomputeStatus(row.id, tx);
        }
      }

      const personal: PersonalData = {};
      if (input.favorite !== undefined) personal.isFavorite = input.favorite;
      if (input.queue !== undefined) personal.queuedAt = input.queue ? new Date() : null;
      if (Object.keys(personal).length) {
        for (const vocabularyId of ids) {
          await tx.vocabularyProgress.upsert({
            where: { userId_vocabularyId: { userId: actor.id, vocabularyId } },
            create: { userId: actor.id, vocabularyId, weakReasons: [], ...personal },
            update: personal,
          });
        }
      }

      for (const name of input.addTags ?? []) {
        for (const row of rows) {
          const tagId = await tagIdFor(tx, row.ownerScope, name.toLowerCase());
          await tx.vocabularyTag.upsert({
            where: { vocabularyId_tagId: { vocabularyId: row.id, tagId } },
            create: { vocabularyId: row.id, tagId },
            update: {},
          });
        }
      }
      if (input.addToCollection) {
        const collection = await tx.collection.upsert({
          where: { userId_name: { userId: actor.id, name: input.addToCollection } },
          create: { userId: actor.id, name: input.addToCollection },
          update: {},
        });
        for (const vocabularyId of ids) {
          await tx.collectionItem.upsert({
            where: { collectionId_vocabularyId: { collectionId: collection.id, vocabularyId } },
            create: { collectionId: collection.id, vocabularyId },
            update: {},
          });
        }
      }
      return { count: ids.length };
    }),
  );
}
