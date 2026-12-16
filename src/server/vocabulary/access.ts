import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { Actor } from "@/server/auth/types";
import { prisma } from "@/server/db";
import { conflict, forbidden, notFound } from "@/server/errors";

/**
 * Who may see and change a vocabulary entry (spec §7.4).
 *
 * - Shared library: `ownerId = null`, `ownerScope = "shared"`, curated by admins. A USER sees
 *   only READY, non-archived shared entries; an ADMIN sees every shared entry.
 * - Private entries: `ownerId = ownerScope = <userId>`, visible and editable by their owner only
 *   (admins included: an admin does not see other users' private entries).
 * - Content edits (edit, delete, archive, AI completion, verification) need edit rights;
 *   personal fields in VocabularyProgress (favourite, notes, queue, hide) only visibility.
 */

export const SHARED_SCOPE = "shared";
export type LibraryTarget = "shared" | "private";
type Db = PrismaClient | Prisma.TransactionClient;

export function visibleVocabularyWhere(actor: Actor): Prisma.VocabularyWhereInput {
  if (actor.role === "ADMIN") return { OR: [{ ownerScope: SHARED_SCOPE }, { ownerId: actor.id }] };
  return { OR: [{ ownerScope: SHARED_SCOPE, contentStatus: "READY", archivedAt: null }, { ownerId: actor.id }] };
}

/**
 * Visible entries plus shared entries the learner already has cards for. An archived (or
 * demoted) shared word is no longer introduced, but whoever learns it keeps reviewing it, so
 * single-entry reads (detail, learning history, review screens) and personal fields use this.
 */
export function readableVocabularyWhere(actor: Actor): Prisma.VocabularyWhereInput {
  return { OR: [visibleVocabularyWhere(actor), { ownerScope: SHARED_SCOPE, flashcards: { some: { userId: actor.id } } }] };
}

/** The `ownerScope` for a new entry. Only admins write to the shared library. */
export function ownerScopeFor(actor: Actor, target: LibraryTarget): string {
  if (target === "private") return actor.id;
  if (actor.role !== "ADMIN") throw forbidden("FORBIDDEN", "Only administrators can add words to the shared library.");
  return SHARED_SCOPE;
}

export function canEditContent(actor: Actor, v: { ownerId: string | null }): boolean {
  return v.ownerId === null ? actor.role === "ADMIN" : v.ownerId === actor.id;
}

/** Role and AI flag of a user, for services that are only given a user id but must apply visibility. */
export async function actorById(userId: string, db: Db = prisma): Promise<Actor> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, role: true, aiAccess: true } });
  if (!user) throw notFound("User");
  return { id: user.id, role: user.role === "ADMIN" ? "ADMIN" : "USER", aiAccess: user.aiAccess };
}

/** The entry if `actor` can see it (else 404). `readable` also admits shared entries the actor has cards for. */
export async function findVisibleVocabulary(actor: Actor, vocabularyId: string, opts: { readable?: boolean; db?: Db } = {}) {
  const db = opts.db ?? prisma;
  const row = await db.vocabulary.findFirst({
    where: { AND: [{ id: vocabularyId }, opts.readable ? readableVocabularyWhere(actor) : visibleVocabularyWhere(actor)] },
    select: { id: true, ownerId: true, ownerScope: true, contentStatus: true },
  });
  if (!row) throw notFound("Vocabulary");
  return row;
}

/** 403 unless `actor` may change the content of this (visible) entry. */
export function assertCanEdit(actor: Actor, row: { ownerId: string | null }): void {
  if (!canEditContent(actor, row)) throw forbidden("FORBIDDEN", "Only administrators can change shared library entries.");
}

/** 404 when the entry is not visible to `actor`, 403 when it is visible but not editable. */
export async function assertContentEditable(actor: Actor, vocabularyId: string, db: Db = prisma): Promise<void> {
  assertCanEdit(actor, await findVisibleVocabulary(actor, vocabularyId, { db }));
}

/**
 * Deleting a shared entry, or some of its senses, would cascade to other learners' cards and
 * review history. Refused (409) as soon as anyone has a card or a review for it / for those senses.
 *
 * Deleting a whole entry also cascades to personal data (favourite, notes, source context, queue,
 * hide markers, collection membership, exercises and practice attempts). That is refused (409)
 * when the data belongs to anyone other than `actorId` (the deleting admin, whose own data is
 * covered by their safety backup). Senses are only referenced by cards and reviews.
 */
export async function assertSharedRemovable(
  vocabularyId: string,
  senseIds?: string[],
  db: Db = prisma,
  opts: { actorId?: string } = {},
): Promise<void> {
  if (senseIds && senseIds.length === 0) return;
  const cardWhere: Prisma.FlashcardWhereInput = senseIds ? { senseId: { in: senseIds } } : { vocabularyId };
  const logWhere: Prisma.ReviewLogWhereInput = senseIds ? { card: { senseId: { in: senseIds } } } : { vocabularyId };
  const [card, log] = await Promise.all([
    db.flashcard.findFirst({ where: cardWhere, select: { id: true } }),
    db.reviewLog.findFirst({ where: logWhere, select: { id: true } }),
  ]);
  if (card || log) throw conflict("People are learning this word; archive it instead.");
  if (senseIds) return;

  const others = opts.actorId ? { not: opts.actorId } : undefined;
  const [progress, item, attempt, exercise] = await Promise.all([
    db.vocabularyProgress.findFirst({ where: { vocabularyId, userId: others }, select: { userId: true } }),
    db.collectionItem.findFirst({ where: { vocabularyId, collection: { userId: others } }, select: { collectionId: true } }),
    db.exerciseAttempt.findFirst({ where: { vocabularyId, userId: others }, select: { id: true } }),
    // Shared exercises (userId null) are content, not personal data.
    db.exercise.findFirst({ where: { vocabularyId, AND: [{ userId: { not: null } }, { userId: others }] }, select: { id: true } }),
  ]);
  if (progress || item || attempt || exercise) throw conflict("People have saved data on this word; archive it instead.");
}
