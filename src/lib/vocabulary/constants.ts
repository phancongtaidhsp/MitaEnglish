/**
 * Shared vocabulary enumerations and display labels.
 * Used by the content schema, the database layer, the UI and the seed tooling.
 */

export const VOCAB_TYPES = ["WORD", "PHRASE", "COLLOCATION", "PHRASAL_VERB", "IDIOM", "EXPRESSION"] as const;
export type VocabType = (typeof VOCAB_TYPES)[number];

export const VOCAB_TYPE_LABELS: Record<VocabType, { en: string; vi: string }> = {
  WORD: { en: "Word", vi: "Từ đơn" },
  PHRASE: { en: "Phrase", vi: "Cụm từ" },
  COLLOCATION: { en: "Collocation", vi: "Kết hợp từ" },
  PHRASAL_VERB: { en: "Phrasal verb", vi: "Cụm động từ" },
  IDIOM: { en: "Idiom", vi: "Thành ngữ" },
  EXPRESSION: { en: "Expression", vi: "Cách diễn đạt" },
};

export const CEFR_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type CefrLevel = (typeof CEFR_LEVELS)[number];

export const CEFR_SOURCES = ["ESTIMATED", "REFERENCE"] as const;
export type CefrSource = (typeof CEFR_SOURCES)[number];

export const PARTS_OF_SPEECH = [
  "NOUN",
  "VERB",
  "ADJECTIVE",
  "ADVERB",
  "PHRASAL_VERB",
  "IDIOM",
  "PHRASE",
  "COLLOCATION",
  "EXPRESSION",
  "PREPOSITION",
  "CONJUNCTION",
  "PRONOUN",
  "DETERMINER",
  "INTERJECTION",
] as const;
export type PartOfSpeech = (typeof PARTS_OF_SPEECH)[number];

export const POS_LABELS: Record<PartOfSpeech, { en: string; vi: string }> = {
  NOUN: { en: "Noun", vi: "Danh từ" },
  VERB: { en: "Verb", vi: "Động từ" },
  ADJECTIVE: { en: "Adjective", vi: "Tính từ" },
  ADVERB: { en: "Adverb", vi: "Trạng từ" },
  PHRASAL_VERB: { en: "Phrasal verb", vi: "Cụm động từ" },
  IDIOM: { en: "Idiom", vi: "Thành ngữ" },
  PHRASE: { en: "Phrase", vi: "Cụm từ" },
  COLLOCATION: { en: "Collocation", vi: "Kết hợp từ" },
  EXPRESSION: { en: "Expression", vi: "Cách diễn đạt" },
  PREPOSITION: { en: "Preposition", vi: "Giới từ" },
  CONJUNCTION: { en: "Conjunction", vi: "Liên từ" },
  PRONOUN: { en: "Pronoun", vi: "Đại từ" },
  DETERMINER: { en: "Determiner", vi: "Từ hạn định" },
  INTERJECTION: { en: "Interjection", vi: "Thán từ" },
};

/** Parts of speech that conjugate like verbs and therefore need verb forms. */
export const VERB_LIKE_POS: readonly PartOfSpeech[] = ["VERB", "PHRASAL_VERB"];

export const TRANSITIVITY = ["TRANSITIVE", "INTRANSITIVE", "BOTH"] as const;
export const TRANSITIVITY_LABELS: Record<(typeof TRANSITIVITY)[number], string> = {
  TRANSITIVE: "Transitive · Ngoại động từ",
  INTRANSITIVE: "Intransitive · Nội động từ",
  BOTH: "Transitive & intransitive · Ngoại & nội động từ",
};

export const COUNTABILITY = ["COUNTABLE", "UNCOUNTABLE", "BOTH"] as const;
export const COUNTABILITY_LABELS: Record<(typeof COUNTABILITY)[number], string> = {
  COUNTABLE: "Countable · Đếm được",
  UNCOUNTABLE: "Uncountable · Không đếm được",
  BOTH: "Countable & uncountable · Đếm được & không đếm được",
};

export const EXAMPLE_KINDS = ["WORKPLACE", "IELTS_SPEAKING", "IELTS_WRITING", "DAILY", "GENERAL"] as const;
export type ExampleKind = (typeof EXAMPLE_KINDS)[number];

export const EXAMPLE_KIND_LABELS: Record<ExampleKind, string> = {
  WORKPLACE: "Workplace",
  IELTS_SPEAKING: "IELTS Speaking",
  IELTS_WRITING: "IELTS Writing Task 2",
  DAILY: "Daily conversation",
  GENERAL: "General",
};

export const FORMALITY = ["FORMAL", "NEUTRAL", "INFORMAL"] as const;
export type Formality = (typeof FORMALITY)[number];
export const FORMALITY_LABELS: Record<Formality, string> = {
  FORMAL: "Formal · Trang trọng",
  NEUTRAL: "Neutral · Trung tính",
  INFORMAL: "Informal · Thân mật",
};

export const ROADMAP_CATEGORIES = [
  "DAILY_CONVERSATION",
  "WORKPLACE",
  "SOFTWARE_ENGINEERING",
  "IELTS_SPEAKING",
  "IELTS_WRITING",
  "COLLOCATIONS_PHRASAL",
] as const;
export type RoadmapCategoryKey = (typeof ROADMAP_CATEGORIES)[number];

export const ROADMAP_CATEGORY_DEFAULTS: Record<RoadmapCategoryKey, { name: string; description: string; target: number; order: number }> = {
  DAILY_CONVERSATION: {
    name: "Daily Conversation",
    description: "Natural everyday English for small talk, plans, feelings and errands.",
    target: 300,
    order: 1,
  },
  WORKPLACE: {
    name: "Workplace Communication",
    description: "Meetings, Slack, email, feedback and collaboration in international teams.",
    target: 300,
    order: 2,
  },
  SOFTWARE_ENGINEERING: {
    name: "Software Engineering",
    description: "Precise technical vocabulary for design discussions, incidents and reviews.",
    target: 300,
    order: 3,
  },
  IELTS_SPEAKING: {
    name: "IELTS Speaking",
    description: "Conversational, natural vocabulary for Parts 1–3.",
    target: 500,
    order: 4,
  },
  IELTS_WRITING: {
    name: "IELTS Writing",
    description: "Academic vocabulary and structures for Task 2 essays.",
    target: 500,
    order: 5,
  },
  COLLOCATIONS_PHRASAL: {
    name: "Advanced Collocations & Phrasal Verbs",
    description: "The word partnerships and multi-word verbs native speakers rely on.",
    target: 500,
    order: 6,
  },
};

export const CONTENT_STATUSES = ["DRAFT", "INCOMPLETE", "READY", "ARCHIVED"] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const CONTENT_SOURCES = ["SEED", "MANUAL", "AI", "IMPORT"] as const;
export type ContentSourceKind = (typeof CONTENT_SOURCES)[number];

export const VERIFICATION_STATUSES = ["UNREVIEWED", "AI_REVIEWED", "HUMAN_VERIFIED"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const VERIFICATION_LABELS: Record<VerificationStatus, string> = {
  UNREVIEWED: "Not linguistically reviewed",
  AI_REVIEWED: "AI-reviewed (not human-verified)",
  HUMAN_VERIFIED: "Verified by you",
};

/** Sections whose provenance is tracked so manual edits survive AI regeneration. */
export const CONTENT_SECTIONS = [
  "basics",
  "pronunciation",
  "meaning",
  "synonyms",
  "collocations",
  "examples",
  "antonyms",
  "wordFamily",
  "grammarPatterns",
  "commonMistakes",
  "confusedWith",
  "register",
  "mnemonic",
  "usageNotes",
  "relatedWords",
] as const;
export type ContentSection = (typeof CONTENT_SECTIONS)[number];
