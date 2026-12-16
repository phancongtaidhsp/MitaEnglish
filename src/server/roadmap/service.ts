import { prisma, withWriteLock } from "@/server/db";
import type { Prisma } from "@/generated/prisma/client";
import type { Actor } from "@/server/auth/types";
import { AppError, notFound } from "@/server/errors";
import { actorById, visibleVocabularyWhere } from "@/server/vocabulary/access";
import { loadDistractorPool, loadTargets } from "@/server/practice/content";
import { markAsKnown } from "@/server/srs/review-service";
import { generateExercise } from "@/lib/practice/generators";
import { getSettings } from "@/server/settings/service";
import { CEFR_LEVELS } from "@/lib/vocabulary/constants";
import { computePathProgress, type PathVocabRow } from "./path-progress";

interface Counts {
  total: number;
  learned: number;
  ready: number;
}

const emptyCounts = (): Counts => ({ total: 0, learned: 0, ready: 0 });

/** Placeholder name for entries without a subtopic; sorted last. */
export const NO_SUBTOPIC = "Other";

/** Roadmap categories with the user's own enabled/priority/target overrides applied over the global defaults. */
export async function loadUserCategories(userId: string) {
  const [categories, prefs] = await Promise.all([
    prisma.roadmapCategory.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.userCategoryPref.findMany({ where: { userId } }),
  ]);
  const pref = new Map(prefs.map((p) => [p.categoryKey, p]));
  return categories.map((c) => {
    const p = pref.get(c.key);
    return {
      key: c.key,
      name: c.name,
      description: c.description,
      enabled: p?.enabled ?? c.enabled,
      priority: p?.priority ?? c.priority,
      target: p?.target ?? c.target,
    };
  });
}

/** Non-archived entries visible to `actor`: the population every roadmap and path count is taken over. */
export const roadmapVocabularyWhere = (actor: Actor): Prisma.VocabularyWhereInput => ({
  AND: [{ contentStatus: { not: "ARCHIVED" } }, visibleVocabularyWhere(actor)],
});

/**
 * Roadmap progress per category → topic → subtopic. "Learned" = introduced or
 * marked known; "ready" = READY and not yet learned. The recommended next topic
 * prefers the learner's active custom path when it still has words to learn.
 */
export async function getRoadmap(userId: string) {
  const actor = await actorById(userId);
  const [categories, rows, settings] = await Promise.all([
    loadUserCategories(userId),
    prisma.vocabulary.findMany({
      where: roadmapVocabularyWhere(actor),
      select: {
        id: true,
        categoryKey: true,
        cefr: true,
        subtopic: true,
        contentStatus: true,
        topic: { select: { name: true } },
        progress: { where: { userId }, select: { learningStatus: true, introducedAt: true, knownAt: true } },
      },
    }),
    getSettings(userId),
  ]);
  const vocab = rows.map(({ progress, ...v }) => ({
    ...v,
    introducedAt: progress[0]?.introducedAt ?? null,
    knownAt: progress[0]?.knownAt ?? null,
    progress: progress[0] ?? null,
  }));
  const result = categories.map((c) => {
    const items = vocab.filter((v) => v.categoryKey === c.key);
    const learned = items.filter((v) => v.introducedAt || v.knownAt);
    const topics = new Map<string, Counts & { assigned: boolean; subtopics: Map<string, Counts> }>();
    for (const v of items) {
      const name = v.topic?.name ?? "General";
      const t = topics.get(name) ?? { ...emptyCounts(), assigned: false, subtopics: new Map<string, Counts>() };
      if (v.topic) t.assigned = true;
      const subName = v.subtopic?.trim() || NO_SUBTOPIC;
      const sub = t.subtopics.get(subName) ?? emptyCounts();
      const isLearned = !!(v.introducedAt || v.knownAt);
      const isReady = v.contentStatus === "READY" && !isLearned;
      for (const counts of [t, sub]) {
        counts.total++;
        if (isLearned) counts.learned++;
        if (isReady) counts.ready++;
      }
      t.subtopics.set(subName, sub);
      topics.set(name, t);
    }
    const byCefr = Object.fromEntries(CEFR_LEVELS.map((l) => [l, items.filter((v) => v.cefr === l).length]));
    return {
      key: c.key,
      name: c.name,
      description: c.description,
      target: c.target,
      priority: c.priority,
      enabled: c.enabled,
      total: items.length,
      ready: items.filter((v) => v.contentStatus === "READY").length,
      learned: learned.length,
      active: items.filter((v) => v.progress?.learningStatus === "ACTIVE" || v.progress?.learningStatus === "MASTERED").length,
      availableNew: items.filter((v) => v.contentStatus === "READY" && !v.introducedAt && !v.knownAt).length,
      byCefr,
      topics: [...topics.entries()]
        .map(([name, t]) => ({
          name,
          total: t.total,
          learned: t.learned,
          ready: t.ready,
          /** False for the "General" bucket of entries without a topic (cannot start a topic session). */
          assigned: t.assigned,
          subtopics: [...t.subtopics.entries()]
            .map(([sub, counts]) => ({ name: sub, ...counts }))
            .sort((a, b) => Number(a.name === NO_SUBTOPIC) - Number(b.name === NO_SUBTOPIC) || a.name.localeCompare(b.name)),
        }))
        .sort((a, b) => b.ready - a.ready || a.name.localeCompare(b.name)),
    };
  });

  // Custom learning paths: progress is derived from the same vocabulary rows.
  const pathVocab: PathVocabRow[] = vocab.map((v) => ({
    id: v.id,
    categoryKey: v.categoryKey,
    topicName: v.topic?.name ?? null,
    ready: v.contentStatus === "READY",
    learned: !!(v.introducedAt || v.knownAt),
  }));
  const activePathId = settings.learningPaths.some((p) => p.id === settings.activePathId) ? settings.activePathId : null;
  const paths = settings.learningPaths.map((p) => computePathProgress(p, pathVocab, categories, activePathId));
  const activePath = paths.find((p) => p.active) ?? null;
  const pathStep = activePath && activePath.nextStepIndex !== null ? activePath.steps[activePath.nextStepIndex]! : null;

  const enabled = result.filter((r) => r.enabled && r.availableNew > 0);
  const nextTopic = enabled
    .sort((a, b) => b.priority - a.priority || a.learned / Math.max(1, a.target) - b.learned / Math.max(1, b.target))
    .map((c) => ({ category: c, topic: c.topics.find((t) => t.ready > 0) }))[0];

  let recommended: {
    source: "path" | "roadmap";
    pathId: string | null;
    pathName: string | null;
    categoryKey: string | null;
    categoryName: string | null;
    topic: string | null;
  } | null = null;
  if (activePath && pathStep) {
    const cat = categories.find((c) => c.key === pathStep.categoryKey);
    recommended = {
      source: "path",
      pathId: activePath.id,
      pathName: activePath.name,
      categoryKey: pathStep.type === "category" ? pathStep.value : null,
      categoryName: cat?.name ?? null,
      topic: pathStep.type === "topic" ? pathStep.value : null,
    };
  } else if (nextTopic?.topic) {
    recommended = {
      source: "roadmap",
      pathId: null,
      pathName: null,
      categoryKey: nextTopic.category.key,
      categoryName: nextTopic.category.name,
      topic: nextTopic.topic.name,
    };
  }

  return {
    categories: result,
    totalTarget: result.reduce((n, c) => n + c.target, 0),
    totalLearned: result.reduce((n, c) => n + c.learned, 0),
    recommended,
    paths,
    activePathId,
    /** Every topic with its category, for the path editor. */
    topicOptions: result.flatMap((c) =>
      c.topics.filter((t) => t.assigned).map((t) => ({ name: t.name, categoryKey: c.key, categoryName: c.name, total: t.total })),
    ),
  };
}

export type RoadmapData = Awaited<ReturnType<typeof getRoadmap>>;

/** Sets the user's own override for a category; the global catalog row is never touched. */
export async function updateRoadmapCategory(userId: string, key: string, data: { priority?: number; enabled?: boolean; target?: number }) {
  if (data.priority !== undefined && (data.priority < 1 || data.priority > 5)) throw new AppError("BAD_REQUEST", "Priority must be 1–5");
  if (data.target !== undefined && (data.target < 1 || data.target > 10000)) throw new AppError("BAD_REQUEST", "Target must be 1–10000");
  return withWriteLock(async () => {
    if (!(await prisma.roadmapCategory.findUnique({ where: { key }, select: { key: true } }))) throw notFound("Category");
    await prisma.userCategoryPref.upsert({
      where: { userId_categoryKey: { userId, categoryKey: key } },
      create: { userId, categoryKey: key, ...data },
      update: data,
    });
    const [category] = (await loadUserCategories(userId)).filter((c) => c.key === key);
    return category!;
  });
}

// ───────────────────────── Placement assessment ─────────────────────────

/**
 * Placement: a sample of not-yet-learned READY entries across CEFR levels.
 * For each, the learner says whether they know it; "know" answers are verified
 * with a multiple-choice meaning question before the word is marked as known.
 */
export async function getPlacementSample(actor: Actor, size = 24) {
  const candidates = await prisma.vocabulary.findMany({
    where: {
      AND: [
        visibleVocabularyWhere(actor),
        { contentStatus: "READY" },
        { progress: { none: { userId: actor.id, OR: [{ introducedAt: { not: null } }, { knownAt: { not: null } }] } } },
      ],
    },
    select: { id: true, cefr: true },
  });
  const byLevel = new Map<string, string[]>();
  for (const c of candidates) byLevel.set(c.cefr ?? "?", [...(byLevel.get(c.cefr ?? "?") ?? []), c.id]);
  const picked: string[] = [];
  const levels = [...byLevel.keys()].sort();
  let round = 0;
  while (picked.length < Math.min(size, candidates.length) && round < 100) {
    for (const l of levels) {
      const list = byLevel.get(l)!;
      if (list[round] && picked.length < size) picked.push(list[round]!);
    }
    round++;
  }
  const [targets, pool] = await Promise.all([loadTargets(actor, picked), loadDistractorPool(actor)]);
  return targets
    .map((t) => {
      const ex = generateExercise("MCQ_MEANING", t, { pool, seed: `placement:${t.id}` });
      if (!ex || ex.private.kind !== "choice") return null;
      return {
        vocabularyId: t.id,
        headword: t.doc.headword,
        cefr: t.doc.cefr,
        ipa: t.doc.pronunciation.us ?? t.doc.pronunciation.uk,
        options: ex.public.data.options as string[],
        // The correct index is needed client-side only to give instant feedback in this optional self-check.
        correctIndex: ex.private.correctIndex,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export async function applyPlacementResults(actor: Actor, results: { vocabularyId: string; known: boolean; verified: boolean }[]) {
  const confirmed = results.filter((r) => r.known && r.verified);
  const byLevel = new Map<string, { known: number; total: number }>();
  // Entries the actor cannot see are rejected up front, before anything is marked as known.
  const vocab = await prisma.vocabulary.findMany({
    where: { AND: [{ id: { in: results.map((r) => r.vocabularyId) } }, visibleVocabularyWhere(actor)] },
    select: { id: true, cefr: true },
  });
  const visibleIds = new Set(vocab.map((v) => v.id));
  if (results.some((r) => !visibleIds.has(r.vocabularyId))) throw notFound("Vocabulary");
  for (const r of confirmed) await markAsKnown(actor.id, r.vocabularyId);
  for (const r of results) {
    const lvl = vocab.find((v) => v.id === r.vocabularyId)?.cefr ?? "?";
    const e = byLevel.get(lvl) ?? { known: 0, total: 0 };
    e.total++;
    if (r.known && r.verified) e.known++;
    byLevel.set(lvl, e);
  }
  const levels = [...byLevel.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([level, v]) => ({ level, ...v, share: v.total ? v.known / v.total : 0 }));
  const estimate = [...levels].reverse().find((l) => l.total >= 2 && l.share >= 0.6)?.level ?? null;
  return { markedKnown: confirmed.length, levels, estimatedLevel: estimate };
}
