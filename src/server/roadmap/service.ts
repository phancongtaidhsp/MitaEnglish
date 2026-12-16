import { prisma, withWriteLock } from "@/server/db";
import { AppError } from "@/server/errors";
import { loadDistractorPool, loadTargets } from "@/server/practice/content";
import { markAsKnown } from "@/server/srs/review-service";
import { generateExercise } from "@/lib/practice/generators";
import { CEFR_LEVELS } from "@/lib/vocabulary/constants";

/** Roadmap progress per category and topic. "Learned" = introduced or marked known. */
export async function getRoadmap() {
  const [categories, vocab] = await Promise.all([
    prisma.roadmapCategory.findMany({ orderBy: { sortOrder: "asc" } }),
    prisma.vocabulary.findMany({
      where: { contentStatus: { not: "ARCHIVED" } },
      select: {
        categoryKey: true,
        cefr: true,
        contentStatus: true,
        introducedAt: true,
        knownAt: true,
        topic: { select: { name: true } },
        progress: { select: { learningStatus: true } },
      },
    }),
  ]);
  const result = categories.map((c) => {
    const items = vocab.filter((v) => v.categoryKey === c.key);
    const learned = items.filter((v) => v.introducedAt || v.knownAt);
    const topics = new Map<string, { total: number; learned: number; ready: number }>();
    for (const v of items) {
      const name = v.topic?.name ?? "General";
      const t = topics.get(name) ?? { total: 0, learned: 0, ready: 0 };
      t.total++;
      if (v.introducedAt || v.knownAt) t.learned++;
      if (v.contentStatus === "READY" && !v.introducedAt && !v.knownAt) t.ready++;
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
      topics: [...topics.entries()].map(([name, t]) => ({ name, ...t })).sort((a, b) => b.ready - a.ready || a.name.localeCompare(b.name)),
    };
  });
  const enabled = result.filter((r) => r.enabled && r.availableNew > 0);
  const nextTopic = enabled
    .sort((a, b) => b.priority - a.priority || a.learned / Math.max(1, a.target) - b.learned / Math.max(1, b.target))
    .map((c) => ({ category: c, topic: c.topics.find((t) => t.ready > 0) }))[0];
  return {
    categories: result,
    totalTarget: result.reduce((n, c) => n + c.target, 0),
    totalLearned: result.reduce((n, c) => n + c.learned, 0),
    recommended: nextTopic?.topic
      ? { categoryKey: nextTopic.category.key, categoryName: nextTopic.category.name, topic: nextTopic.topic.name }
      : null,
  };
}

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
