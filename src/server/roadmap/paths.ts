import { randomUUID } from "node:crypto";
import { prisma, withWriteLock } from "@/server/db";
import { actorById } from "@/server/vocabulary/access";
import { loadUserCategories, roadmapVocabularyWhere } from "./service";
import { AppError, badRequest, notFound } from "@/server/errors";
import { getSettings, updateSettings } from "@/server/settings/service";
import type { LearningPath, LearningPathStep } from "@/lib/settings-schema";
import { computePathProgress, MAX_PATHS, normalizeSteps, type LearningPathProgress, type PathVocabRow } from "./path-progress";

export type { LearningPathProgress, PathStepProgress, PathVocabRow } from "./path-progress";

/**
 * Custom learning paths (§19): learner-defined ordered lists of topics and/or
 * roadmap categories, stored in the settings JSON (`learningPaths`, `activePathId`).
 * Progress is always derived from persisted vocabulary, never stored.
 */

/** Vocabulary visible to the user, with learned = that user's own introduced/known state. */
export async function loadPathVocab(userId: string): Promise<PathVocabRow[]> {
  const actor = await actorById(userId);
  const rows = await prisma.vocabulary.findMany({
    where: roadmapVocabularyWhere(actor),
    select: {
      id: true,
      categoryKey: true,
      contentStatus: true,
      topic: { select: { name: true } },
      progress: { where: { userId }, select: { introducedAt: true, knownAt: true } },
    },
  });
  return rows.map((v) => ({
    id: v.id,
    categoryKey: v.categoryKey,
    topicName: v.topic?.name ?? null,
    ready: v.contentStatus === "READY",
    learned: !!(v.progress[0]?.introducedAt || v.progress[0]?.knownAt),
  }));
}

export async function getLearningPaths(userId: string): Promise<{ paths: LearningPathProgress[]; activePathId: string | null }> {
  const [settings, vocab, categories] = await Promise.all([getSettings(userId), loadPathVocab(userId), loadUserCategories(userId)]);
  const activePathId = settings.learningPaths.some((p) => p.id === settings.activePathId) ? settings.activePathId : null;
  return {
    paths: settings.learningPaths.map((p) => computePathProgress(p, vocab, categories, activePathId)),
    activePathId,
  };
}

async function validateSteps(steps: LearningPathStep[]): Promise<LearningPathStep[]> {
  const clean = normalizeSteps(steps);
  if (clean.length === 0) throw badRequest("Add at least one topic or category to the path.");
  const topicNames = clean.filter((s) => s.type === "topic").map((s) => s.value);
  const categoryKeys = clean.filter((s) => s.type === "category").map((s) => s.value);
  const [topics, categories] = await Promise.all([
    topicNames.length ? prisma.topic.findMany({ where: { name: { in: topicNames } }, select: { name: true } }) : [],
    categoryKeys.length ? prisma.roadmapCategory.findMany({ where: { key: { in: categoryKeys } }, select: { key: true } }) : [],
  ]);
  const knownTopics = new Set(topics.map((t) => t.name));
  const knownCategories = new Set(categories.map((c) => c.key));
  const unknown = clean.filter((s) => (s.type === "topic" ? !knownTopics.has(s.value) : !knownCategories.has(s.value)));
  if (unknown.length) throw badRequest(`Unknown ${unknown[0]!.type}: ${unknown[0]!.value}`, { unknown });
  return clean;
}

export async function createLearningPath(userId: string, input: { name: string; steps: LearningPathStep[] }): Promise<LearningPath> {
  return withWriteLock(async () => {
    const settings = await getSettings(userId);
    if (settings.learningPaths.length >= MAX_PATHS)
      throw new AppError("LIMIT_REACHED", `You can keep up to ${MAX_PATHS} learning paths.`, 409);
    const path: LearningPath = { id: `p-${randomUUID().slice(0, 8)}`, name: input.name.trim(), steps: await validateSteps(input.steps) };
    const hasActive = settings.learningPaths.some((p) => p.id === settings.activePathId);
    await updateSettings(userId, {
      learningPaths: [...settings.learningPaths, path],
      // The first path becomes the active one so "Continue path" works right away.
      activePathId: hasActive ? settings.activePathId : path.id,
    });
    return path;
  });
}

export async function updateLearningPath(
  userId: string,
  id: string,
  input: { name?: string; steps?: LearningPathStep[]; active?: boolean },
): Promise<LearningPath> {
  return withWriteLock(async () => {
    const settings = await getSettings(userId);
    const current = settings.learningPaths.find((p) => p.id === id);
    if (!current) throw notFound("Learning path");
    const next: LearningPath = {
      ...current,
      name: input.name !== undefined ? input.name.trim() : current.name,
      steps: input.steps !== undefined ? await validateSteps(input.steps) : current.steps,
    };
    let activePathId = settings.activePathId;
    if (input.active === true) activePathId = id;
    if (input.active === false && activePathId === id) activePathId = null;
    await updateSettings(userId, { learningPaths: settings.learningPaths.map((p) => (p.id === id ? next : p)), activePathId });
    return next;
  });
}

export async function deleteLearningPath(userId: string, id: string): Promise<{ ok: true }> {
  return withWriteLock(async () => {
    const settings = await getSettings(userId);
    if (!settings.learningPaths.some((p) => p.id === id)) throw notFound("Learning path");
    await updateSettings(userId, {
      learningPaths: settings.learningPaths.filter((p) => p.id !== id),
      activePathId: settings.activePathId === id ? null : settings.activePathId,
    });
    return { ok: true };
  });
}
