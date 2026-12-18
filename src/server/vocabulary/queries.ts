import type { Prisma } from "@/generated/prisma/client";
import type { Actor } from "@/server/auth/types";
import { prisma } from "@/server/db";
import { notFound } from "@/server/errors";
import { getSettings } from "@/server/settings/service";
import { createScheduler, retrievability } from "@/server/srs/fsrs";
import { assessCompleteness, type CompletenessReport } from "@/lib/vocabulary/completeness";
import type { VocabularyFilters } from "@/lib/vocabulary/filters";
import { normalizedKey, type VocabularyDocument } from "@/lib/vocabulary/schema";
import type { ProvenanceMap } from "@/lib/vocabulary/sections";
import { addDaysToKey, dayKey, endOfLearningDay, startOfDayKey, startOfLearningDay } from "@/lib/time";
import { buildLearningTimeline, displayAnswer, overallAccuracy } from "@/lib/vocabulary/history";
import { canEditContent, findVisibleVocabulary, readableVocabularyWhere, SHARED_SCOPE, visibleVocabularyWhere } from "./access";
import { documentInclude, rowToDocument } from "./mapper";
import { containsText } from "@/server/db-text";

/** Everything the learning screen / detail page needs about one entry, for one learner. */
export interface VocabularyView {
  id: string;
  doc: VocabularyDocument;
  contentStatus: string;
  completeness: CompletenessReport;
  contentSource: string;
  verification: string;
  provenance: ProvenanceMap;
  aiModel: string | null;
  /** Shared library entry (admin-curated) or the learner's own private entry. */
  ownership: "shared" | "private";
  /** The viewer may edit, delete, archive, AI-complete and verify the content. */
  canEdit: boolean;
  isFavorite: boolean;
  personalNotes: string | null;
  queued: boolean;
  /** The learner asked not to be taught this entry. */
  hidden: boolean;
  introducedAt: string | null;
  knownAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Library ids for synonyms / related / confusables that already exist. */
  links: Record<string, { id: string; status: string }>;
  collections: string[];
}

export async function getVocabularyView(actor: Actor, id: string): Promise<VocabularyView> {
  const row = await prisma.vocabulary.findFirst({
    where: { AND: [{ id }, readableVocabularyWhere(actor)] },
    include: {
      ...documentInclude,
      collections: { where: { collection: { userId: actor.id } }, include: { collection: true } },
      progress: { where: { userId: actor.id } },
    },
  });
  if (!row) throw notFound("Vocabulary");
  const progress = row.progress[0] ?? null;
  const doc = rowToDocument(row, { sourceContext: progress?.sourceContext ?? null });
  const linkWords = [
    ...doc.senses.flatMap((s) => [...s.synonyms.map((x) => x.word), ...s.antonyms.map((x) => x.word)]),
    ...doc.relatedWords,
    ...doc.confusedWith.map((c) => c.word),
    ...doc.wordFamily.map((w) => w.word),
    ...doc.senses.flatMap((s) => s.collocations.map((c) => c.phrase)),
  ];
  const keys = [...new Set(linkWords.map(normalizedKey))];
  const linked = keys.length
    ? await prisma.vocabulary.findMany({
        where: { AND: [{ normalizedKey: { in: keys } }, visibleVocabularyWhere(actor)] },
        select: { id: true, normalizedKey: true, contentStatus: true, ownerId: true },
      })
    : [];
  const links: VocabularyView["links"] = {};
  for (const l of linked) {
    // The learner's own entry wins over a shared one with the same headword.
    if (l.id !== row.id && (!links[l.normalizedKey] || l.ownerId)) links[l.normalizedKey] = { id: l.id, status: l.contentStatus };
  }
  return {
    id: row.id,
    doc,
    contentStatus: row.contentStatus,
    completeness: assessCompleteness(doc),
    contentSource: row.contentSource,
    verification: row.verification,
    provenance: (row.fieldProvenance ?? {}) as ProvenanceMap,
    aiModel: row.aiModel,
    ownership: row.ownerScope === SHARED_SCOPE ? "shared" : "private",
    canEdit: canEditContent(actor, row),
    isFavorite: progress?.isFavorite ?? false,
    personalNotes: progress?.personalNotes ?? null,
    queued: !!progress?.queuedAt,
    hidden: !!progress?.hiddenAt,
    introducedAt: progress?.introducedAt?.toISOString() ?? null,
    knownAt: progress?.knownAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    links,
    collections: row.collections.map((c) => c.collection.name),
  };
}

/** The learner's own cards, history and mistakes for one entry (detail page). */
export async function getVocabularyLearning(actor: Actor, id: string) {
  await findVisibleVocabulary(actor, id, { readable: true });
  const settings = await getSettings(actor.id);
  const scheduler = createScheduler(settings);
  const now = new Date();
  const [unsortedCards, logs, attempts, progress, vocab] = await Promise.all([
    prisma.flashcard.findMany({
      where: { vocabularyId: id, userId: actor.id },
      include: { sense: { select: { order: true, meaningVi: true } } },
    }),
    prisma.reviewLog.findMany({ where: { vocabularyId: id, userId: actor.id }, orderBy: { reviewedAt: "desc" }, take: 100 }),
    prisma.exerciseAttempt.findMany({ where: { vocabularyId: id, userId: actor.id }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.vocabularyProgress.findUnique({ where: { userId_vocabularyId: { userId: actor.id, vocabularyId: id } } }),
    prisma.vocabulary.findUnique({ where: { id }, select: { createdAt: true } }),
  ]);
  // Sorted here, not by the database: SQLite orders enums as text, PostgreSQL by declaration.
  const kindRank = (k: string) => (k === "RECOGNITION" ? 0 : 1);
  const cards = unsortedCards.sort((a, b) => a.sense.order - b.sense.order || kindRank(a.kind) - kindRank(b.kind));
  const reviews = logs.map((l) => ({
    id: l.id,
    kind: l.kind,
    rating: l.rating,
    state: l.state,
    reviewedAt: l.reviewedAt.toISOString(),
    intervalDays: l.intervalDays,
    variant: l.variant,
    durationMs: l.durationMs,
  }));
  const practice = attempts.map((a) => ({
    id: a.id,
    type: a.exerciseType,
    isCorrect: a.isCorrect,
    userAnswer: displayAnswer(a.userAnswer, a.prompt),
    expectedAnswer: a.expectedAnswer,
    gradingMethod: a.gradingMethod,
    hintUsed: a.hintUsed,
    typo: a.typoDetected,
    createdAt: a.createdAt.toISOString(),
  }));
  const milestones = {
    createdAt: vocab?.createdAt.toISOString() ?? null,
    introducedAt: progress?.introducedAt?.toISOString() ?? null,
    knownAt: progress?.knownAt?.toISOString() ?? null,
    weakSince: progress?.weakSince?.toISOString() ?? null,
    recoveredAt: progress?.recoveredAt?.toISOString() ?? null,
  };
  return {
    milestones,
    timeline: buildLearningTimeline(milestones, reviews, practice),
    progress: progress ? { ...progress, weakReasons: (progress.weakReasons as string[]) ?? [] } : null,
    cards: cards.map((c) => ({
      id: c.id,
      kind: c.kind,
      senseOrder: c.sense.order,
      senseMeaning: c.sense.meaningVi,
      state: c.state,
      due: c.due.toISOString(),
      stability: c.stability,
      difficulty: c.difficulty,
      reps: c.reps,
      lapses: c.lapses,
      isLeech: c.isLeech,
      suspended: c.suspended,
      lastReview: c.lastReview?.toISOString() ?? null,
      retrievability: retrievability(scheduler, c, now),
    })),
    reviews,
    attempts: practice,
  };
}

const CEFR_ORDER = ["A1", "A2", "B1", "B2", "C1", "C2"];

export interface LibraryRow {
  id: string;
  headword: string;
  type: string;
  cefr: string | null;
  cefrEstimated: boolean;
  category: string | null;
  topic: string | null;
  partOfSpeech: string | null;
  meaningVi: string | null;
  ipa: string | null;
  contentStatus: string;
  completenessScore: number;
  missingCount: number;
  contentSource: string;
  verification: string;
  ownership: "shared" | "private";
  canEdit: boolean;
  isFavorite: boolean;
  queued: boolean;
  hidden: boolean;
  learningStatus: string;
  isWeak: boolean;
  nextDueAt: string | null;
  recognitionAccuracy: number | null;
  productionAccuracy: number | null;
  difficulty: number | null;
  lastReviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Ids of entries whose overall accuracy lies in [min, max] (entries without accuracy data are excluded). */
async function vocabularyIdsByOverallAccuracy(userId: string, min: number, max: number): Promise<string[]> {
  const rows = await prisma.vocabularyProgress.findMany({
    where: { userId, OR: [{ recognitionAccuracy: { not: null } }, { productionAccuracy: { not: null } }] },
    select: { vocabularyId: true, recognitionAccuracy: true, productionAccuracy: true, recognitionReviews: true, productionReviews: true },
  });
  const eps = 1e-9;
  return rows
    .filter((r) => {
      const acc = overallAccuracy(r);
      return acc !== null && acc >= min - eps && acc <= max + eps;
    })
    .map((r) => r.vocabularyId);
}

/** Library filter for `actor`: only entries they can see; personal conditions use their own progress. */
export async function buildLibraryWhere(actor: Actor, f: VocabularyFilters): Promise<Prisma.VocabularyWhereInput> {
  const userId = actor.id;
  const settings = await getSettings(userId);
  const tz = settings.timezone;
  const now = new Date();
  const mine = (where: Prisma.VocabularyProgressWhereInput = {}): Prisma.VocabularyProgressWhereInput => ({ userId, ...where });
  const and: Prisma.VocabularyWhereInput[] = [visibleVocabularyWhere(actor)];
  if (!f.includeArchived && !f.contentStatus.includes("ARCHIVED")) and.push({ contentStatus: { not: "ARCHIVED" } });
  if (f.q) {
    and.push({
      OR: [
        { headword: containsText(f.q) },
        { lemma: containsText(f.q) },
        { senses: { some: { meaningVi: containsText(f.q) } } },
        { senses: { some: { definitionEn: containsText(f.q) } } },
        { progress: { some: mine({ personalNotes: containsText(f.q) }) } },
      ],
    });
  }
  if (f.cefr.length) and.push({ cefr: { in: f.cefr } });
  if (f.category.length) and.push({ categoryKey: { in: f.category } });
  if (f.type.length) and.push({ type: { in: f.type } });
  if (f.pos.length) and.push({ senses: { some: { partOfSpeech: { in: f.pos } } } });
  if (f.topic) and.push({ topic: { name: f.topic } });
  if (f.contentStatus.length) and.push({ contentStatus: { in: f.contentStatus } });
  if (f.source.length) and.push({ contentSource: { in: f.source } });
  if (f.completeness === "complete") and.push({ completenessScore: 100 });
  if (f.completeness === "incomplete") and.push({ completenessScore: { lt: 100 } });
  // Entries without a progress row of this learner are "not favourite", "NEW", "not weak" and "not due".
  if (f.favorite === true) and.push({ progress: { some: mine({ isFavorite: true }) } });
  if (f.favorite === false) and.push({ progress: { none: mine({ isFavorite: true }) } });
  if (f.tag) and.push({ tags: { some: { tag: { name: f.tag.toLowerCase(), ownerScope: { in: [SHARED_SCOPE, userId] } } } } });
  if (f.collection) and.push({ collections: { some: { collection: { userId, name: f.collection } } } });
  if (f.learningStatus.length) {
    and.push({
      OR: [
        { progress: { some: mine({ learningStatus: { in: f.learningStatus } }) } },
        ...(f.learningStatus.includes("NEW") ? [{ progress: { none: mine() } }] : []),
      ],
    });
  }
  if (f.weak === true) and.push({ progress: { some: mine({ isWeak: true }) } });
  if (f.weak === false) and.push({ progress: { none: mine({ isWeak: true }) } });
  if (f.due === "none") and.push({ progress: { none: mine({ nextDueAt: { not: null } }) } });

  // Conditions that need a progress row are combined with AND on the same row (never overwrite each other).
  const progress: Prisma.VocabularyProgressWhereInput[] = [];
  if (f.minAccuracy !== undefined || f.maxAccuracy !== undefined) {
    const ids = await vocabularyIdsByOverallAccuracy(userId, (f.minAccuracy ?? 0) / 100, (f.maxAccuracy ?? 100) / 100);
    progress.push({ vocabularyId: { in: ids } });
  }
  if (f.minDifficulty !== undefined || f.maxDifficulty !== undefined)
    progress.push({ difficulty: { gte: f.minDifficulty ?? 0, lte: f.maxDifficulty ?? 10 } });
  if (f.recognition === "low") progress.push({ recognitionAccuracy: { lt: 0.75 } });
  if (f.recognition === "high") progress.push({ recognitionAccuracy: { gte: 0.9 } });
  if (f.production === "low") progress.push({ productionAccuracy: { lt: 0.75 } });
  if (f.production === "high") progress.push({ productionAccuracy: { gte: 0.9 } });
  if (f.due === "overdue") progress.push({ nextDueAt: { lt: startOfLearningDay(now, tz) } });
  if (f.due === "today") progress.push({ nextDueAt: { lt: endOfLearningDay(now, tz) } });
  if (f.due === "week") progress.push({ nextDueAt: { lt: startOfDayKey(addDaysToKey(dayKey(now, tz), 7), tz) } });
  if (f.reviewedFrom || f.reviewedTo)
    progress.push({
      lastReviewedAt: {
        ...(f.reviewedFrom ? { gte: startOfDayKey(f.reviewedFrom, tz) } : {}),
        ...(f.reviewedTo ? { lt: startOfDayKey(addDaysToKey(f.reviewedTo, 1), tz) } : {}),
      },
    });
  if (progress.length) and.push({ progress: { some: mine({ AND: progress }) } });
  if (f.createdFrom || f.createdTo)
    and.push({
      createdAt: {
        ...(f.createdFrom ? { gte: startOfDayKey(f.createdFrom, tz) } : {}),
        ...(f.createdTo ? { lt: startOfDayKey(addDaysToKey(f.createdTo, 1), tz) } : {}),
      },
    });
  return { AND: and };
}

/** Sorts on the learner's own progress (sorted in memory: Prisma cannot order by a filtered relation). */
const PROGRESS_SORTS = {
  nextDue: "nextDueAt",
  difficulty: "difficulty",
  accuracy: "recognitionAccuracy",
  lastReview: "lastReviewedAt",
  introduced: "introducedAt",
} as const;
type ProgressSortField = (typeof PROGRESS_SORTS)[keyof typeof PROGRESS_SORTS];

function orderBy(f: VocabularyFilters): Prisma.VocabularyOrderByWithRelationInput[] {
  const dir = f.order;
  switch (f.sort) {
    case "headword":
      return [{ normalizedKey: dir }];
    case "createdAt":
      return [{ createdAt: dir }];
    case "cefr":
      return [{ cefr: dir }, { normalizedKey: "asc" }];
    case "priority":
      return [{ priority: dir }, { normalizedKey: "asc" }];
    case "completeness":
      return [{ completenessScore: dir }, { normalizedKey: "asc" }];
    default:
      return [{ updatedAt: dir }];
  }
}

/** One page of ids ordered by a progress field of `userId` (nulls last, then by headword). */
async function idsByProgressField(userId: string, where: Prisma.VocabularyWhereInput, field: ProgressSortField, f: VocabularyFilters) {
  const rows = await prisma.vocabulary.findMany({
    where,
    select: {
      id: true,
      normalizedKey: true,
      progress: {
        where: { userId },
        select: { nextDueAt: true, difficulty: true, recognitionAccuracy: true, lastReviewedAt: true, introducedAt: true },
      },
    },
  });
  const value = (r: (typeof rows)[number]) => {
    const v = r.progress[0]?.[field] ?? null;
    return v instanceof Date ? v.getTime() : v;
  };
  const sign = f.order === "asc" ? 1 : -1;
  rows.sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va !== vb) {
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va - vb) * sign;
    }
    return a.normalizedKey.localeCompare(b.normalizedKey);
  });
  return rows.slice((f.page - 1) * f.pageSize, f.page * f.pageSize).map((r) => r.id);
}

const listInclude = (userId: string) =>
  ({
    topic: true,
    progress: { where: { userId } },
    pronunciations: true,
    senses: { orderBy: { order: "asc" }, take: 1, select: { partOfSpeech: true, meaningVi: true } },
  }) satisfies Prisma.VocabularyInclude;

export async function listVocabulary(actor: Actor, f: VocabularyFilters) {
  const where = await buildLibraryWhere(actor, f);
  const progressField = PROGRESS_SORTS[f.sort as keyof typeof PROGRESS_SORTS] as ProgressSortField | undefined;
  const include = listInclude(actor.id);
  const [total, rows] = await Promise.all([
    prisma.vocabulary.count({ where }),
    progressField
      ? idsByProgressField(actor.id, where, progressField, f).then(async (ids) => {
          const found = await prisma.vocabulary.findMany({ where: { id: { in: ids } }, include });
          const byId = new Map(found.map((r) => [r.id, r]));
          return ids.map((id) => byId.get(id)).filter((r) => r !== undefined);
        })
      : prisma.vocabulary.findMany({ where, orderBy: orderBy(f), skip: (f.page - 1) * f.pageSize, take: f.pageSize, include }),
  ]);
  const settings = await getSettings(actor.id);
  const items: LibraryRow[] = rows.map((r) => {
    const p = r.progress[0] ?? null;
    return {
      id: r.id,
      headword: r.headword,
      type: r.type,
      cefr: r.cefr,
      cefrEstimated: r.cefrEstimated,
      category: r.categoryKey,
      topic: r.topic?.name ?? null,
      partOfSpeech: r.senses[0]?.partOfSpeech ?? null,
      meaningVi: r.senses[0]?.meaningVi ?? null,
      ipa: r.pronunciations.find((x) => x.accent === settings.preferredAccent)?.ipa ?? r.pronunciations[0]?.ipa ?? null,
      contentStatus: r.contentStatus,
      completenessScore: r.completenessScore,
      missingCount: Array.isArray(r.missingFields) ? r.missingFields.length : 0,
      contentSource: r.contentSource,
      verification: r.verification,
      ownership: r.ownerScope === SHARED_SCOPE ? "shared" : "private",
      canEdit: canEditContent(actor, r),
      isFavorite: p?.isFavorite ?? false,
      queued: !!p?.queuedAt,
      hidden: !!p?.hiddenAt,
      learningStatus: p?.learningStatus ?? "NEW",
      isWeak: p?.isWeak ?? false,
      nextDueAt: p?.nextDueAt?.toISOString() ?? null,
      recognitionAccuracy: p?.recognitionAccuracy ?? null,
      productionAccuracy: p?.productionAccuracy ?? null,
      difficulty: p?.difficulty ?? null,
      lastReviewedAt: p?.lastReviewedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  });
  return { items, total, page: f.page, pageSize: f.pageSize, pages: Math.max(1, Math.ceil(total / f.pageSize)) };
}

/** Filter options for `actor`: global topics, shared + own tags, own collections, counts of visible entries. */
export async function libraryFacets(actor: Actor) {
  const [topics, tags, collections, counts] = await Promise.all([
    prisma.topic.findMany({ orderBy: { name: "asc" }, select: { name: true, categoryKey: true } }),
    prisma.tag.findMany({ where: { ownerScope: { in: [SHARED_SCOPE, actor.id] } }, orderBy: { name: "asc" }, select: { name: true } }),
    prisma.collection.findMany({
      where: { userId: actor.id },
      orderBy: { name: "asc" },
      select: { id: true, name: true, description: true, _count: { select: { items: true } } },
    }),
    prisma.vocabulary.groupBy({ by: ["contentStatus"], where: visibleVocabularyWhere(actor), _count: true }),
  ]);
  return {
    topics,
    tags: [...new Set(tags.map((t) => t.name))],
    collections: collections.map((c) => ({ id: c.id, name: c.name, description: c.description, count: c._count.items })),
    statusCounts: Object.fromEntries(counts.map((c) => [c.contentStatus, c._count])),
  };
}

/** Topic names (global, admin-managed) for editor suggestions. */
export async function topicNames(): Promise<string[]> {
  return (await prisma.topic.findMany({ orderBy: { name: "asc" }, select: { name: true } })).map((t) => t.name);
}

export const cefrRank = (cefr: string | null) => {
  const i = CEFR_ORDER.indexOf(cefr ?? "");
  return i === -1 ? 3 : i;
};
