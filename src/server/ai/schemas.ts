import { z } from "zod";
import {
  CEFR_LEVELS,
  COUNTABILITY,
  EXAMPLE_KINDS,
  FORMALITY,
  PARTS_OF_SPEECH,
  ROADMAP_CATEGORIES,
  TRANSITIVITY,
  VOCAB_TYPES,
} from "@/lib/vocabulary/constants";

/**
 * Strict output schemas for AI tasks. Every field is required (nullable when
 * optional) so they satisfy OpenAI strict structured outputs; responses are
 * validated again with Zod before use.
 */

const s = z.string();
const ns = z.string().nullable();

export const aiVocabularySchema = z.strictObject({
  headword: s,
  lemma: s,
  type: z.enum(VOCAB_TYPES),
  cefr: z.enum(CEFR_LEVELS),
  category: z.enum(ROADMAP_CATEGORIES),
  topic: s,
  subtopic: ns,
  priority: z.number().int(),
  pronunciation: z.strictObject({ uk: s, us: s }),
  senses: z
    .array(
      z.strictObject({
        partOfSpeech: z.enum(PARTS_OF_SPEECH),
        grammar: z.strictObject({
          transitivity: z.enum(TRANSITIVITY).nullable(),
          countability: z.enum(COUNTABILITY).nullable(),
          verbForms: z
            .strictObject({ thirdPerson: s, pastSimple: s, pastParticiple: s, presentParticiple: s, irregular: z.boolean() })
            .nullable(),
          plural: ns,
          comparative: ns,
          superlative: ns,
          prepositions: z.array(s),
          notesVi: ns,
        }),
        meaningVi: s,
        definitionEn: s,
        senseNoteVi: ns,
        synonyms: z.array(z.strictObject({ word: s, meaningVi: s, partOfSpeech: z.enum(PARTS_OF_SPEECH).nullable(), note: s, example: s })),
        synonymException: ns,
        collocations: z.array(z.strictObject({ phrase: s, meaningVi: s, example: s, exampleVi: s, highlights: z.array(s) })),
        collocationException: ns,
        examples: z.array(z.strictObject({ kind: z.enum(EXAMPLE_KINDS), context: s, en: s, vi: s, highlights: z.array(s) })),
        antonyms: z.array(z.strictObject({ word: s, meaningVi: s, note: ns })),
      }),
    )
    .min(1),
  wordFamily: z.array(z.strictObject({ word: s, partOfSpeech: z.enum(PARTS_OF_SPEECH), meaningVi: ns })),
  grammarPatterns: z.array(z.strictObject({ pattern: s, example: s, exampleVi: ns })),
  commonMistakes: z.array(z.strictObject({ incorrect: s, correct: s, explanationVi: s })),
  confusedWith: z.array(z.strictObject({ word: s, explanationVi: s, example: ns })),
  formality: z.enum(FORMALITY),
  registerNote: ns,
  ukUsNote: ns,
  mnemonic: ns,
  usageNotes: z.array(s),
  relatedWords: z.array(s),
  /** Things the model is not sure about (shown to the learner for review). */
  uncertainties: z.array(s),
});
export type AiVocabulary = z.infer<typeof aiVocabularySchema>;

export const sentenceEvaluationSchema = z.strictObject({
  isCorrect: z.boolean(),
  score: z.number(),
  grammarScore: z.number(),
  vocabularyScore: z.number(),
  naturalnessScore: z.number(),
  originalSentence: s,
  correctedSentence: s,
  explanationVietnamese: s,
  mistakes: z.array(z.strictObject({ original: s, correction: s, explanationVietnamese: s })),
  betterAlternatives: z.array(s),
  targetWordUsedCorrectly: z.boolean(),
});
export type SentenceEvaluation = z.infer<typeof sentenceEvaluationSchema>;

export const translationEvaluationSchema = z.strictObject({
  isCorrect: z.boolean(),
  score: z.number(),
  meaningPreserved: z.boolean(),
  naturalnessScore: z.number(),
  correctedTranslation: s,
  explanationVietnamese: s,
  mistakes: z.array(z.strictObject({ original: s, correction: s, explanationVietnamese: s })),
  betterAlternatives: z.array(s),
  targetWordUsedCorrectly: z.boolean(),
});
export type TranslationEvaluation = z.infer<typeof translationEvaluationSchema>;

export const extractionSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      term: s,
      type: z.enum(VOCAB_TYPES),
      cefrEstimate: z.enum(CEFR_LEVELS),
      sourceSentence: s,
      reason: s,
      relevance: z.number().int(),
    }),
  ),
});
export type Extraction = z.infer<typeof extractionSchema>;

export const readingSchema = z.strictObject({
  title: s,
  passage: s,
  passageVi: s,
  questions: z.array(z.strictObject({ question: s, options: z.array(s), correctIndex: z.number().int(), explanationVi: s })),
  usedWords: z.array(s),
});
export type ReadingPassage = z.infer<typeof readingSchema>;

export const quizSchema = z.strictObject({
  questions: z.array(
    z.strictObject({
      targetWord: s,
      question: s,
      options: z.array(s),
      correctIndex: z.number().int(),
      explanationVi: s,
    }),
  ),
});
export type Quiz = z.infer<typeof quizSchema>;

export const recommendationSchema = z.strictObject({
  summaryVi: s,
  focusAreas: z.array(z.strictObject({ title: s, explanationVi: s })),
  suggestedWords: z.array(z.strictObject({ term: s, reason: s, cefrEstimate: z.enum(CEFR_LEVELS) })),
});
export type Recommendation = z.infer<typeof recommendationSchema>;
