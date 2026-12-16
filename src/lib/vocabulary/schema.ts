import { z } from "zod";
import {
  CEFR_LEVELS,
  CEFR_SOURCES,
  COUNTABILITY,
  EXAMPLE_KINDS,
  FORMALITY,
  PARTS_OF_SPEECH,
  ROADMAP_CATEGORIES,
  TRANSITIVITY,
  VOCAB_TYPES,
} from "./constants";

/**
 * Canonical vocabulary document.
 *
 * One nested shape is shared by seed files, manual editing, imports, AI output,
 * JSON export and backups. The database stores it in normalized tables; the
 * repository layer converts between the two.
 *
 * This schema is deliberately *structural*: it accepts drafts with empty
 * fields. Whether a document is complete enough to be learned is decided by
 * `assessCompleteness` in ./completeness.ts.
 */

const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);

/** Optional free text: trimmed, empty strings become null. */
export const nullableText = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable()).default(null);

/** Text that may be empty in a draft but is checked by completeness rules. */
export const draftText = (max: number) => z.string().trim().max(max).default("");

const highlights = z.array(z.string().trim().min(1).max(120)).max(6).default([]);

export const verbFormsSchema = z.object({
  thirdPerson: draftText(60),
  pastSimple: draftText(60),
  pastParticiple: draftText(60),
  presentParticiple: draftText(60),
  irregular: z.boolean().default(false),
});

export const grammarSchema = z.object({
  transitivity: z.enum(TRANSITIVITY).nullable().default(null),
  countability: z.enum(COUNTABILITY).nullable().default(null),
  verbForms: verbFormsSchema.nullable().default(null),
  plural: nullableText(60),
  comparative: nullableText(60),
  superlative: nullableText(60),
  prepositions: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
  notesVi: nullableText(600),
});

export const synonymSchema = z.object({
  word: draftText(80),
  meaningVi: draftText(200),
  partOfSpeech: z.enum(PARTS_OF_SPEECH).nullable().default(null),
  /** Usage difference compared with the headword (learner-friendly English). */
  note: draftText(400),
  example: draftText(300),
});

export const antonymSchema = z.object({
  word: draftText(80),
  meaningVi: draftText(200),
  note: nullableText(300),
});

export const collocationSchema = z.object({
  phrase: draftText(120),
  meaningVi: draftText(200),
  example: draftText(300),
  exampleVi: draftText(400),
  /** Exact substrings of `example` to highlight (the collocation as used). */
  highlights,
});

export const exampleSchema = z.object({
  kind: z.enum(EXAMPLE_KINDS),
  /** Workplace situation (e.g. "Code review") or IELTS topic (e.g. "Health"). */
  context: nullableText(120),
  en: draftText(500),
  vi: draftText(600),
  /** Exact substrings of `en` that realise the target vocabulary. */
  highlights,
});

export const senseSchema = z.object({
  /** Database id when editing an existing sense (keeps its flashcards attached). */
  id: z.string().optional(),
  partOfSpeech: z.enum(PARTS_OF_SPEECH),
  grammar: grammarSchema.default({
    transitivity: null,
    countability: null,
    verbForms: null,
    plural: null,
    comparative: null,
    superlative: null,
    prepositions: [],
    notesVi: null,
  }),
  meaningVi: draftText(400),
  definitionEn: draftText(400),
  /** Vietnamese explanation of this sense and its typical contexts. */
  senseNoteVi: nullableText(800),
  synonyms: z.array(synonymSchema).max(10).default([]),
  /** Reviewed justification when fewer than three accurate synonyms exist. */
  synonymException: nullableText(400),
  collocations: z.array(collocationSchema).max(8).default([]),
  /** Reviewed justification when fewer than three natural collocations exist. */
  collocationException: nullableText(400),
  examples: z.array(exampleSchema).max(20).default([]),
  antonyms: z.array(antonymSchema).max(8).default([]),
});

export const wordFamilySchema = z.object({
  word: draftText(80),
  partOfSpeech: z.enum(PARTS_OF_SPEECH),
  meaningVi: nullableText(200),
});

export const grammarPatternSchema = z.object({
  pattern: draftText(160),
  example: draftText(300),
  exampleVi: nullableText(400),
});

export const commonMistakeSchema = z.object({
  incorrect: draftText(300),
  correct: draftText(300),
  explanationVi: draftText(600),
});

export const confusedWithSchema = z.object({
  word: draftText(80),
  explanationVi: draftText(600),
  example: nullableText(300),
});

export const vocabularyDocumentSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  headword: z.string().trim().min(1, "Headword is required").max(120),
  lemma: draftText(120),
  type: z.enum(VOCAB_TYPES).default("WORD"),
  cefr: z.enum(CEFR_LEVELS).nullable().default(null),
  cefrSource: z.enum(CEFR_SOURCES).default("ESTIMATED"),
  category: z.enum(ROADMAP_CATEGORIES).nullable().default(null),
  topic: nullableText(80),
  subtopic: nullableText(80),
  /** Practical usefulness for this learner, 1 (low) – 5 (essential). */
  priority: z.number().int().min(1).max(5).default(3),
  pronunciation: z.object({ uk: nullableText(160), us: nullableText(160) }).default({ uk: null, us: null }),
  senses: z.array(senseSchema).max(8).default([]),
  wordFamily: z.array(wordFamilySchema).max(12).default([]),
  grammarPatterns: z.array(grammarPatternSchema).max(8).default([]),
  commonMistakes: z.array(commonMistakeSchema).max(8).default([]),
  confusedWith: z.array(confusedWithSchema).max(8).default([]),
  formality: z.enum(FORMALITY).nullable().default(null),
  registerNote: nullableText(600),
  ukUsNote: nullableText(600),
  /** Memory tip / mnemonic, usually in Vietnamese. */
  mnemonic: nullableText(600),
  usageNotes: z.array(z.string().trim().min(1).max(600)).max(10).default([]),
  relatedWords: z.array(z.string().trim().min(1).max(80)).max(16).default([]),
  tags: z.array(z.string().trim().min(1).max(40)).max(16).default([]),
  /** Original sentence the entry was imported from, if any. */
  sourceContext: nullableText(1000),
});

export type VocabularyDocument = z.infer<typeof vocabularyDocumentSchema>;
export type VocabularyDocumentInput = z.input<typeof vocabularyDocumentSchema>;
export type Sense = z.infer<typeof senseSchema>;
export type Synonym = z.infer<typeof synonymSchema>;
export type Collocation = z.infer<typeof collocationSchema>;
export type ExampleSentence = z.infer<typeof exampleSchema>;
export type Grammar = z.infer<typeof grammarSchema>;

/** Parse and normalise a document (fills defaults, defaults lemma to headword). */
export function parseVocabularyDocument(input: unknown): VocabularyDocument {
  const doc = vocabularyDocumentSchema.parse(input);
  return normalizeDocument(doc);
}

export function safeParseVocabularyDocument(input: unknown) {
  const result = vocabularyDocumentSchema.safeParse(input);
  if (!result.success) return result;
  return { success: true as const, data: normalizeDocument(result.data) };
}

export function normalizeDocument(doc: VocabularyDocument): VocabularyDocument {
  return {
    ...doc,
    headword: doc.headword.replace(/\s+/g, " ").trim(),
    lemma: (doc.lemma || doc.headword).replace(/\s+/g, " ").trim(),
    tags: [...new Set(doc.tags.map((t) => t.toLowerCase()))].sort(),
  };
}

/** Key used for duplicate detection: lower-case, single-spaced, straight quotes. */
export function normalizedKey(headword: string): string {
  return headword.normalize("NFC").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
}

/** A minimal draft document for a headword; every other field takes its default. */
export function draftDocument(headword: string): VocabularyDocument {
  return parseVocabularyDocument({ headword });
}
