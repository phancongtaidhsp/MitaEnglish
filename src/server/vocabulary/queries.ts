import type { Prisma } from "@/generated/prisma/client";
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
import { documentInclude, rowToDocument } from "./mapper";

/** Everything the learning screen / detail page needs about one entry. */
export interface VocabularyView {
  id: string;
  doc: VocabularyDocument;
  contentStatus: string;
  completeness: CompletenessReport;
  contentSource: string;
  verification: string;
  provenance: ProvenanceMap;
  aiModel: string | null;
  isFavorite: boolean;
  personalNotes: string | null;
  queued: boolean;
  introducedAt: string | null;
  knownAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Library ids for synonyms / related / confusables that already exist. */
  links: Record<string, { id: string; status: string }>;
  collections: string[];
}

export async function getVocabularyView(id: string): Promise<VocabularyView> {
  const row = await prisma.vocabulary.findUnique({
    where: { id },
    include: { ...documentInclude, collections: { include: { collection: true } } },
  });
  if (!row) throw notFound("Vocabulary");
  const doc = rowToDocument(row);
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
        where: { normalizedKey: { in: keys } },
        select: { id: true, normalizedKey: true, contentStatus: true },
      })
    : [];
  return {
    id: row.id,
    doc,
    contentStatus: row.contentStatus,
    completeness: assessCompleteness(doc),
    contentSource: row.contentSource,
    verification: row.verification,
    provenance: (row.fieldProvenance ?? {}) as ProvenanceMap,
    aiModel: row.aiModel,
    isFavorite: row.isFavorite,
    personalNotes: row.personalNotes,
    queued: !!row.queuedAt,
    introducedAt: row.introducedAt?.toISOString() ?? null,
    knownAt: row.knownAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    links: Object.fromEntries(linked.filter((l) => l.id !== row.id).map((l) => [l.normalizedKey, { id: l.id, status: l.contentStatus }])),
    collections: row.collections.map((c) => c.collection.name),
  };
}

/** Learning data for the detail page: cards, history, mistakes. */
export async function getVocabularyLearning(id: string) {
  const settings = await getSettings();
  const scheduler = createScheduler(settings);
  const now = new Date();
  const [cards, logs, attempts, progress, vocab] = await Promise.all([
    prisma.flashcard.findMany({
      where: { vocabularyId: id },
      include: { sense: { select: { order: true, meaningVi: true } } },
      orderBy: [{ sense: { order: "asc" } }, { kind: "asc" }],
    }),
    prisma.reviewLog.findMany({ where: { vocabularyId: id }, orderBy: { reviewedAt: "desc" }, take: 100 }),
    prisma.exerciseAttempt.findMany({ where: { vocabularyId: id }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.vocabularyProgress.findUnique({ where: { vocabularyId: id } }),
    prisma.vocabulary.findUnique({ where: { id }, select: { introducedAt: true, knownAt: true, createdAt: true } }),
  ]);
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
    introducedAt: vocab?.introducedAt?.toISOString() ?? null,
    knownAt: vocab?.knownAt?.toISOString() ?? null,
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
  isFavorite: boolean;
  queued: boolean;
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
async function vocabularyIdsByOverallAccuracy(min: number, max: number): Promise<string[]> {
  const rows = await prisma.vocabularyProgress.findMany({
    where: { OR: [{ recognitionAccuracy: { not: null } }, { productionAccuracy: { not: null } }] },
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

export async function buildLibraryWhere(f: VocabularyFilters): Promise<Prisma.VocabularyWhereInput> {
  const settings = await getSettings();
  const tz = settings.timezone;
  const now = new Date();
  const and: Prisma.VocabularyWhereInput[] = [];
  if (!f.includeArchived && !f.contentStatus.includes("ARCHIVED")) and.push({ contentStatus: { not: "ARCHIVED" } });
  if (f.q) {
    and.push({
      OR: [
        { headword: { contains: f.q } },
        { lemma: { contains: f.q } },
        { senses: { some: { meaningVi: { contains: f.q } } } },
        { senses: { some: { definitionEn: { contains: f.q } } } },
        { personalNotes: { contains: f.q } },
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
  if (f.favorite !== undefined) and.push({ isFavorite: f.favorite });
  if (f.tag) and.push({ tags: { some: { tag: { name: f.tag.toLowerCase() } } } });
  if (f.collection) and.push({ collections: { some: { collection: { name: f.collection } } } });

  // Progress conditions are combined with AND (never overwrite each other).
  const progress: Prisma.VocabularyProgressWhereInput[] = [];
  if (f.learningStatus.length) progress.push({ learningStatus: { in: f.learningStatus } });
  if (f.weak !== undefined) progress.push({ isWeak: f.weak });
  if (f.minAccuracy !== undefined || f.maxAccuracy !== undefined) {
    const ids = await vocabularyIdsByOverallAccuracy((f.minAccuracy ?? 0) / 100, (f.maxAccuracy ?? 100) / 100);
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
  if (f.due === "none") progress.push({ nextDueAt: null });
  if (f.reviewedFrom || f.reviewedTo)
    progress.push({
      lastReviewedAt: {
        ...(f.reviewedFrom ? { gte: startOfDayKey(f.reviewedFrom, tz) } : {}),
        ...(f.reviewedTo ? { lt: startOfDayKey(addDaysToKey(f.reviewedTo, 1), tz) } : {}),
      },
    });
  if (progress.length) and.push({ progress: { is: { AND: progress } } });
  if (f.createdFrom || f.createdTo)
    and.push({
      createdAt: {
        ...(f.createdFrom ? { gte: startOfDayKey(f.createdFrom, tz) } : {}),
        ...(f.createdTo ? { lt: startOfDayKey(addDaysToKey(f.createdTo, 1), tz) } : {}),
      },
    });
  return { AND: and };
}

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
    case "nextDue":
      return [{ progress: { nextDueAt: { sort: dir, nulls: "last" } } }];
    case "difficulty":
      return [{ progress: { difficulty: { sort: dir, nulls: "last" } } }];
    case "accuracy":
      return [{ progress: { recognitionAccuracy: { sort: dir, nulls: "last" } } }];
    case "lastReview":
      return [{ progress: { lastReviewedAt: { sort: dir, nulls: "last" } } }];
    case "introduced":
      return [{ introducedAt: { sort: dir, nulls: "last" } }, { normalizedKey: "asc" }];
    default:
      return [{ updatedAt: dir }];
  }
}

export async function listVocabulary(f: VocabularyFilters) {
  const where = await buildLibraryWhere(f);
  const [total, rows] = await Promise.all([
    prisma.vocabulary.count({ where }),
    prisma.vocabulary.findMany({
      where,
      orderBy: orderBy(f),
      skip: (f.page - 1) * f.pageSize,
      take: f.pageSize,
      include: {
        topic: true,
        progress: true,
        pronunciations: true,
        senses: { orderBy: { order: "asc" }, take: 1, select: { partOfSpeech: true, meaningVi: true } },
      },
    }),
  ]);
  const settings = await getSettings();
  const items: LibraryRow[] = rows.map((r) => ({
    id: r.id,
    headword: r.headword,
    type: r.type,
    cefr: r.cefr,
    cefrEstimated: r.cefrEstimated,
    category: r.categoryKey,
    topic: r.topic?.name ?? null,
    partOfSpeech: r.senses[0]?.partOfSpeech ?? null,
    meaningVi: r.senses[0]?.meaningVi ?? null,
    ipa: r.pronunciations.find((p) => p.accent === settings.preferredAccent)?.ipa ?? r.pronunciations[0]?.ipa ?? null,
    contentStatus: r.contentStatus,
    completenessScore: r.completenessScore,
    missingCount: Array.isArray(r.missingFields) ? r.missingFields.length : 0,
    contentSource: r.contentSource,
    verification: r.verification,
    isFavorite: r.isFavorite,
    queued: !!r.queuedAt,
    learningStatus: r.progress?.learningStatus ?? "NEW",
    isWeak: r.progress?.isWeak ?? false,
    nextDueAt: r.progress?.nextDueAt?.toISOString() ?? null,
    recognitionAccuracy: r.progress?.recognitionAccuracy ?? null,
    productionAccuracy: r.progress?.productionAccuracy ?? null,
    difficulty: r.progress?.difficulty ?? null,
    lastReviewedAt: r.progress?.lastReviewedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
  return { items, total, page: f.page, pageSize: f.pageSize, pages: Math.max(1, Math.ceil(total / f.pageSize)) };
}

export async function libraryFacets() {
  const [topics, tags, collections, counts] = await Promise.all([
    prisma.topic.findMany({ orderBy: { name: "asc" }, select: { name: true, categoryKey: true } }),
    prisma.tag.findMany({ orderBy: { name: "asc" }, select: { name: true } }),
    prisma.collection.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, description: true, _count: { select: { items: true } } },
    }),
    prisma.vocabulary.groupBy({ by: ["contentStatus"], _count: true }),
  ]);
  return {
    topics,
    tags: tags.map((t) => t.name),
    collections: collections.map((c) => ({ id: c.id, name: c.name, description: c.description, count: c._count.items })),
    statusCounts: Object.fromEntries(counts.map((c) => [c.contentStatus, c._count])),
  };
}

export const cefrRank = (cefr: string | null) => {
  const i = CEFR_ORDER.indexOf(cefr ?? "");
  return i === -1 ? 3 : i;
};
