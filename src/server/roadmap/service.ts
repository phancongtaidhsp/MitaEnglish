import { prisma, withWriteLock } from "@/server/db";
import { AppError } from "@/server/errors";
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

/**
 * Roadmap progress per category → topic → subtopic. "Learned" = introduced or
 * marked known; "ready" = READY and not yet learned. The recommended next topic
 * prefers the learner's active custom path when it still has words to learn.
 */
export async function getRoadmap() {
  const [categories, vocab, settings] = await Promise.all([
    prisma.roadmapCategory.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.vocabulary.findMany({
      where: { contentStatus: { not: "ARCHIVED" } },
      select: {
        id: true,
        categoryKey: true,
        cefr: true,
        subtopic: true,
        contentStatus: true,
        introducedAt: true,
        knownAt: true,
        topic: { select: { name: true } },
        progress: { select: { learningStatus: true } },
      },
    }),
    getSettings(),
  ]);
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

export async function updateRoadmapCategory(key: string, data: { priority?: number; enabled?: boolean; target?: number }) {
  if (data.priority !== undefined && (data.priority < 1 || data.priority > 5)) throw new AppError("BAD_REQUEST", "Priority must be 1–5");
  if (data.target !== undefined && (data.target < 1 || data.target > 10000)) throw new AppError("BAD_REQUEST", "Target must be 1–10000");
  return withWriteLock(() => prisma.roadmapCategory.update({ where: { key }, data }));
}

// ───────────────────────── Placement assessment ─────────────────────────

/**
 * Placement: a sample of not-yet-learned READY entries across CEFR levels.
 * For each, the learner says whether they know it; "know" answers are verified
 * with a multiple-choice meaning question before the word is marked as known.
 */
export async function getPlacementSample(size = 24) {
  const candidates = await prisma.vocabulary.findMany({
    where: { contentStatus: "READY", introducedAt: null, knownAt: null },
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
  const [targets, pool] = await Promise.all([loadTargets(picked), loadDistractorPool()]);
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

export async function applyPlacementResults(results: { vocabularyId: string; known: boolean; verified: boolean }[]) {
  const confirmed = results.filter((r) => r.known && r.verified);
  for (const r of confirmed) await markAsKnown(r.vocabularyId);
  const byLevel = new Map<string, { known: number; total: number }>();
  const vocab = await prisma.vocabulary.findMany({
    where: { id: { in: results.map((r) => r.vocabularyId) } },
    select: { id: true, cefr: true },
  });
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
