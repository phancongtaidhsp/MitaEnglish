import { z } from "zod";
import { isValidTimezone } from "./time";

/**
 * Application settings (non-secret): per-user settings in the `Setting` table (key "app") and
 * system AI settings in `SystemSetting` (key "ai"), validated on every read and write. API keys never live here — they
 * are read from server-side environment variables only.
 */

export const classificationRulesSchema = z.object({
  /** LEARNING → FAMILIAR: recognition card in review with at least this stability (days). */
  familiarRecognitionStabilityDays: z.number().min(1).max(365).default(7),
  /** ACTIVE: successful production reviews on at least this many distinct learning days. */
  activeProductionSuccessDays: z.number().int().min(2).max(30).default(2),
  /** ACTIVE: minimum production card stability (days). */
  activeProductionStabilityDays: z.number().min(1).max(365).default(4),
  /** MASTERED: recognition stability (days). */
  masteredRecognitionStabilityDays: z.number().min(7).max(3650).default(60),
  /** MASTERED: production stability (days). */
  masteredProductionStabilityDays: z.number().min(7).max(3650).default(30),
  /** MASTERED: successful production on at least this many distinct days... */
  masteredProductionSuccessDays: z.number().int().min(2).max(60).default(4),
  /** ...spanning at least this many days. */
  masteredSpanDays: z.number().int().min(7).max(365).default(21),
  /** WEAK: weak score threshold (0–100). */
  weakScoreThreshold: z.number().min(10).max(100).default(40),
  /** Leech: lapses at or above this count flag a card as a leech. */
  leechThreshold: z.number().int().min(3).max(30).default(8),
});

/** One step of a learner-defined learning path: a topic (by name) or a whole roadmap category. */
export const learningPathStepSchema = z.object({
  type: z.enum(["topic", "category"]),
  value: z.string().trim().min(1).max(80),
});

/** Learner-defined ordered learning path (§19). Stored in the settings JSON. */
export const learningPathSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{1,40}$/),
  name: z.string().trim().min(1).max(60),
  steps: z.array(learningPathStepSchema).max(40),
});

/** Per-user settings: stored in `Setting(userId, "app")`. */
export const userSettingsSchema = z.object({
  // Learning goals
  dailyNewTarget: z.number().int().min(0).max(50).default(10),
  dailyReviewLimit: z.number().int().min(10).max(1000).default(200),
  dailyMinutes: z.number().int().min(5).max(240).default(30),
  newWordGroupSize: z.number().int().min(2).max(10).default(5),
  /** Reduce new words automatically when the review load is heavy. */
  adaptiveNewWords: z.boolean().default(true),
  weeklyGoalDays: z.number().int().min(1).max(7).default(5),
  // FSRS
  desiredRetention: z.number().min(0.7).max(0.97).default(0.9),
  maximumIntervalDays: z.number().int().min(30).max(36500).default(36500),
  enableFuzz: z.boolean().default(true),
  // Practice
  typoTolerance: z.enum(["OFF", "LENIENT", "STRICT"]).default("LENIENT"),
  showHints: z.boolean().default(true),
  // Speech
  preferredAccent: z.enum(["UK", "US"]).default("US"),
  speechRate: z.number().min(0.5).max(1.5).default(0.95),
  autoPlayPronunciation: z.boolean().default(false),
  // Interface
  explanationLanguage: z.enum(["vi", "en"]).default("vi"),
  showTranslationsByDefault: z.boolean().default(false),
  keyboardShortcuts: z.boolean().default(true),
  timezone: z.string().refine(isValidTimezone, "Unknown timezone").default("Asia/Ho_Chi_Minh"),
  // Gamification
  gamification: z.boolean().default(true),
  // Reminders
  reminderEnabled: z.boolean().default(false),
  reminderTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .default("20:00"),
  // AI: the user's own switch. Provider, model and budgets are system settings.
  aiEnabled: z.boolean().default(true),
  classification: classificationRulesSchema.default(classificationRulesSchema.parse({})),
  // Custom learning paths (roadmap)
  learningPaths: z.array(learningPathSchema).max(20).default([]),
  activePathId: z.string().nullable().default(null),
});

/**
 * System-wide AI settings (non-secret; the key comes from env). Stored once in
 * `SystemSetting("ai")` and editable by administrators only.
 */
export const systemSettingsSchema = z.object({
  aiProvider: z.enum(["openai"]).default("openai"),
  /** Overrides OPENAI_MODEL when set. */
  aiModel: z.string().trim().max(100).default(""),
  /** Overrides OPENAI_BASE_URL when set. */
  aiBaseUrl: z.union([z.literal(""), z.url()]).default(""),
  /** USD per 1M input/output tokens for cost estimates; null = unknown. */
  aiInputPricePerMTok: z.number().min(0).max(1000).nullable().default(null),
  aiOutputPricePerMTok: z.number().min(0).max(1000).nullable().default(null),
  /** Overrides AI_DAILY_BUDGET_USD / AI_MONTHLY_BUDGET_USD when set. */
  aiDailyBudgetUsd: z.number().min(0).max(1000).nullable().default(null),
  aiMonthlyBudgetUsd: z.number().min(0).max(10000).nullable().default(null),
  aiMaxOutputTokens: z.number().int().min(256).max(32000).default(4000),
  aiTimeoutSeconds: z.number().int().min(5).max(300).default(90),
});

export type UserSettings = z.infer<typeof userSettingsSchema>;
export type SystemSettings = z.infer<typeof systemSettingsSchema>;
export const SYSTEM_SETTING_KEYS = Object.keys(systemSettingsSchema.shape) as (keyof SystemSettings)[];

/**
 * Body of a settings update: every field optional and *without* its default, so a field the client
 * left out stays untouched (plain `.partial()` would re-apply the defaults and reset it).
 */
export const userSettingsPatchSchema: z.ZodType<Partial<UserSettings>> = z.object(
  Object.fromEntries(
    Object.entries(userSettingsSchema.shape).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.removeDefault() : v).optional()]),
  ),
);

/** Body of a system settings update: like `userSettingsPatchSchema`, omitted fields stay untouched. */
export const systemSettingsPatchSchema: z.ZodType<Partial<SystemSettings>> = z.object(
  Object.fromEntries(
    Object.entries(systemSettingsSchema.shape).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.removeDefault() : v).optional()]),
  ),
);

/** Aliases kept so existing imports keep working. */
export const appSettingsSchema = userSettingsSchema;
export type AppSettings = UserSettings;
export type ClassificationRules = z.infer<typeof classificationRulesSchema>;
export type LearningPath = z.infer<typeof learningPathSchema>;
export type LearningPathStep = z.infer<typeof learningPathStepSchema>;

export const DEFAULT_SETTINGS: UserSettings = userSettingsSchema.parse({});

export const profileSchema = z.object({
  displayName: z.string().trim().min(1).max(60),
  nativeLanguage: z.string().trim().min(1).max(40),
  targetLanguage: z.string().trim().min(1).max(40),
  currentLevel: z.string().trim().min(1).max(20),
  targetLevel: z.string().trim().min(1).max(20),
  ieltsSpeakingGoal: z.string().trim().max(20),
  ieltsWritingGoal: z.string().trim().max(20),
  profession: z.string().trim().max(80),
  experienceYears: z.number().int().min(0).max(60),
  specialization: z.string().trim().max(80),
  location: z.string().trim().max(80),
  workEnvironment: z.string().trim().max(120),
  technicalInterests: z.array(z.string().trim().min(1).max(40)).max(30),
  personalInterests: z.array(z.string().trim().min(1).max(40)).max(30),
  preferredTopics: z.array(z.string().trim().min(1).max(60)).max(30),
});

export type LearnerProfile = z.infer<typeof profileSchema>;

export const DEFAULT_PROFILE: LearnerProfile = {
  displayName: "Learner",
  nativeLanguage: "Vietnamese",
  targetLanguage: "English",
  currentLevel: "B1-B2",
  targetLevel: "C1",
  ieltsSpeakingGoal: "6.5-7.5",
  ieltsWritingGoal: "6.5-7.5",
  profession: "Software Engineer",
  experienceYears: 5,
  specialization: "Backend Engineering",
  location: "Da Nang, Vietnam",
  workEnvironment: "International technology company",
  technicalInterests: [
    "Software Architecture",
    "Node.js",
    "TypeScript",
    "Rust",
    "Python",
    "Microservices",
    "Kubernetes",
    "AWS",
    "Kafka",
    "Artificial Intelligence",
    "AI Agents",
    "Cloud Computing",
    "DevOps",
  ],
  personalInterests: ["Badminton", "Technology", "Gaming", "Traveling", "Photography", "Personal development"],
  preferredTopics: ["Workplace Communication", "IELTS Speaking", "IELTS Writing", "Daily Conversation"],
};
