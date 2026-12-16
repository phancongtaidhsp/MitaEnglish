import type { PoolItem, TargetItem } from "@/lib/practice/generators";
import type { Actor } from "@/server/auth/types";
import { prisma } from "@/server/db";
import { SHARED_SCOPE, readableVocabularyWhere } from "@/server/vocabulary/access";
import { documentInclude, rowToDocument } from "@/server/vocabulary/mapper";

/**
 * Light-weight pool of READY entries used for distractors: every non-archived shared entry plus the
 * actor's own entries (never another user's private words).
 */
export async function loadDistractorPool(actor: Actor): Promise<PoolItem[]> {
  const rows = await prisma.vocabulary.findMany({
    where: {
      contentStatus: "READY",
      OR: [{ ownerScope: SHARED_SCOPE, archivedAt: null }, { ownerId: actor.id }],
    },
    select: {
      id: true,
      headword: true,
      cefr: true,
      categoryKey: true,
      senses: {
        orderBy: { order: "asc" },
        take: 1,
        select: {
          partOfSpeech: true,
          meaningVi: true,
          definitionEn: true,
          synonyms: { select: { word: true } },
          examples: { select: { en: true, highlights: true }, take: 4 },
        },
      },
    },
  });
  return rows
    .filter((r) => r.senses.length > 0)
    .map((r) => {
      const s = r.senses[0]!;
      return {
        id: r.id,
        headword: r.headword,
        cefr: r.cefr,
        category: r.categoryKey,
        partOfSpeech: s.partOfSpeech,
        meaningVi: s.meaningVi,
        definitionEn: s.definitionEn,
        synonyms: s.synonyms.map((x) => x.word),
        examples: s.examples.map((e) => ({ en: e.en, highlights: Array.isArray(e.highlights) ? (e.highlights as string[]) : [] })),
      };
    });
}

/**
 * Full documents for the given ids, in the given order. Ids the actor cannot read (another user's
 * private word, a shared word they never learned and that is no longer visible) are dropped.
 */
export async function loadTargets(actor: Actor, ids: string[]): Promise<TargetItem[]> {
  if (ids.length === 0) return [];
  const rows = await prisma.vocabulary.findMany({
    where: { AND: [{ id: { in: ids } }, readableVocabularyWhere(actor)] },
    include: documentInclude,
  });
  const byId = new Map(rows.map((r) => [r.id, { id: r.id, doc: rowToDocument(r) }]));
  return ids.map((id) => byId.get(id)).filter((x): x is TargetItem => !!x);
}
