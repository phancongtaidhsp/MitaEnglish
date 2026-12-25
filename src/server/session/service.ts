import { Prisma, type Flashcard, type LearningSessionItem } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import type { Actor } from "@/server/auth/types";
import { AppError, notFound } from "@/server/errors";
import { getProfile, getSettings } from "@/server/settings/service";
import { loadDistractorPool, loadTargets } from "@/server/practice/content";
import { gradeExercise } from "@/server/practice/grade";
import { recordAttempt } from "@/server/practice/attempts";
import { awardXp, bumpDailyProgress, checkAchievements, unlockAchievement } from "@/server/progress/service";
import {
  getIntervalPreview,
  getNextDueCard,
  getReviewQueue,
  introduceVocabulary,
  markAsKnown,
  submitReview,
} from "@/server/srs/review-service";
import { actorById, readableVocabularyWhere, visibleVocabularyWhere } from "@/server/vocabulary/access";
import { getVocabularyView } from "@/server/vocabulary/queries";
import { generateExercise, generateFirstAvailable, type GenerateContext, type TargetItem } from "@/lib/practice/generators";
import { EXERCISE_META, type ExerciseFeedback, type ExerciseType, type GeneratedExercise } from "@/lib/practice/types";
import { createRng } from "@/lib/practice/random";
import { XP_RULES } from "@/lib/gamification";
import { addDaysToKey, dayKey, startOfDayKey } from "@/lib/time";
import { buildCardView, type CardVariant } from "./card-view";
import { itemsToReopen } from "@/lib/session/rewind";
import { orderByLevel, remedialTypes, wordLevel } from "@/lib/practice/adaptive";
import { SESSION_STEPS, STEP_LABELS, type ItemPayload, type SessionConfig, type SessionStep } from "./types";

type Tx = Prisma.TransactionClient;

interface ItemDraft {
  step: SessionStep;
  kind: ItemPayload["kind"];
  vocabularyId?: string | null;
  exerciseType?: ExerciseType | null;
  payload: ItemPayload;
  optional?: boolean;
}

const SECONDS_PER_REVIEW = 12;
const MINUTES_PER_NEW_WORD = 2.5;
const CEFR_RANK: Record<string, number> = { B1: 0, B2: 1, A2: 2, C1: 3, A1: 4, C2: 5 };

// ───────────────────────── Planning ─────────────────────────

export interface DailyPlan {
  reviewCount: number;
  newCount: number;
  newTarget: number;
  learnedToday: number;
  /** Rough time estimate for the plan (information only: it never limits the plan). */
  estimatedMinutes: number;
  notes: string[];
}

/**
 * Today's reviews (up to the daily review limit) and new words: the daily new-word target minus the
 * words already learned today. Chosen by number of words, never by study time.
 */
export async function planDailySession(userId: string, opts: { now?: Date; newTarget?: number; extra?: boolean } = {}): Promise<DailyPlan> {
  const settings = await getSettings(userId);
  const now = opts.now ?? new Date();
  const today = dayKey(now, settings.timezone);
  const actor = await actorById(userId);
  const [{ summary }, progress, candidates] = await Promise.all([
    getReviewQueue(userId, { now }),
    prisma.dailyProgress.findUnique({ where: { userId_dayKey: { userId, dayKey: today } } }),
    newWordCandidates(actor),
  ]);
  const available = candidates.length;
  const reviewCount = Math.min(summary.total, settings.dailyReviewLimit);
  const learnedToday = progress?.newWords ?? 0;
  const target = opts.newTarget ?? settings.dailyNewTarget;
  const notes: string[] = [];
  let newCount = opts.extra
    ? Math.min(target || settings.newWordGroupSize, settings.newWordGroupSize * 2)
    : Math.max(0, target - learnedToday);
  newCount = Math.min(newCount, available);
  if (available === 0) notes.push("No READY vocabulary left to introduce. Add or complete entries in the library.");
  const estimatedMinutes = Math.round((reviewCount * SECONDS_PER_REVIEW) / 60 + newCount * MINUTES_PER_NEW_WORD + 2);
  return { reviewCount, newCount, newTarget: target, learnedToday, estimatedMinutes, notes };
}

/**
 * READY entries the actor may still be taught: visible to them, not archived, and neither introduced,
 * marked known nor hidden in their own progress. Roadmap categories the user (or, without a personal
 * preference, the system default) disabled are left out. `priority` is the effective category priority.
 */
async function newWordCandidates(actor: Actor, filter: { categoryKey?: string | null; topic?: string | null } = {}) {
  const [rows, prefs] = await Promise.all([
    prisma.vocabulary.findMany({
      where: {
        AND: [
          visibleVocabularyWhere(actor),
          {
            contentStatus: "READY",
            archivedAt: null,
            progress: {
              none: { userId: actor.id, OR: [{ introducedAt: { not: null } }, { knownAt: { not: null } }, { hiddenAt: { not: null } }] },
            },
            ...(filter.categoryKey ? { categoryKey: filter.categoryKey } : {}),
            ...(filter.topic ? { topic: { name: filter.topic } } : {}),
          },
        ],
      },
      select: {
        id: true,
        cefr: true,
        priority: true,
        categoryKey: true,
        createdAt: true,
        category: { select: { enabled: true, priority: true, name: true } },
        topic: { select: { name: true } },
        progress: { where: { userId: actor.id }, select: { queuedAt: true } },
      },
    }),
    prisma.userCategoryPref.findMany({ where: { userId: actor.id }, select: { categoryKey: true, enabled: true, priority: true } }),
  ]);
  const pref = new Map(prefs.map((p) => [p.categoryKey, p]));
  return rows
    .filter((r) => !r.category || (pref.get(r.categoryKey!)?.enabled ?? r.category.enabled))
    .map((r) => ({
      ...r,
      queuedAt: r.progress[0]?.queuedAt ?? null,
      categoryPriority: r.category ? (pref.get(r.categoryKey!)?.priority ?? r.category.priority) : null,
    }));
}

/**
 * New-word selection for `actor`: queued entries first, then enabled roadmap categories by
 * priority, B1–B2 before C1 (C1/C2 share grows as you learn more), interleaved
 * across categories.
 */
export async function pickNewWords(
  actor: Actor,
  count: number,
  filter: { categoryKey?: string | null; topic?: string | null } = {},
): Promise<string[]> {
  if (count <= 0) return [];
  const [rows, learned] = await Promise.all([
    newWordCandidates(actor, filter),
    prisma.vocabularyProgress.count({ where: { userId: actor.id, introducedAt: { not: null } } }),
  ]);
  // Preferred topics from the learner profile (category or topic names) come first within a category.
  const preferred = (await getProfile(actor.id)).preferredTopics.map((t) => t.toLowerCase());
  const isPreferred = (r: (typeof rows)[number]) => {
    const names = [r.topic?.name, r.category?.name].filter((n): n is string => !!n).map((n) => n.toLowerCase());
    return names.some((n) => preferred.some((p) => n === p || n.includes(p) || p.includes(n)));
  };
  const queued = rows.filter((r) => r.queuedAt).sort((a, b) => a.queuedAt!.getTime() - b.queuedAt!.getTime());
  const rest = rows
    .filter((r) => !r.queuedAt)
    .sort(
      (a, b) =>
        (b.categoryPriority ?? 3) - (a.categoryPriority ?? 3) ||
        Number(isPreferred(b)) - Number(isPreferred(a)) ||
        (CEFR_RANK[a.cefr ?? ""] ?? 3) - (CEFR_RANK[b.cefr ?? ""] ?? 3) ||
        b.priority - a.priority ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    );
  const advancedShare = learned < 30 ? 0.2 : learned < 100 ? 0.35 : 0.5;
  const maxAdvanced = Math.max(1, Math.floor(count * advancedShare));
  // Interleave categories (round robin) for variety.
  const byCategory = new Map<string, typeof rest>();
  for (const r of rest) byCategory.set(r.categoryKey ?? "-", [...(byCategory.get(r.categoryKey ?? "-") ?? []), r]);
  const interleaved: typeof rest = [];
  const lists = [...byCategory.values()];
  while (lists.some((l) => l.length)) for (const l of lists) if (l.length) interleaved.push(l.shift()!);

  const picked: string[] = queued.slice(0, count).map((r) => r.id);
  let advanced = 0;
  for (const r of interleaved) {
    if (picked.length >= count) break;
    const isAdvanced = (CEFR_RANK[r.cefr ?? ""] ?? 3) >= 3;
    if (isAdvanced && advanced >= maxAdvanced) continue;
    if (isAdvanced) advanced++;
    picked.push(r.id);
  }
  // Fill with any remaining (including advanced) if still short.
  for (const r of interleaved) {
    if (picked.length >= count) break;
    if (!picked.includes(r.id)) picked.push(r.id);
  }
  return picked;
}

// ───────────────────────── Building ─────────────────────────

function exerciseDraft(step: SessionStep, ex: GeneratedExercise, optional = false): ItemDraft {
  return {
    step,
    kind: "EXERCISE",
    vocabularyId: ex.public.vocabularyId,
    exerciseType: ex.public.type,
    payload: { kind: "EXERCISE", exercise: ex },
    optional: optional || !EXERCISE_META[ex.public.type].objective,
  };
}

function learningItems(targets: TargetItem[], ctx: GenerateContext, groupSize: number, seed: string): ItemDraft[] {
  const rng = createRng(seed);
  const drafts: ItemDraft[] = [];
  const retrievalTypes: ExerciseType[] = ["MCQ_WORD", "FILL_BLANK", "COLLOCATION", "MCQ_DEFINITION", "MCQ_MEANING", "RECALL_WORD"];

  for (let g = 0; g * groupSize < targets.length; g++) {
    const group = targets.slice(g * groupSize, (g + 1) * groupSize);
    for (const t of group)
      drafts.push({ step: "NEW", kind: "INTRODUCE", vocabularyId: t.id, payload: { kind: "INTRODUCE", vocabularyId: t.id, group: g + 1 } });
    // Immediate retrieval, interleaved across the group: recognition card first, then two exercises.
    const rounds: ItemDraft[][] = [[], [], []];
    group.forEach((t, i) => {
      rounds[0]!.push({
        step: "RETRIEVAL",
        kind: "FLASHCARD",
        vocabularyId: t.id,
        payload: { kind: "FLASHCARD", vocabularyId: t.id, senseIndex: 0, cardKind: "RECOGNITION" },
      });
      const order = [...retrievalTypes.slice(i % retrievalTypes.length), ...retrievalTypes.slice(0, i % retrievalTypes.length)];
      const first = generateFirstAvailable(order, t, ctx);
      const second = first ? generateFirstAvailable(order.filter((x) => x !== first.public.type).slice(1), t, ctx) : null;
      if (first) rounds[1]!.push(exerciseDraft("RETRIEVAL", first));
      if (second) rounds[2]!.push(exerciseDraft("RETRIEVAL", second));
    });
    for (const r of rounds) drafts.push(...rng.shuffle(r));
  }

  // Contextual practice across all new words: workplace sentences, daily conversation, IELTS sentences,
  // a short reading, then nuance types. Rotation runs over emitted items so the first ones cover each context.
  const contextTypes: ExerciseType[] = [
    "WORKPLACE_CLOZE",
    "CONVERSATION",
    "IELTS_CLOZE",
    "READING",
    "CONTEXT_SELECTION",
    "SYNONYM_CHOICE",
    "WORD_FAMILY",
    "ERROR_CORRECTION",
  ];
  let contextCount = 0;
  targets.forEach((t, i) => {
    // The four core contexts (workplace, conversation, IELTS, reading) always come first; after that,
    // about one context item per two words keeps the session within its time budget.
    if (contextCount >= 4 && i % 2 === 1 && targets.length > 3) return;
    const k = contextCount % contextTypes.length;
    const order = [...contextTypes.slice(k), ...contextTypes.slice(0, k)];
    const ex = generateFirstAvailable(order, t, { ...ctx, companions: targets });
    if (ex) {
      drafts.push(exerciseDraft("CONTEXT", ex));
      contextCount++;
    }
  });
  if (targets.length >= 3) {
    const m = generateExercise("MATCHING", targets[0]!, { ...ctx, companions: targets.slice(0, 5) });
    if (m) drafts.push(exerciseDraft("CONTEXT", m));
  }
  const dictation = targets[targets.length - 1] && generateExercise("DICTATION", targets[targets.length - 1]!, ctx);
  if (dictation) drafts.push(exerciseDraft("CONTEXT", dictation, true));

  // Active production: production cards for every new word, plus optional open tasks.
  for (const t of rng.shuffle(targets)) {
    drafts.push({
      step: "PRODUCTION",
      kind: "FLASHCARD",
      vocabularyId: t.id,
      payload: { kind: "FLASHCARD", vocabularyId: t.id, senseIndex: 0, cardKind: "PRODUCTION" },
    });
  }
  const open: ExerciseType[] = ["TRANSLATE_VI_EN", "SENTENCE_BUILD", "WORKPLACE_SIM", "IELTS_SPEAKING"];
  targets.slice(0, 4).forEach((t, i) => {
    const ex = generateExercise(open[i % open.length]!, t, ctx);
    if (ex) drafts.push(exerciseDraft("PRODUCTION", ex, true));
  });
  return drafts;
}

async function warmUpItems(actor: Actor, now: Date, tz: string, ctx: GenerateContext, exclude: Set<string>): Promise<ItemDraft[]> {
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const today = dayKey(now, tz);
  const [wrong, recent] = await Promise.all([
    prisma.exerciseAttempt.findMany({
      where: {
        userId: actor.id,
        isCorrect: false,
        createdAt: { gte: since },
        vocabularyId: { not: null },
        vocabulary: { contentStatus: "READY" },
      },
      orderBy: { createdAt: "desc" },
      select: { vocabularyId: true, exerciseType: true },
      take: 40,
    }),
    prisma.vocabularyProgress.findMany({
      where: {
        userId: actor.id,
        introducedAt: { gte: startOfDayKey(addDaysToKey(today, -3), tz), lt: startOfDayKey(today, tz) },
        vocabulary: { contentStatus: "READY" },
      },
      select: { vocabularyId: true },
      take: 10,
    }),
  ]);
  const wrongIds = [...new Set(wrong.map((w) => w.vocabularyId!))].filter((id) => !exclude.has(id)).slice(0, 3);
  const recentIds = recent
    .map((r) => r.vocabularyId)
    .filter((id) => !exclude.has(id) && !wrongIds.includes(id))
    .slice(0, 2);
  const targets = await loadTargets(actor, [...wrongIds, ...recentIds]);
  return targets
    .map((t) => {
      const failedTypes = wrong.filter((w) => w.vocabularyId === t.id).map((w) => w.exerciseType);
      const order: ExerciseType[] = (["RECALL_WORD", "MCQ_MEANING", "FILL_BLANK", "MCQ_WORD"] as ExerciseType[]).filter(
        (x) => !failedTypes.includes(x),
      );
      const ex = generateFirstAvailable(order, t, ctx);
      return ex ? exerciseDraft("WARM_UP", ex) : null;
    })
    .filter((d): d is ItemDraft => d !== null);
}

async function createSession(
  userId: string,
  type: "DAILY" | "PRACTICE" | "WEAK" | "TOPIC",
  title: string,
  config: SessionConfig,
  drafts: ItemDraft[],
  now: Date,
  tz: string,
) {
  if (drafts.length === 0) throw new AppError("NOTHING_TO_STUDY", "There is nothing to study right now.", 409);
  return withWriteLock(() =>
    prisma.$transaction(
      async (tx) => {
        const session = await tx.learningSession.create({
          data: { userId, type, title, dayKey: dayKey(now, tz), config: config as unknown as Prisma.InputJsonValue, startedAt: now },
        });
        await tx.learningSessionItem.createMany({
          data: drafts.map((d, order) => ({
            sessionId: session.id,
            order,
            step: d.step,
            kind: d.kind,
            vocabularyId: d.vocabularyId ?? null,
            exerciseType: d.exerciseType ?? null,
            payload: d.payload as unknown as Prisma.InputJsonValue,
            optional: d.optional ?? false,
          })),
        });
        return session;
      },
      { timeout: 30_000 },
    ),
  );
}

/**
 * The resumable session (active or paused), most recent first. A daily session only resumes on its own
 * day: from the next day "Today's learning" starts a fresh one (and closes the old one, see below).
 */
export async function getResumableSession(userId: string, now = new Date()) {
  const { timezone } = await getSettings(userId);
  return prisma.learningSession.findFirst({
    where: { userId, status: { in: ["ACTIVE", "PAUSED"] }, OR: [{ type: { not: "DAILY" } }, { dayKey: dayKey(now, timezone) }] },
    orderBy: { updatedAt: "desc" },
    include: { _count: { select: { items: true } } },
  });
}

export async function startDailySession(actor: Actor, opts: { now?: Date; newTarget?: number; extra?: boolean } = {}) {
  // Under the (re-entrant) write lock so two concurrent requests cannot both create today's session.
  return withWriteLock(() => startDailySessionLocked(actor, opts));
}

async function startDailySessionLocked(actor: Actor, opts: { now?: Date; newTarget?: number; extra?: boolean }) {
  const settings = await getSettings(actor.id);
  const now = opts.now ?? new Date();
  const today = dayKey(now, settings.timezone);
  const existing = await prisma.learningSession.findFirst({
    where: { userId: actor.id, type: "DAILY", status: { in: ["ACTIVE", "PAUSED"] }, dayKey: today },
  });
  if (existing && !opts.extra) return existing;
  // Unfinished daily sessions of earlier days are closed: their review list and plan are out of date.
  // What was answered in them stays recorded.
  await prisma.learningSession.updateMany({
    where: { userId: actor.id, type: "DAILY", status: { in: ["ACTIVE", "PAUSED"] }, dayKey: { lt: today } },
    data: { status: "ABANDONED", completedAt: now },
  });

  const plan = await planDailySession(actor.id, { ...opts, now });
  const [newIds, pool, { cards }] = await Promise.all([
    pickNewWords(actor, plan.newCount),
    loadDistractorPool(actor),
    getReviewQueue(actor.id, { now, limit: plan.reviewCount }),
  ]);
  const targets = await loadTargets(actor, newIds);
  const ctx: GenerateContext = { pool, seed: `${today}:${now.getTime()}` };

  const drafts: ItemDraft[] = [];
  if (!opts.extra) drafts.push(...(await warmUpItems(actor, now, settings.timezone, ctx, new Set(cards.map((c) => c.vocabularyId)))));
  if (cards.length)
    drafts.push({ step: "REVIEW", kind: "REVIEW_BLOCK", payload: { kind: "REVIEW_BLOCK", cardIds: cards.map((c) => c.id) } });
  drafts.push(...learningItems(targets, ctx, settings.newWordGroupSize, ctx.seed));

  const config: SessionConfig = {
    newWordIds: newIds,
    groupSize: settings.newWordGroupSize,
    mistakesGenerated: false,
    plannedReviews: cards.length,
  };
  return createSession(actor.id, "DAILY", opts.extra ? "Extra learning" : "Today's learning", config, drafts, now, settings.timezone);
}

export async function startTopicSession(
  actor: Actor,
  opts: { categoryKey?: string | null; topic?: string | null; count?: number; now?: Date },
) {
  const settings = await getSettings(actor.id);
  const now = opts.now ?? new Date();
  const ids = await pickNewWords(actor, opts.count ?? settings.newWordGroupSize, { categoryKey: opts.categoryKey, topic: opts.topic });
  if (ids.length === 0) throw new AppError("NOTHING_TO_STUDY", "No new READY vocabulary in this topic.", 409);
  const [targets, pool] = await Promise.all([loadTargets(actor, ids), loadDistractorPool(actor)]);
  const ctx: GenerateContext = { pool, seed: `topic:${now.getTime()}` };
  const config: SessionConfig = {
    newWordIds: ids,
    groupSize: settings.newWordGroupSize,
    mistakesGenerated: false,
    plannedReviews: 0,
    categoryKey: opts.categoryKey ?? null,
    topic: opts.topic ?? null,
  };
  return createSession(
    actor.id,
    "TOPIC",
    opts.topic ? `Topic: ${opts.topic}` : "Topic session",
    config,
    learningItems(targets, ctx, settings.newWordGroupSize, ctx.seed),
    now,
    settings.timezone,
  );
}

export type PracticeSource = "recent" | "weak" | "due-soon" | "all" | "selected" | "favorites";

export async function startPracticeSession(
  actor: Actor,
  opts: {
    types: ExerciseType[];
    source: PracticeSource;
    vocabularyIds?: string[];
    count?: number;
    categoryKey?: string | null;
    now?: Date;
  },
) {
  const settings = await getSettings(actor.id);
  const now = opts.now ?? new Date();
  const count = Math.min(Math.max(opts.count ?? 10, 1), 40);
  // Only READY entries the learner can read (their own words, shared words, shared words they already learn).
  const vocabWhere: Prisma.VocabularyWhereInput = { AND: [{ contentStatus: "READY" }, readableVocabularyWhere(actor)] };
  if (opts.categoryKey) (vocabWhere.AND as Prisma.VocabularyWhereInput[]).push({ categoryKey: opts.categoryKey });
  // Sources about the learner's own state read their VocabularyProgress; "selected" and "all" read the library.
  const progressWhere: Prisma.VocabularyProgressWhereInput | null =
    opts.source === "selected" && opts.vocabularyIds?.length
      ? null
      : opts.source === "weak"
        ? { isWeak: true }
        : opts.source === "recent"
          ? { introducedAt: { not: null } }
          : opts.source === "due-soon"
            ? { nextDueAt: { lt: new Date(now.getTime() + 3 * 86_400_000) } }
            : opts.source === "favorites"
              ? { isFavorite: true }
              : null;
  let candidates: { id: string }[];
  if (progressWhere) {
    const rows = await prisma.vocabularyProgress.findMany({
      where: { userId: actor.id, ...progressWhere, vocabulary: vocabWhere },
      orderBy: opts.source === "recent" ? { introducedAt: "desc" } : { updatedAt: "desc" },
      select: { vocabularyId: true },
      take: 200,
    });
    candidates = rows.map((r) => ({ id: r.vocabularyId }));
  } else {
    if (opts.source === "selected" && opts.vocabularyIds?.length)
      (vocabWhere.AND as Prisma.VocabularyWhereInput[]).push({ id: { in: opts.vocabularyIds } });
    candidates = await prisma.vocabulary.findMany({ where: vocabWhere, orderBy: { updatedAt: "desc" }, select: { id: true }, take: 200 });
  }
  if (candidates.length === 0) throw new AppError("NOTHING_TO_STUDY", "No vocabulary matches this practice selection yet.", 409);
  const rng = createRng(`practice:${now.getTime()}`);
  const chosen = (opts.source === "recent" ? candidates.slice(0, 30) : rng.shuffle(candidates)).map((c) => c.id);
  const targets = await loadTargets(actor, rng.shuffle(chosen).slice(0, Math.max(4, Math.ceil(count / 2))));
  const pool = await loadDistractorPool(actor);
  const ctx: GenerateContext = { pool, seed: `practice:${now.getTime()}`, companions: targets };
  const types = opts.types.length
    ? opts.types
    : (["MCQ_WORD", "FILL_BLANK", "COLLOCATION", "RECALL_WORD", "CONTEXT_SELECTION"] as ExerciseType[]);

  // Adaptive difficulty: each word starts at the demand level it is ready for (recognise → produce with a
  // cue → produce freely), based on its status, weak flag and practice accuracy.
  const progress = await prisma.vocabularyProgress.findMany({
    where: { userId: actor.id, vocabularyId: { in: targets.map((t) => t.id) } },
    select: { vocabularyId: true, learningStatus: true, isWeak: true, attempts: true, correctAttempts: true },
  });
  const orderFor = new Map(
    targets.map((t) => {
      const p = progress.find((x) => x.vocabularyId === t.id);
      const level = wordLevel({
        learningStatus: p?.learningStatus ?? null,
        isWeak: p?.isWeak ?? false,
        accuracy: p && p.attempts >= 4 ? p.correctAttempts / p.attempts : null,
      });
      return [t.id, orderByLevel(types, level)] as const;
    }),
  );
  const perWord = new Map<string, number>();
  const drafts: ItemDraft[] = [];
  let guard = 0;
  while (drafts.length < count && guard < count * 6) {
    const t = targets[guard % targets.length]!;
    const k = perWord.get(t.id) ?? 0;
    const ordered = orderFor.get(t.id) ?? types;
    const type = ordered[k % ordered.length]!;
    perWord.set(t.id, k + 1);
    guard++;
    const ex = generateExercise(type, t, { ...ctx, seed: `${ctx.seed}:${guard}` });
    if (ex) drafts.push(exerciseDraft("CONTEXT", ex, false));
  }
  const config: SessionConfig = { newWordIds: [], groupSize: 0, mistakesGenerated: false, plannedReviews: 0 };
  return createSession(
    actor.id,
    opts.source === "weak" ? "WEAK" : "PRACTICE",
    opts.source === "weak" ? "Weak words practice" : "Practice",
    config,
    drafts,
    now,
    settings.timezone,
  );
}

/** Remedial session for weak words: revisit content, then varied exercises. */
export async function startWeakSession(actor: Actor, opts: { vocabularyIds?: string[]; count?: number; now?: Date } = {}) {
  const settings = await getSettings(actor.id);
  const now = opts.now ?? new Date();
  const weak = await prisma.vocabularyProgress.findMany({
    where: {
      userId: actor.id,
      isWeak: true,
      vocabulary: { AND: [{ contentStatus: "READY" }, readableVocabularyWhere(actor)] },
      ...(opts.vocabularyIds ? { vocabularyId: { in: opts.vocabularyIds } } : {}),
    },
    orderBy: { weakScore: "desc" },
    take: opts.count ?? 6,
    select: { vocabularyId: true, weakReasons: true },
  });
  if (weak.length === 0) throw new AppError("NOTHING_TO_STUDY", "You have no weak words right now. Great work!", 409);
  const targets = await loadTargets(
    actor,
    weak.map((w) => w.vocabularyId),
  );
  const pool = await loadDistractorPool(actor);
  const ctx: GenerateContext = { pool, seed: `weak:${now.getTime()}`, companions: targets };
  const drafts: ItemDraft[] = [];
  for (const t of targets) {
    drafts.push({
      step: "NEW",
      kind: "INTRODUCE",
      vocabularyId: t.id,
      payload: { kind: "INTRODUCE", vocabularyId: t.id, group: 1, revisit: true },
    });
  }
  // Personalised remediation: exercise types follow the reasons each word is weak, avoiding the types
  // it was recently answered wrongly in, so the learner meets it in a new way.
  const failed = await prisma.exerciseAttempt.findMany({
    where: {
      userId: actor.id,
      vocabularyId: { in: targets.map((t) => t.id) },
      isCorrect: false,
      createdAt: { gte: new Date(now.getTime() - 14 * 86_400_000) },
    },
    select: { vocabularyId: true, exerciseType: true },
  });
  for (const t of targets) {
    const reasons = (weak.find((w) => w.vocabularyId === t.id)?.weakReasons as string[] | null) ?? [];
    const order = remedialTypes(
      reasons,
      failed.filter((f) => f.vocabularyId === t.id).map((f) => f.exerciseType),
    );
    let added = 0;
    for (const type of order) {
      if (added >= 3) break;
      const ex = generateExercise(type, t, { ...ctx, seed: `${ctx.seed}:${t.id}:${type}` });
      if (ex) {
        drafts.push(exerciseDraft("RETRIEVAL", ex));
        added++;
      }
    }
  }
  const sentence = targets[0] && generateExercise("SENTENCE_BUILD", targets[0], ctx);
  if (sentence) drafts.push(exerciseDraft("PRODUCTION", sentence, true));
  const config: SessionConfig = { newWordIds: [], groupSize: 0, mistakesGenerated: false, plannedReviews: 0 };
  return createSession(actor.id, "WEAK", "Weak words", config, drafts, now, settings.timezone);
}

// ───────────────────────── State ─────────────────────────

function payloadOf(item: LearningSessionItem): ItemPayload {
  return item.payload as unknown as ItemPayload;
}

/**
 * Items whose vocabulary was deleted, archived or became incomplete after the
 * session was built can never be completed: mark them SKIPPED so the session
 * always moves forward. Introduction items need a READY entry; other items need
 * the entry to still exist and not be archived.
 */
async function skipUnavailableItems(actor: Actor, sessionId: string) {
  const pending = await prisma.learningSessionItem.findMany({
    where: { sessionId, status: "PENDING", vocabularyId: { not: null } },
    select: { id: true, kind: true, vocabularyId: true },
  });
  if (pending.length === 0) return 0;
  const ids = [...new Set(pending.map((p) => p.vocabularyId!))];
  // Items need a word the learner can still read; introductions also need one they may still be taught.
  const [readable, visible] = await Promise.all([
    prisma.vocabulary.findMany({
      where: { AND: [{ id: { in: ids } }, readableVocabularyWhere(actor)] },
      select: { id: true, contentStatus: true },
    }),
    prisma.vocabulary.findMany({ where: { AND: [{ id: { in: ids } }, visibleVocabularyWhere(actor)] }, select: { id: true } }),
  ]);
  const status = new Map(readable.map((v) => [v.id, v.contentStatus]));
  const visibleIds = new Set(visible.map((v) => v.id));
  const unavailable = pending.filter((p) => {
    const st = status.get(p.vocabularyId!);
    if (!st || st === "ARCHIVED") return true;
    return p.kind === "INTRODUCE" && (st !== "READY" || !visibleIds.has(p.vocabularyId!));
  });
  if (unavailable.length === 0) return 0;
  await withWriteLock(() =>
    prisma.learningSessionItem.updateMany({
      where: { id: { in: unavailable.map((u) => u.id) }, status: "PENDING" },
      data: { status: "SKIPPED", completedAt: new Date(), result: { unavailable: true } },
    }),
  );
  return unavailable.length;
}

async function resolveCard(userId: string, vocabularyId: string, senseIndex: number, kind: "RECOGNITION" | "PRODUCTION") {
  return (
    (await prisma.flashcard.findFirst({ where: { userId, vocabularyId, kind, sense: { order: senseIndex } } })) ??
    (await prisma.flashcard.findFirst({ where: { userId, vocabularyId, kind }, orderBy: { sense: { order: "asc" } } }))
  );
}

async function itemView(actor: Actor, item: LearningSessionItem, sessionId: string, sessionConfig: Prisma.JsonValue) {
  const userId = actor.id;
  const p = payloadOf(item);
  const base = { id: item.id, step: item.step, kind: item.kind, optional: item.optional, status: item.status };
  switch (p.kind) {
    case "INTRODUCE":
      return { ...base, introduce: { vocabulary: await getVocabularyView(actor, p.vocabularyId), group: p.group, revisit: !!p.revisit } };
    case "FLASHCARD": {
      const card = await resolveCard(userId, p.vocabularyId, p.senseIndex, p.cardKind);
      if (!card) return { ...base, missingCard: true };
      const view = await getVocabularyView(actor, p.vocabularyId);
      const senseIndex = view.doc.senses.findIndex((s) => s.id === card.senseId);
      const cv = buildCardView({
        cardId: card.id,
        kind: card.kind,
        reps: card.reps,
        doc: view.doc,
        senseIndex: Math.max(0, senseIndex),
        variant: p.variant,
      });
      return {
        ...base,
        flashcard: {
          cardId: card.id,
          version: card.version,
          state: card.state,
          reps: card.reps,
          lapses: card.lapses,
          isLeech: card.isLeech,
          ...cv,
          intervals: await getIntervalPreview(userId, card),
          practiceOnly: await isPracticeOnly(userId, item.id, sessionConfig),
          vocabulary: view,
        },
      };
    }
    case "REVIEW_BLOCK": {
      const next = await getNextDueCard(userId, { cardIds: p.cardIds });
      if (!next.card)
        return {
          ...base,
          reviewBlock: {
            done: true,
            waiting: next.waitingLearning,
            nextWaitingDue: next.nextWaitingDue?.toISOString() ?? null,
            total: p.cardIds.length,
          },
        };
      const view = await getVocabularyView(actor, next.card.vocabularyId);
      const senseIndex = view.doc.senses.findIndex((s) => s.id === next.card!.senseId);
      const cv = buildCardView({
        cardId: next.card.id,
        kind: next.card.kind,
        reps: next.card.reps,
        doc: view.doc,
        senseIndex: Math.max(0, senseIndex),
      });
      const reviewedInSession = await prisma.reviewLog.count({ where: { userId, sessionId, cardId: { in: p.cardIds } } });
      return {
        ...base,
        reviewBlock: {
          done: false,
          remaining: next.remaining,
          reviewed: reviewedInSession,
          total: p.cardIds.length,
          card: {
            cardId: next.card.id,
            version: next.card.version,
            state: next.card.state,
            reps: next.card.reps,
            lapses: next.card.lapses,
            isLeech: next.card.isLeech,
            ...cv,
            intervals: await getIntervalPreview(userId, next.card),
            vocabulary: view,
          },
        },
      };
    }
    case "EXERCISE":
      return { ...base, exercise: p.exercise.public };
  }
}

/** 404 unless the session belongs to `userId`. */
async function assertSessionOwner(userId: string, sessionId: string) {
  const owned = await prisma.learningSession.findFirst({ where: { id: sessionId, userId }, select: { id: true } });
  if (!owned) throw notFound("Session");
}

export async function getSessionState(userId: string, id: string) {
  await assertSessionOwner(userId, id);
  const actor = await actorById(userId);
  await skipUnavailableItems(actor, id);
  const session = await prisma.learningSession.findFirst({ where: { id, userId }, include: { items: { orderBy: { order: "asc" } } } });
  if (!session) throw notFound("Session");
  const config = session.config as unknown as SessionConfig;
  if (session.status === "ACTIVE" || session.status === "PAUSED") {
    const pendingMain = session.items.filter((i) => i.status === "PENDING" && i.step !== "MISTAKES");
    if (pendingMain.length === 0 && !config.mistakesGenerated) {
      await generateMistakeItems(actor, id);
      return getSessionState(userId, id);
    }
  }
  const steps = SESSION_STEPS.map((step) => {
    const items = session.items.filter((i) => i.step === step);
    return { step, ...STEP_LABELS[step], total: items.length, done: items.filter((i) => i.status !== "PENDING").length };
  }).filter((s) => s.total > 0);
  const current = session.items.find((i) => i.status === "PENDING") ?? null;
  const done = session.items.filter((i) => i.status !== "PENDING").length;
  return {
    session: {
      id: session.id,
      type: session.type,
      title: session.title,
      status: session.status,
      startedAt: session.startedAt.toISOString(),
      activeMs: session.activeMs,
      totalItems: session.items.length,
      doneItems: done,
    },
    steps,
    current: current ? await itemView(actor, current, id, session.config) : null,
    // Words already introduced in this session, in order: the learning screen's previous/next navigation.
    introduced: session.items
      .filter((i) => i.kind === "INTRODUCE" && i.status === "DONE" && i.vocabularyId && !(payloadOf(i) as { revisit?: boolean }).revisit)
      .map((i) => i.vocabularyId!),
    extraPractice: Object.keys(config.extra ?? {}),
    // Screens already passed, oldest first: "Back" shows them read-only (getPassedScreen).
    passed: await passedScreens(userId, id, session.items, config),
    // "Restart" from the beginning, see restartSession.
    canRestart: session.status !== "ABANDONED" && done > 0,
    finished: !current,
    summary: session.summary ?? null,
  };
}

// ───────────────────────── Looking back ─────────────────────────

/** A screen the learner went through: a finished item, or one rated card of a review block. */
export interface PassedScreen {
  itemId: string;
  reviewLogId?: string;
}

/** Items skipped automatically (known or unavailable words) were never on screen. */
function wasOnScreen(item: LearningSessionItem) {
  return (
    item.status === "DONE" || (item.status === "SKIPPED" && !!(item.result as { skippedByLearner?: boolean } | null)?.skippedByLearner)
  );
}

/** Reviews given in this session's review blocks since it was last restarted (flashcard items use `item:` keys). */
function blockReviewsWhere(userId: string, sessionId: string, cardIds: string[], config: SessionConfig): Prisma.ReviewLogWhereInput {
  return {
    userId,
    sessionId,
    cardId: { in: cardIds },
    NOT: { clientRequestId: { startsWith: "item:" } },
    ...(config.restartedAt ? { reviewedAt: { gte: new Date(config.restartedAt) } } : {}),
  };
}

async function passedScreens(
  userId: string,
  sessionId: string,
  items: LearningSessionItem[],
  config: SessionConfig,
): Promise<PassedScreen[]> {
  const cardsOf = (item: LearningSessionItem) => {
    const p = payloadOf(item);
    return p.kind === "REVIEW_BLOCK" ? p.cardIds : [];
  };
  const cardIds = items.flatMap(cardsOf);
  const logs = cardIds.length
    ? await prisma.reviewLog.findMany({
        where: blockReviewsWhere(userId, sessionId, cardIds, config),
        orderBy: [{ reviewedAt: "asc" }, { id: "asc" }],
        select: { id: true, cardId: true },
      })
    : [];
  return items.flatMap((item): PassedScreen[] => {
    if (item.kind !== "REVIEW_BLOCK") return wasOnScreen(item) ? [{ itemId: item.id }] : [];
    const cards = new Set(cardsOf(item));
    return logs.filter((l) => cards.has(l.cardId)).map((l) => ({ itemId: item.id, reviewLogId: l.id }));
  });
}

/**
 * One screen the learner already went through, as they left it (their answer or rating included).
 * Read-only: looking back never changes the session, the answers or the review schedule.
 */
export async function getPassedScreen(userId: string, sessionId: string, itemId: string, reviewLogId?: string) {
  const item = await prisma.learningSessionItem.findFirst({
    where: { id: itemId, sessionId, session: { userId } },
    include: { session: { select: { config: true } } },
  });
  if (!item) throw notFound("Session item");
  const actor = await actorById(userId);
  const p = payloadOf(item);
  const base = { id: item.id, step: item.step, kind: item.kind };

  if (p.kind === "REVIEW_BLOCK") {
    const log = reviewLogId
      ? await prisma.reviewLog.findFirst({
          where: {
            AND: [{ id: reviewLogId }, blockReviewsWhere(userId, sessionId, p.cardIds, item.session.config as unknown as SessionConfig)],
          },
          include: { card: true },
        })
      : null;
    if (!log) throw notFound("Passed screen");
    return { ...base, flashcard: await passedCard(actor, log.card, log.variant), rating: log.rating };
  }

  // The answer of a screen that is still open must not be readable here.
  if (!wasOnScreen(item)) throw notFound("Passed screen");
  switch (p.kind) {
    case "INTRODUCE":
      return { ...base, vocabulary: await getVocabularyView(actor, p.vocabularyId) };
    case "FLASHCARD": {
      const card = await resolveCard(userId, p.vocabularyId, p.senseIndex, p.cardKind);
      if (!card) throw notFound("Passed screen");
      const rating = (item.result as { rating?: number } | null)?.rating ?? null;
      return { ...base, flashcard: await passedCard(actor, card, p.variant), rating };
    }
    case "EXERCISE": {
      const r = (item.result ?? {}) as { answer?: string | null; feedback?: ExerciseFeedback; aiFeedback?: unknown };
      return {
        ...base,
        exercise: p.exercise.public,
        answer: r.answer ?? null,
        feedback: r.feedback ?? null,
        aiFeedback: r.aiFeedback ?? null,
      };
    }
  }
}

async function passedCard(actor: Actor, card: Flashcard, variant: string | null | undefined) {
  const view = await getVocabularyView(actor, card.vocabularyId);
  const cv = buildCardView({
    cardId: card.id,
    kind: card.kind,
    reps: card.reps,
    doc: view.doc,
    senseIndex: Math.max(
      0,
      view.doc.senses.findIndex((s) => s.id === card.senseId),
    ),
    variant: (variant ?? undefined) as CardVariant | undefined,
  });
  return {
    cardId: card.id,
    version: card.version,
    state: card.state,
    reps: card.reps,
    lapses: card.lapses,
    isLeech: card.isLeech,
    ...cv,
    intervals: [],
    vocabulary: view,
  };
}

// ───────────────────────── Actions ─────────────────────────

export type ItemAction =
  | { action: "complete" }
  | { action: "known" }
  | { action: "skip" }
  | {
      action: "review";
      rating: 1 | 2 | 3 | 4;
      clientRequestId: string;
      durationMs?: number;
      cardId?: string;
      expectedVersion?: number;
      variant?: string;
    }
  | { action: "answer"; answer: unknown; clientRequestId: string; hintUsed?: boolean; responseMs?: number }
  | {
      action: "self";
      correct: boolean;
      answer?: string;
      clientRequestId: string;
      hintUsed?: boolean;
      responseMs?: number;
      aiFeedback?: unknown;
    }
  | { action: "finish-block" }
  /** "Add to practice" from the learning screen: append one extra exercise for this word to the session. */
  | { action: "extra" };

async function markItem(tx: Tx, itemId: string, status: "DONE" | "SKIPPED", result?: unknown) {
  await tx.learningSessionItem.update({
    where: { id: itemId },
    data: { status, completedAt: new Date(), ...(result !== undefined ? { result: result as Prisma.InputJsonValue } : {}) },
  });
}

/** Idempotency key for answering an item; a reopened item ("Restart") gets a fresh one. */
function itemRequestKey(itemId: string, config: Prisma.JsonValue) {
  const n = (config as unknown as SessionConfig | null)?.reopens?.[itemId] ?? 0;
  return n ? `item:${itemId}:r${n}` : `item:${itemId}`;
}

/**
 * True when this flashcard item was already rated and then reopened by "Restart". Going through
 * it again is practice only: just the first rating reaches FSRS. (An undone rating no longer counts.)
 */
async function isPracticeOnly(userId: string, itemId: string, config: Prisma.JsonValue): Promise<boolean> {
  const n = (config as unknown as SessionConfig | null)?.reopens?.[itemId] ?? 0;
  if (n === 0) return false;
  const keys = Array.from({ length: n }, (_, i) => (i ? `item:${itemId}:r${i}` : `item:${itemId}`));
  return (await prisma.reviewLog.count({ where: { userId, clientRequestId: { in: keys } } })) > 0;
}

export async function performItemAction(
  userId: string,
  sessionId: string,
  itemId: string,
  input: ItemAction,
): Promise<{ feedback?: ExerciseFeedback; review?: unknown; done: boolean }> {
  await assertSessionOwner(userId, sessionId);
  const [settings, actor] = await Promise.all([getSettings(userId), actorById(userId)]);
  await skipUnavailableItems(actor, sessionId);
  const item = await prisma.learningSessionItem.findFirst({
    where: { id: itemId, sessionId, session: { userId } },
    include: { session: true },
  });
  if (!item) throw notFound("Session item");
  if (item.session.status === "COMPLETED" || item.session.status === "ABANDONED")
    throw new AppError("SESSION_CLOSED", "This session has ended.", 409);
  const p = payloadOf(item);

  // Idempotent replays: a finished item returns its stored result.
  if (item.status !== "PENDING" && input.action !== "review") {
    const stored = (item.result ?? {}) as { feedback?: ExerciseFeedback };
    return { feedback: stored.feedback, done: true };
  }

  switch (input.action) {
    case "skip": {
      const missingCard = p.kind === "FLASHCARD" && !(await resolveCard(userId, p.vocabularyId, p.senseIndex, p.cardKind));
      if (!item.optional && p.kind !== "INTRODUCE" && !missingCard)
        throw new AppError("NOT_OPTIONAL", "Only optional exercises can be skipped.", 400);
      await withWriteLock(() => prisma.$transaction((tx) => markItem(tx, itemId, "SKIPPED", { skippedByLearner: true })));
      return { done: true };
    }

    case "complete": {
      if (p.kind !== "INTRODUCE") throw new AppError("BAD_ACTION", "Unsupported action", 400);
      if (!p.revisit) await introduceVocabulary(userId, p.vocabularyId);
      await withWriteLock(() => prisma.$transaction((tx) => markItem(tx, itemId, "DONE")));
      return { done: true };
    }

    case "extra": {
      const vocabularyId = item.vocabularyId;
      if (!vocabularyId) throw new AppError("BAD_ACTION", "This item has no word to practise.", 400);
      await withWriteLock(() =>
        prisma.$transaction(async (tx) => {
          const session = await tx.learningSession.findFirstOrThrow({ where: { id: sessionId, userId } });
          const config = session.config as unknown as SessionConfig;
          if (config.extra?.[vocabularyId]) return; // idempotent: one extra exercise per word
          const [target] = await loadTargets(actor, [vocabularyId]);
          if (!target) return;
          const pool = await loadDistractorPool(actor);
          const order: ExerciseType[] = ["FILL_BLANK", "COLLOCATION", "RECALL_WORD", "CONTEXT_SELECTION", "MCQ_WORD"];
          const ex = generateFirstAvailable(order, target, { pool, seed: `extra:${sessionId}:${vocabularyId}` });
          if (!ex) return;
          const last = await tx.learningSessionItem.findFirst({ where: { sessionId }, orderBy: { order: "desc" } });
          const created = await tx.learningSessionItem.create({
            data: {
              sessionId,
              order: (last?.order ?? 0) + 1,
              step: "MISTAKES",
              kind: "EXERCISE",
              vocabularyId,
              exerciseType: ex.public.type,
              payload: { kind: "EXERCISE", exercise: ex } as unknown as Prisma.InputJsonValue,
            },
          });
          await tx.learningSession.update({
            where: { id: sessionId },
            data: { config: { ...config, extra: { ...config.extra, [vocabularyId]: created.id } } as unknown as Prisma.InputJsonValue },
          });
        }),
      );
      return { done: false };
    }

    case "known": {
      if (p.kind !== "INTRODUCE") throw new AppError("BAD_ACTION", "Unsupported action", 400);
      await markAsKnown(userId, p.vocabularyId);
      await withWriteLock(() =>
        prisma.$transaction(async (tx) => {
          await markItem(tx, itemId, "DONE", { known: true });
          // Remaining items for a known word are skipped.
          await tx.learningSessionItem.updateMany({
            where: { sessionId, vocabularyId: p.vocabularyId, status: "PENDING", id: { not: itemId } },
            data: { status: "SKIPPED", completedAt: new Date() },
          });
        }),
      );
      return { done: true };
    }

    case "review": {
      if (p.kind === "FLASHCARD") {
        if (item.status !== "PENDING") return { done: true, review: item.result };
        const card = await resolveCard(userId, p.vocabularyId, p.senseIndex, p.cardKind);
        if (!card) throw new AppError("CARD_MISSING", "This word has not been introduced yet.", 409);
        if (await isPracticeOnly(userId, itemId, item.session.config)) {
          await withWriteLock(() => prisma.$transaction((tx) => markItem(tx, itemId, "DONE", { rating: input.rating, practice: true })));
          return { done: true };
        }
        const r = await submitReview(userId, {
          cardId: card.id,
          rating: input.rating,
          // One review per session item, whatever the client sends (retries, double submits, two tabs).
          clientRequestId: itemRequestKey(itemId, item.session.config),
          durationMs: input.durationMs,
          sessionId,
          expectedVersion: input.expectedVersion,
          variant: input.variant,
        });
        await withWriteLock(() =>
          prisma.$transaction((tx) => markItem(tx, itemId, "DONE", { rating: input.rating, reviewLogId: r.reviewLogId })),
        );
        return { done: true, review: r };
      }
      if (p.kind === "REVIEW_BLOCK") {
        if (!input.cardId || !p.cardIds.includes(input.cardId))
          throw new AppError("BAD_CARD", "Card is not part of this review block", 400);
        const r = await submitReview(userId, {
          cardId: input.cardId,
          rating: input.rating,
          clientRequestId: input.clientRequestId,
          durationMs: input.durationMs,
          sessionId,
          expectedVersion: input.expectedVersion,
          variant: input.variant,
        });
        const next = await getNextDueCard(userId, { cardIds: p.cardIds });
        if (!next.card && next.waitingLearning === 0) {
          await withWriteLock(() => prisma.$transaction((tx) => markItem(tx, itemId, "DONE")));
        }
        return { done: !next.card && next.waitingLearning === 0, review: r };
      }
      throw new AppError("BAD_ACTION", "Unsupported action", 400);
    }

    case "finish-block": {
      if (p.kind !== "REVIEW_BLOCK") throw new AppError("BAD_ACTION", "Unsupported action", 400);
      await withWriteLock(() => prisma.$transaction((tx) => markItem(tx, itemId, "DONE", { finishedEarly: true })));
      return { done: true };
    }

    case "answer": {
      if (p.kind !== "EXERCISE") throw new AppError("BAD_ACTION", "Unsupported action", 400);
      const graded = gradeExercise(p.exercise, input.answer, settings.typoTolerance);
      const answerText = typeof input.answer === "string" ? input.answer : JSON.stringify(input.answer);
      if (graded.feedback.needsSelfAssessment) {
        // Subjective: show model answers; the attempt is recorded on self/AI assessment.
        await withWriteLock(() =>
          prisma.learningSessionItem.update({
            where: { id: itemId },
            data: { result: { answer: answerText, feedback: graded.feedback } as unknown as Prisma.InputJsonValue },
          }),
        );
        return { feedback: graded.feedback, done: false };
      }
      const outcome = await withWriteLock(() =>
        prisma.$transaction(
          async (tx) => {
            // Re-check inside the lock: a concurrent duplicate may already have answered this item.
            const fresh = await tx.learningSessionItem.findUnique({ where: { id: itemId } });
            if (fresh?.status !== "PENDING")
              return { duplicate: true as const, stored: fresh?.result as { feedback?: ExerciseFeedback } | null };
            await recordAttempt(tx, userId, {
              exercise: p.exercise,
              answerText,
              graded,
              context: item.session.type === "WEAK" ? "WEAK" : item.session.type === "PRACTICE" ? "PRACTICE" : "SESSION",
              sessionId,
              sessionItemId: itemId,
              clientRequestId: itemRequestKey(itemId, item.session.config),
              hintUsed: input.hintUsed,
              responseMs: input.responseMs,
              timezone: settings.timezone,
            });
            await markItem(tx, itemId, "DONE", { answer: answerText, feedback: graded.feedback });
            if (item.step === "MISTAKES" && graded.feedback.correct === false) await appendRetry(tx, actor, sessionId, item, p.exercise);
            return { duplicate: false as const, stored: null };
          },
          { timeout: 20_000 },
        ),
      );
      if (outcome.duplicate) return { feedback: outcome.stored?.feedback, done: true };
      return { feedback: graded.feedback, done: true };
    }

    case "self": {
      if (p.kind !== "EXERCISE") throw new AppError("BAD_ACTION", "Unsupported action", 400);
      const stored = (item.result ?? {}) as { answer?: string; feedback?: ExerciseFeedback };
      const feedback: ExerciseFeedback = {
        ...(stored.feedback ?? gradeExercise(p.exercise, "", settings.typoTolerance).feedback),
        correct: input.correct,
        score: input.correct ? 100 : 0,
        needsSelfAssessment: false,
      };
      const answerText = input.answer ?? stored.answer ?? null;
      const recorded = await withWriteLock(() =>
        prisma.$transaction(async (tx) => {
          const fresh = await tx.learningSessionItem.findUnique({ where: { id: itemId } });
          if (fresh?.status !== "PENDING") return false;
          await recordAttempt(tx, userId, {
            exercise: p.exercise,
            answerText,
            graded: {
              feedback,
              perVocabulary: p.exercise.public.vocabularyId
                ? [{ vocabularyId: p.exercise.public.vocabularyId, correct: input.correct }]
                : [],
            },
            context: item.session.type === "WEAK" ? "WEAK" : item.session.type === "PRACTICE" ? "PRACTICE" : "SESSION",
            sessionId,
            sessionItemId: itemId,
            clientRequestId: itemRequestKey(itemId, item.session.config),
            hintUsed: input.hintUsed,
            responseMs: input.responseMs,
            gradingMethod: input.aiFeedback ? "AI" : "SELF",
            aiFeedback: input.aiFeedback,
            timezone: settings.timezone,
          });
          await markItem(tx, itemId, "DONE", { answer: answerText, feedback, aiFeedback: input.aiFeedback ?? null });
          return true;
        }),
      );
      if (!recorded) {
        const latest = await prisma.learningSessionItem.findUnique({ where: { id: itemId } });
        return { feedback: (latest?.result as { feedback?: ExerciseFeedback } | null)?.feedback, done: true };
      }
      return { feedback, done: true };
    }
  }
}

async function appendRetry(tx: Tx, actor: Actor, sessionId: string, item: LearningSessionItem, failed: GeneratedExercise) {
  const session = await tx.learningSession.findFirstOrThrow({ where: { id: sessionId, userId: actor.id } });
  const config = session.config as unknown as SessionConfig;
  const vocabularyId = failed.public.vocabularyId;
  if (!vocabularyId) return;
  const retries = config.retries ?? {};
  if ((retries[vocabularyId] ?? 0) >= 2) return;
  const [target] = await loadTargets(actor, [vocabularyId]);
  if (!target) return;
  const pool = await loadDistractorPool(actor);
  const order: ExerciseType[] = (["RECALL_WORD", "MCQ_MEANING", "FILL_BLANK", "MCQ_WORD", "COLLOCATION"] as ExerciseType[]).filter(
    (t) => t !== failed.public.type,
  );
  const ex = generateFirstAvailable(order, target, { pool, seed: `retry:${item.id}` });
  if (!ex) return;
  const last = await tx.learningSessionItem.findFirst({ where: { sessionId }, orderBy: { order: "desc" } });
  await tx.learningSessionItem.create({
    data: {
      sessionId,
      order: (last?.order ?? 0) + 1,
      step: "MISTAKES",
      kind: "EXERCISE",
      vocabularyId,
      exerciseType: ex.public.type,
      payload: { kind: "EXERCISE", exercise: ex } as unknown as Prisma.InputJsonValue,
    },
  });
  retries[vocabularyId] = (retries[vocabularyId] ?? 0) + 1;
  await tx.learningSession.update({
    where: { id: sessionId },
    data: { config: { ...config, retries } as unknown as Prisma.InputJsonValue },
  });
}

/** Build the mistake-review step from this session's wrong answers and Again ratings. */
async function generateMistakeItems(actor: Actor, sessionId: string) {
  const userId = actor.id;
  await withWriteLock(async () => {
    const session = await prisma.learningSession.findFirstOrThrow({ where: { id: sessionId, userId }, include: { items: true } });
    const config = session.config as unknown as SessionConfig;
    if (config.mistakesGenerated) return;
    const [wrong, again] = await Promise.all([
      prisma.exerciseAttempt.findMany({
        where: { userId, sessionId, isCorrect: false, vocabularyId: { not: null } },
        select: { vocabularyId: true, exerciseType: true },
      }),
      prisma.reviewLog.findMany({ where: { userId, sessionId, rating: 1 }, select: { vocabularyId: true } }),
    ]);
    // "Again" on a card gone through a second time (practice only) is in the item, not in the review log.
    const practiceAgain = session.items.filter((i) => {
      const r = i.result as { practice?: boolean; rating?: number } | null;
      return r?.practice && r.rating === 1 && i.vocabularyId;
    });
    const ids = [
      ...new Set([...wrong.map((w) => w.vocabularyId!), ...again.map((a) => a.vocabularyId), ...practiceAgain.map((i) => i.vocabularyId!)]),
    ].slice(0, 8);
    const targets = await loadTargets(actor, ids);
    const pool = targets.length ? await loadDistractorPool(actor) : [];
    const drafts: ItemDraft[] = [];
    for (const t of targets) {
      const failed = wrong.filter((w) => w.vocabularyId === t.id).map((w) => w.exerciseType);
      const order = (["RECALL_WORD", "FILL_BLANK", "MCQ_WORD", "COLLOCATION", "CONTEXT_SELECTION", "MCQ_MEANING"] as ExerciseType[]).filter(
        (x) => !failed.includes(x),
      );
      const ex = generateFirstAvailable(order.length ? order : ["MCQ_MEANING"], t, { pool, seed: `mistakes:${sessionId}:${t.id}` });
      if (ex) drafts.push(exerciseDraft("MISTAKES", ex, false));
    }
    await prisma.$transaction(async (tx) => {
      const last = session.items.reduce((m, i) => Math.max(m, i.order), -1);
      if (drafts.length) {
        await tx.learningSessionItem.createMany({
          data: drafts.map((d, i) => ({
            sessionId,
            order: last + 1 + i,
            step: d.step,
            kind: d.kind,
            vocabularyId: d.vocabularyId ?? null,
            exerciseType: d.exerciseType ?? null,
            payload: d.payload as unknown as Prisma.InputJsonValue,
            optional: false,
          })),
        });
      }
      await tx.learningSession.update({
        where: { id: sessionId },
        data: { config: { ...config, mistakesGenerated: true } as unknown as Prisma.InputJsonValue },
      });
    });
  });
}

// ───────────────────────── Lifecycle ─────────────────────────

export async function sessionControl(userId: string, sessionId: string, input: { action: "pause" | "resume" | "finish" | "abandon" }) {
  return withWriteLock(async () => {
    const session = await prisma.learningSession.findFirst({ where: { id: sessionId, userId } });
    if (!session) throw notFound("Session");
    const now = new Date();
    const closed = session.status === "COMPLETED" || session.status === "ABANDONED";
    switch (input.action) {
      case "pause":
        if (!closed) await prisma.learningSession.update({ where: { id: sessionId }, data: { status: "PAUSED", pausedAt: now } });
        break;
      case "resume":
        if (!closed) await prisma.learningSession.update({ where: { id: sessionId }, data: { status: "ACTIVE", pausedAt: null } });
        break;
      case "abandon":
        if (!closed) await prisma.learningSession.update({ where: { id: sessionId }, data: { status: "ABANDONED", completedAt: now } });
        break;
      case "finish":
        if (!closed) return completeSession(userId, sessionId, now);
        break;
    }
    return { ok: true };
  });
}

/**
 * "Restart": reopen the whole session from the beginning, drop the generated mistake-review items and
 * reopen a completed session. Reviews and answers already given stay recorded (FSRS is not rolled back).
 * Answering a reopened exercise records a new practice attempt; rating a flashcard that was already rated
 * in this session is practice only and does not change its schedule.
 */
export async function restartSession(userId: string, sessionId: string) {
  return withWriteLock(async () => {
    const session = await prisma.learningSession.findFirst({
      where: { id: sessionId, userId },
      include: { items: { orderBy: { order: "asc" } } },
    });
    if (!session) throw notFound("Session");
    if (session.status === "ABANDONED") throw new AppError("SESSION_CLOSED", "This session has ended.", 409);
    const config = session.config as unknown as SessionConfig;
    const dropped = session.items.filter((i) => i.step === "MISTAKES").map((i) => i.id);
    const reopen = itemsToReopen(session.items.filter((i) => i.step !== "MISTAKES"));
    const reopens = { ...config.reopens };
    for (const id of reopen) reopens[id] = (reopens[id] ?? 0) + 1;
    const nextConfig: SessionConfig = {
      ...config,
      reopens,
      restartedAt: new Date().toISOString(),
      mistakesGenerated: false,
      retries: {},
      extra: {},
      completedOnce: !!config.completedOnce || session.status === "COMPLETED",
    };
    await prisma.$transaction(async (tx) => {
      if (dropped.length) await tx.learningSessionItem.deleteMany({ where: { sessionId, id: { in: dropped } } });
      if (reopen.length)
        await tx.learningSessionItem.updateMany({
          where: { sessionId, id: { in: reopen } },
          data: { status: "PENDING", result: Prisma.DbNull, completedAt: null },
        });
      await tx.learningSession.update({
        where: { id: sessionId },
        data: {
          config: nextConfig as unknown as Prisma.InputJsonValue,
          status: "ACTIVE",
          pausedAt: null,
          completedAt: null,
          summary: Prisma.DbNull,
        },
      });
    });
    return { ok: true, reopened: reopen.length };
  });
}

async function completeSession(userId: string, sessionId: string, now: Date) {
  const settings = await getSettings(userId);
  const summary = await buildSessionSummary(userId, sessionId, now);
  await prisma.$transaction(async (tx) => {
    await tx.learningSessionItem.updateMany({
      where: { sessionId, status: "PENDING", optional: true },
      data: { status: "SKIPPED", completedAt: now },
    });
    const key = dayKey(now, settings.timezone);
    const session = await tx.learningSession.findFirstOrThrow({ where: { id: sessionId, userId } });
    // A restarted session that is completed again is not a second completed session.
    if (!(session.config as unknown as SessionConfig).completedOnce) await bumpDailyProgress(tx, userId, key, { sessionsCompleted: 1 });
    const xp = await awardXp(tx, userId, `session:${sessionId}`, XP_RULES.sessionComplete, "Session completed", now);
    let goalXp = 0;
    if (session.type === "DAILY") goalXp = await awardXp(tx, userId, `daily-goal:${key}`, XP_RULES.dailyGoal, "Daily goal", now);
    await unlockAchievement(tx, userId, "first-session", now);
    const achievements = await checkAchievements(tx, userId, now);
    await tx.learningSession.update({
      where: { id: sessionId },
      data: {
        status: "COMPLETED",
        completedAt: now,
        summary: { ...summary, xpEarned: summary.xpEarned + xp + goalXp, achievements } as unknown as Prisma.InputJsonValue,
      },
    });
  });
  return { ok: true };
}

export async function buildSessionSummary(userId: string, sessionId: string, now = new Date()) {
  const settings = await getSettings(userId);
  const session = await prisma.learningSession.findFirst({ where: { id: sessionId, userId }, include: { items: true } });
  if (!session) throw notFound("Session");
  const [logs, attempts] = await Promise.all([
    prisma.reviewLog.findMany({ where: { userId, sessionId } }),
    prisma.exerciseAttempt.findMany({ where: { userId, sessionId } }),
  ]);
  const introducedIds = session.items
    .filter((i) => i.kind === "INTRODUCE" && i.status === "DONE" && !(payloadOf(i) as { revisit?: boolean }).revisit)
    .map((i) => i.vocabularyId!)
    .filter(Boolean);
  const involved = [
    ...new Set(
      session.items
        .map((i) => i.vocabularyId)
        .filter((x): x is string => !!x)
        .concat(logs.map((l) => l.vocabularyId)),
    ),
  ];
  const [vocabs, weak, nextCards, xpEvents] = await Promise.all([
    prisma.vocabulary.findMany({
      where: { id: { in: [...new Set([...introducedIds, ...involved])] } },
      select: { id: true, headword: true },
    }),
    prisma.vocabularyProgress.findMany({
      where: { userId, vocabularyId: { in: involved }, isWeak: true },
      select: { vocabularyId: true, weakReasons: true },
    }),
    prisma.flashcard.findMany({
      where: { userId, vocabularyId: { in: involved }, suspended: false },
      orderBy: { due: "asc" },
      select: { due: true, vocabularyId: true },
      take: 200,
    }),
    prisma.xpEvent.findMany({
      where: {
        userId,
        key: {
          in: [
            ...logs.map((l) => `review:${l.id}`),
            // Multi-target attempts store `<requestId>:<n>`; the XP event is keyed by the request id itself.
            ...attempts.map((a) => `attempt:${a.clientRequestId.replace(/:\d+$/, "")}`),
            ...introducedIds.map((id) => `new-word:${id}`),
          ],
        },
      },
      select: { amount: true },
    }),
  ]);
  const name = new Map(vocabs.map((v) => [v.id, v.headword]));
  const graded = attempts.filter((a) => a.isCorrect !== null);
  const correct = graded.filter((a) => a.isCorrect).length + logs.filter((l) => l.rating >= 2).length;
  const total = graded.length + logs.length;
  const upcoming = new Map<string, number>();
  for (const c of nextCards) {
    if (c.due <= now) continue;
    const k = dayKey(c.due, settings.timezone);
    upcoming.set(k, (upcoming.get(k) ?? 0) + 1);
  }
  return {
    newWords: introducedIds.map((id) => ({ id, headword: name.get(id) ?? "" })),
    reviews: logs.length,
    reviewsRecalled: logs.filter((l) => l.rating >= 2).length,
    exercises: graded.length,
    exercisesCorrect: graded.filter((a) => a.isCorrect).length,
    accuracy: total ? correct / total : null,
    weakWords: weak.map((w) => ({
      id: w.vocabularyId,
      headword: name.get(w.vocabularyId) ?? "",
      reasons: (w.weakReasons as string[]).slice(0, 2),
    })),
    learningMs: session.activeMs,
    xpEarned: xpEvents.reduce((n, e) => n + e.amount, 0),
    nextReviews: [...upcoming.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, 5)
      .map(([day, count]) => ({ day, count })),
  };
}
