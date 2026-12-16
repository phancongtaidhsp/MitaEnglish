import type { Prisma } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { notFound } from "@/server/errors";
import { getProfile, getSettings } from "@/server/settings/service";
import { getVocabularyDocument, saveVocabulary } from "@/server/vocabulary/repository";
import { assessCompleteness } from "@/lib/vocabulary/completeness";
import { CONTENT_SECTIONS, type ContentSection } from "@/lib/vocabulary/constants";
import { parseVocabularyDocument, type VocabularyDocument } from "@/lib/vocabulary/schema";
import { fillMissing, isSectionEmpty, mergeGenerated, type ProvenanceMap } from "@/lib/vocabulary/sections";
import {
  extractionPrompt,
  PROMPT_VERSIONS,
  quizPrompt,
  readingPrompt,
  recommendPrompt,
  sentenceEvaluationPrompt,
  translationEvaluationPrompt,
  vocabularyEnrichPrompt,
  vocabularyGeneratePrompt,
} from "./prompts";
import { cacheKey, runStructured } from "./runtime";
import {
  aiVocabularySchema,
  extractionSchema,
  quizSchema,
  readingSchema,
  recommendationSchema,
  sentenceEvaluationSchema,
  translationEvaluationSchema,
  type AiVocabulary,
} from "./schemas";

/** Convert validated AI output into the canonical document. */
export function aiToDocument(ai: AiVocabulary, sourceContext: string | null = null): VocabularyDocument {
  const { uncertainties: _u, ...rest } = ai;
  return parseVocabularyDocument({
    ...rest,
    cefrSource: "ESTIMATED",
    priority: Math.min(5, Math.max(1, Math.round(ai.priority || 3))),
    sourceContext,
    tags: ["ai-generated"],
  });
}

// ───────────────────────── VocabularyGenerator ─────────────────────────

export async function generateVocabulary(term: string, opts: { context?: string | null; regenerate?: boolean } = {}) {
  const profile = await getProfile();
  const prompt = vocabularyGeneratePrompt(profile, term.trim(), opts.context ?? null);
  const result = await runStructured({
    task: "vocabulary.generate",
    promptVersion: PROMPT_VERSIONS.vocabularyGenerate,
    ...prompt,
    schemaName: "vocabulary_entry",
    schema: aiVocabularySchema,
    cacheInput: { term: term.trim().toLowerCase(), context: opts.context ?? null },
    ttlDays: null,
    bypassCache: opts.regenerate,
  });
  const doc = aiToDocument(result.data, opts.context ?? null);
  return { doc, report: assessCompleteness(doc), uncertainties: result.data.uncertainties, cached: result.cached, model: result.model };
}

// ───────────────────────── VocabularyEnrichmentService ─────────────────────────

/**
 * Preview AI completion of an entry. Nothing is saved: the learner reviews the
 * merged result first. Manually edited sections are preserved unless listed in `overwrite`.
 */
export async function previewEnrichment(
  id: string,
  opts: { sections?: ContentSection[]; overwrite?: ContentSection[]; regenerate?: boolean } = {},
) {
  const [existing, row, profile] = await Promise.all([
    getVocabularyDocument(id),
    prisma.vocabulary.findUnique({ where: { id }, select: { fieldProvenance: true } }),
    getProfile(),
  ]);
  if (!row) throw notFound("Vocabulary");
  const before = assessCompleteness(existing);
  const sections = opts.sections?.length ? opts.sections : [...CONTENT_SECTIONS];
  const prompt = vocabularyEnrichPrompt(
    profile,
    existing.headword,
    JSON.stringify({ ...existing, senses: existing.senses.map(({ id: _id, ...s }) => s) }),
    before.errors.map((e) => `${e.path}: ${e.message}`),
    sections,
  );
  const result = await runStructured({
    task: "vocabulary.enrich",
    promptVersion: PROMPT_VERSIONS.vocabularyEnrich,
    ...prompt,
    schemaName: "vocabulary_entry",
    schema: aiVocabularySchema,
    cacheInput: { id, existing, sections },
    ttlDays: 30,
    bypassCache: opts.regenerate,
  });
  const generated = aiToDocument(result.data, existing.sourceContext);
  const merged = mergeGenerated(existing, generated, (row.fieldProvenance ?? {}) as ProvenanceMap, { sections, overwrite: opts.overwrite });
  // Keep sense ids so flashcards stay attached.
  merged.doc.senses = merged.doc.senses.map((s, i) => ({ ...s, id: existing.senses[i]?.id }));
  return {
    before: existing,
    after: merged.doc,
    applied: merged.applied,
    preserved: merged.preserved,
    reportBefore: before,
    reportAfter: assessCompleteness(merged.doc),
    uncertainties: result.data.uncertainties,
    model: result.model,
    cached: result.cached,
  };
}

/** Save an accepted AI preview (sections are recorded with AI provenance). */
export async function applyEnrichment(id: string, doc: VocabularyDocument, model: string | null) {
  return saveVocabulary({ id, doc, source: "AI", aiModel: model, promptVersion: PROMPT_VERSIONS.vocabularyEnrich });
}

/**
 * Bulk enrichment: one entry per call (the client drives progress).
 *
 * Fill-only: AI may complete sections that are empty or fail completeness, but
 * content that already exists is never replaced or removed (failing sections only
 * receive additional items / blank fields). Manually edited sections are not touched.
 * Nothing is saved (and no AI call is made) when there is nothing to fill.
 */
export async function enrichOne(id: string) {
  const [existing, row, profile] = await Promise.all([
    getVocabularyDocument(id),
    prisma.vocabulary.findUnique({ where: { id }, select: { fieldProvenance: true, contentStatus: true } }),
    getProfile(),
  ]);
  if (!row) throw notFound("Vocabulary");
  const provenance = (row.fieldProvenance ?? {}) as ProvenanceMap;
  const before = assessCompleteness(existing);
  const failing = [...new Set(before.errors.map((e) => e.section as ContentSection))].filter((s) =>
    (CONTENT_SECTIONS as readonly string[]).includes(s),
  );
  const targets = CONTENT_SECTIONS.filter(
    (s) => (failing.includes(s) || isSectionEmpty(existing, s)) && !(provenance[s]?.manual && !isSectionEmpty(existing, s)),
  );
  if (targets.length === 0) {
    return { id, status: row.contentStatus, applied: [], preserved: [], cached: false, skipped: true };
  }
  const prompt = vocabularyEnrichPrompt(
    profile,
    existing.headword,
    JSON.stringify({ ...existing, senses: existing.senses.map(({ id: _id, ...sense }) => sense) }),
    before.errors.map((e) => `${e.path}: ${e.message}`),
    targets,
  );
  const result = await runStructured({
    task: "vocabulary.enrich",
    promptVersion: PROMPT_VERSIONS.vocabularyEnrich,
    ...prompt,
    schemaName: "vocabulary_entry",
    schema: aiVocabularySchema,
    cacheInput: { id, existing, sections: targets },
    ttlDays: 30,
  });
  const generated = aiToDocument(result.data, existing.sourceContext);
  const merged = fillMissing(existing, generated, { sections: targets, appendTo: failing, provenance });
  if (merged.applied.length === 0) {
    return { id, status: row.contentStatus, applied: [], preserved: merged.preserved, cached: result.cached, skipped: true };
  }
  const saved = await applyEnrichment(id, merged.doc, result.model);
  return { id, status: saved.status, applied: merged.applied, preserved: merged.preserved, cached: result.cached, skipped: false };
}

// ───────────────────────── Evaluators ─────────────────────────

export async function evaluateSentence(input: { sentence: string; target: string; meaningVi: string; task: string }) {
  const profile = await getProfile();
  const prompt = sentenceEvaluationPrompt(profile, input.target, input.meaningVi, input.sentence, input.task);
  const r = await runStructured({
    task: "evaluate.sentence",
    promptVersion: PROMPT_VERSIONS.evaluateSentence,
    ...prompt,
    schemaName: "sentence_evaluation",
    schema: sentenceEvaluationSchema,
    cacheInput: input,
    ttlDays: 90,
    maxOutputTokens: 1500,
  });
  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
  return {
    ...r.data,
    score: clamp(r.data.score),
    grammarScore: clamp(r.data.grammarScore),
    vocabularyScore: clamp(r.data.vocabularyScore),
    naturalnessScore: clamp(r.data.naturalnessScore),
    cached: r.cached,
  };
}

export async function evaluateTranslation(input: {
  direction: "VI_EN" | "EN_VI";
  source: string;
  reference: string;
  answer: string;
  target: string;
}) {
  const prompt = translationEvaluationPrompt(input.direction, input.source, input.reference, input.answer, input.target);
  const r = await runStructured({
    task: "evaluate.translation",
    promptVersion: PROMPT_VERSIONS.evaluateTranslation,
    ...prompt,
    schemaName: "translation_evaluation",
    schema: translationEvaluationSchema,
    cacheInput: input,
    ttlDays: 90,
    maxOutputTokens: 1500,
  });
  return { ...r.data, score: Math.max(0, Math.min(100, Math.round(r.data.score))), cached: r.cached };
}

// ───────────────────────── Extraction / generation ─────────────────────────

export async function extractVocabulary(text: string, max = 25) {
  const profile = await getProfile();
  const prompt = extractionPrompt(profile, text, max);
  const r = await runStructured({
    task: "import.extract",
    promptVersion: PROMPT_VERSIONS.extract,
    ...prompt,
    schemaName: "vocabulary_extraction",
    schema: extractionSchema,
    cacheInput: { text, max },
    ttlDays: 30,
    maxOutputTokens: 3000,
  });
  return r.data.items.slice(0, max);
}

/** AI reading passage, stored as a reusable Exercise. */
export async function generateReadingExercise(vocabularyIds: string[]) {
  const vocabs = await prisma.vocabulary.findMany({ where: { id: { in: vocabularyIds } }, select: { id: true, headword: true } });
  const words = vocabs.map((v) => v.headword).sort();
  const stored = await prisma.exercise.findMany({
    where: { type: "AI_READING", promptVersion: PROMPT_VERSIONS.reading },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const existing = stored.find((e) => JSON.stringify((e.payload as { words?: string[] }).words) === JSON.stringify(words));
  if (existing) {
    await withWriteLock(() => prisma.exercise.update({ where: { id: existing.id }, data: { usedCount: { increment: 1 } } }));
    return { id: existing.id, ...(existing.payload as object), reused: true };
  }
  const profile = await getProfile();
  const r = await runStructured({
    task: "generate.reading",
    promptVersion: PROMPT_VERSIONS.reading,
    ...readingPrompt(profile, words),
    schemaName: "reading_passage",
    schema: readingSchema,
    cacheInput: words,
    ttlDays: null,
    maxOutputTokens: 2500,
  });
  const payload = { ...r.data, words };
  const ex = await withWriteLock(() =>
    prisma.exercise.create({
      data: {
        type: "AI_READING",
        vocabularyId: vocabs[0]?.id ?? null,
        source: "AI",
        payload: payload as Prisma.InputJsonValue,
        promptVersion: PROMPT_VERSIONS.reading,
      },
    }),
  );
  return { id: ex.id, ...payload, reused: false };
}

interface StoredQuizQuestion {
  targetWord: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanationVi: string;
  /** Groups the questions of one generated quiz (hash of the quiz input). */
  quizKey?: string;
  quizTitle?: string;
}

function publicQuestion(id: string, payload: StoredQuizQuestion) {
  const { quizKey: _k, quizTitle: _t, ...q } = payload;
  return { id, ...q };
}

/**
 * Quiz from a tutor conversation. Questions are stored as AI_QUIZ exercises; the
 * same input (cache hit or not) reuses the stored rows instead of inserting duplicates.
 */
export async function generateQuizFromText(conversation: string, count = 5) {
  const quizKey = cacheKey({ task: "generate.quiz", v: PROMPT_VERSIONS.quiz, conversation: conversation.slice(-8000), count });
  const stored = await prisma.exercise.findMany({
    where: { type: "AI_QUIZ", payload: { path: "$.quizKey", equals: quizKey } },
    orderBy: { createdAt: "asc" },
  });
  if (stored.length > 0) {
    await withWriteLock(() =>
      prisma.exercise.updateMany({ where: { id: { in: stored.map((e) => e.id) } }, data: { usedCount: { increment: 1 } } }),
    );
    return stored.map((e) => publicQuestion(e.id, e.payload as unknown as StoredQuizQuestion));
  }
  const profile = await getProfile();
  const r = await runStructured({
    task: "generate.quiz",
    promptVersion: PROMPT_VERSIONS.quiz,
    ...quizPrompt(profile, conversation.slice(-8000), count),
    schemaName: "quiz",
    schema: quizSchema,
    cacheInput: { conversation: conversation.slice(-8000), count },
    ttlDays: 30,
    maxOutputTokens: 2500,
  });
  const valid = r.data.questions.filter((q) => q.options.length >= 2 && q.correctIndex >= 0 && q.correctIndex < q.options.length);
  const words = [...new Set(valid.map((q) => q.targetWord.trim()).filter(Boolean))];
  const quizTitle = words.length ? `Quiz: ${words.slice(0, 4).join(", ")}${words.length > 4 ? "…" : ""}` : "Tutor quiz";
  const saved = await withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      // Re-check inside the lock: a concurrent request for the same quiz may have stored it already.
      const again = await tx.exercise.findMany({
        where: { type: "AI_QUIZ", payload: { path: "$.quizKey", equals: quizKey } },
        orderBy: { createdAt: "asc" },
      });
      if (again.length > 0) return again;
      const createdAt = new Date();
      const rows = [];
      for (const q of valid) {
        const payload: StoredQuizQuestion = { ...q, quizKey, quizTitle };
        rows.push(
          await tx.exercise.create({
            data: {
              type: "AI_QUIZ",
              source: "AI",
              payload: payload as unknown as Prisma.InputJsonValue,
              promptVersion: PROMPT_VERSIONS.quiz,
              createdAt,
            },
          }),
        );
      }
      return rows;
    }),
  );
  return saved.map((e) => publicQuestion(e.id, e.payload as unknown as StoredQuizQuestion));
}

export interface SavedQuiz {
  /** Stable id of the quiz (its key; legacy rows use the first question's id). */
  id: string;
  title: string;
  createdAt: string;
  questions: { id: string; targetWord: string; question: string; options: string[]; correctIndex: number; explanationVi: string }[];
}

/** Saved AI quizzes (most recent first), grouped from their AI_QUIZ exercise rows. */
export async function listSavedQuizzes(limit = 20): Promise<SavedQuiz[]> {
  const take = Math.max(1, Math.min(100, Math.floor(limit)));
  const rows = await prisma.exercise.findMany({
    where: { type: "AI_QUIZ" },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: take * 20,
  });
  const groups = new Map<string, SavedQuiz>();
  for (const row of rows) {
    const payload = row.payload as unknown as StoredQuizQuestion;
    // Legacy rows (before quizKey) were inserted together in one transaction: group them by timestamp.
    const key = payload.quizKey ?? `legacy:${row.createdAt.toISOString().slice(0, 19)}`;
    let quiz = groups.get(key);
    if (!quiz) {
      if (groups.size >= take) continue;
      quiz = { id: payload.quizKey ?? row.id, title: payload.quizTitle ?? "", createdAt: row.createdAt.toISOString(), questions: [] };
      groups.set(key, quiz);
    }
    quiz.questions.push(publicQuestion(row.id, payload));
  }
  for (const quiz of groups.values()) {
    if (quiz.title) continue;
    const words = [...new Set(quiz.questions.map((q) => q.targetWord))];
    quiz.title = words.length ? `Quiz: ${words.slice(0, 4).join(", ")}${words.length > 4 ? "…" : ""}` : "Tutor quiz";
  }
  return [...groups.values()];
}

/** AI vocabulary recommendations based on the learner's weak words and mistakes. */
export async function recommendVocabulary() {
  const [profile, weak, settings] = await Promise.all([
    getProfile(),
    prisma.vocabularyProgress.findMany({
      where: { isWeak: true },
      take: 15,
      include: { vocabulary: { select: { headword: true, categoryKey: true } } },
    }),
    getSettings(),
  ]);
  const summary = weak.length
    ? `Weak words: ${weak.map((w) => `${w.vocabulary.headword} (${w.vocabulary.categoryKey ?? "general"})`).join(", ")}`
    : "No weak words yet; recommend useful next vocabulary for my goals.";
  const r = await runStructured({
    task: "recommend.vocabulary",
    promptVersion: PROMPT_VERSIONS.recommend,
    ...recommendPrompt(profile, `${summary}\nExplanation language: ${settings.explanationLanguage}`),
    schemaName: "recommendations",
    schema: recommendationSchema,
    cacheInput: summary,
    ttlDays: 7,
    maxOutputTokens: 1500,
  });
  return r.data;
}
