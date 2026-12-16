import { z } from "zod";
import { CEFR_LEVELS, CONTENT_SOURCES, CONTENT_STATUSES, PARTS_OF_SPEECH, ROADMAP_CATEGORIES, VOCAB_TYPES } from "./constants";

export const LEARNING_STATUSES = ["NEW", "LEARNING", "FAMILIAR", "ACTIVE", "MASTERED"] as const;
export type LearningStatusKey = (typeof LEARNING_STATUSES)[number];

export const LEARNING_STATUS_LABELS: Record<LearningStatusKey, string> = {
  NEW: "New",
  LEARNING: "Learning",
  FAMILIAR: "Familiar",
  ACTIVE: "Active",
  MASTERED: "Mastered",
};

const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((v) => (typeof v === "string" ? v.split(",").filter(Boolean) : v), z.array(z.enum(values)).default([]));

const bool = z.preprocess((v) => (v === "true" || v === "1" ? true : v === "false" || v === "0" ? false : v), z.boolean().optional());
const num = z.preprocess((v) => (v === "" || v === undefined ? undefined : Number(v)), z.number().optional());
const date = z.preprocess((v) => (v === "" || v === undefined ? undefined : v), z.iso.date().optional());

export const SORT_FIELDS = [
  "updatedAt",
  "createdAt",
  "headword",
  "cefr",
  "priority",
  "nextDue",
  "difficulty",
  "accuracy",
  "lastReview",
  "completeness",
  "introduced",
] as const;

export const vocabularyFilterSchema = z.object({
  q: z.string().trim().max(100).optional(),
  cefr: csv(CEFR_LEVELS),
  category: csv(ROADMAP_CATEGORIES),
  type: csv(VOCAB_TYPES),
  pos: csv(PARTS_OF_SPEECH),
  topic: z.string().trim().max(80).optional(),
  learningStatus: csv(LEARNING_STATUSES),
  contentStatus: csv(CONTENT_STATUSES),
  source: csv(CONTENT_SOURCES),
  completeness: z.enum(["complete", "incomplete"]).optional(),
  due: z.enum(["overdue", "today", "week", "none"]).optional(),
  favorite: bool,
  weak: bool,
  tag: z.string().trim().max(40).optional(),
  collection: z.string().trim().max(60).optional(),
  minAccuracy: num,
  maxAccuracy: num,
  minDifficulty: num,
  maxDifficulty: num,
  recognition: z.enum(["low", "high"]).optional(),
  production: z.enum(["low", "high"]).optional(),
  createdFrom: date,
  createdTo: date,
  reviewedFrom: date,
  reviewedTo: date,
  includeArchived: bool,
  sort: z.enum(SORT_FIELDS).default("updatedAt"),
  order: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(6).max(100).default(24),
});

export type VocabularyFilters = z.infer<typeof vocabularyFilterSchema>;

export function parseFilters(params: Record<string, string | string[] | undefined>): VocabularyFilters {
  const flat = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : v]));
  const parsed = vocabularyFilterSchema.safeParse(flat);
  return parsed.success ? parsed.data : vocabularyFilterSchema.parse({});
}
