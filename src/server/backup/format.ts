import { z } from "zod";
import { AppError } from "@/server/errors";
import type { Actor } from "@/server/auth/types";
import { SHARED_SCOPE, type LibraryTarget } from "@/server/vocabulary/access";
import { userSettingsSchema } from "@/lib/settings-schema";

/** Backup file format: versions, validation and the conversion of v1 (single-user) files. */

export const BACKUP_FORMAT = "vocabflow-backup";
export const BACKUP_FORMAT_VERSION = 2;

export type BackupRow = Record<string, unknown>;
type Row = BackupRow;

/** Tables of a v1 (single-user) file and their key columns. */
const V1_KEYS: Record<string, string[]> = {
  userProfile: ["id"],
  setting: ["key"],
  roadmapCategory: ["key"],
  topic: ["id"],
  tag: ["id"],
  collection: ["id"],
  achievement: ["key"],
  vocabulary: ["id"],
  pronunciation: ["id"],
  vocabularySense: ["id"],
  exampleSentence: ["id"],
  synonym: ["id"],
  antonym: ["id"],
  collocation: ["id"],
  wordFamily: ["id"],
  usageNote: ["id"],
  vocabularyTag: ["vocabularyId", "tagId"],
  collectionItem: ["collectionId", "vocabularyId"],
  vocabularyProgress: ["vocabularyId"],
  flashcard: ["id"],
  reviewLog: ["id"],
  exercise: ["id"],
  exerciseAttempt: ["id"],
  learningSession: ["id"],
  learningSessionItem: ["id"],
  dailyProgress: ["dayKey"],
  xpEvent: ["id"],
  userAchievement: ["achievementKey"],
  aIConversation: ["id"],
  aIMessage: ["id"],
  aIUsageLog: ["id"],
  importJob: ["id"],
  importJobItem: ["id"],
};

/** Tables of a v2 (per-user) file and their key columns. Rows carry no user id. */
const V2_KEYS: Record<string, string[]> = {
  userProfile: [],
  setting: ["key"],
  userCategoryPref: ["categoryKey"],
  topic: ["id"],
  tag: ["id"],
  collection: ["id"],
  vocabulary: ["id"],
  pronunciation: ["id"],
  vocabularySense: ["id"],
  exampleSentence: ["id"],
  synonym: ["id"],
  antonym: ["id"],
  collocation: ["id"],
  wordFamily: ["id"],
  usageNote: ["id"],
  vocabularyTag: ["vocabularyId", "tagId"],
  collectionItem: ["collectionId", "vocabularyId"],
  vocabularyProgress: ["vocabularyId"],
  flashcard: ["id"],
  reviewLog: ["id"],
  exercise: ["id"],
  exerciseAttempt: ["id"],
  learningSession: ["id"],
  learningSessionItem: ["id"],
  dailyProgress: ["dayKey"],
  grammarProgress: ["lessonKey"],
  xpEvent: ["id"],
  userAchievement: ["achievementKey"],
  aIConversation: ["id"],
  aIMessage: ["id"],
  aIUsageLog: ["id"],
  importJob: ["id"],
  importJobItem: ["id"],
};

const sharedRefSchema = z.object({
  id: z.string().min(1),
  normalizedKey: z.string().min(1),
  headword: z.string(),
  senses: z.array(z.object({ id: z.string().min(1), order: z.number().int() })),
});
export type SharedVocabularyRef = z.infer<typeof sharedRefSchema>;

const backupFileSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.number().int().min(1),
  appVersion: z.string().optional(),
  exportedAt: z.string(),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  sharedVocabulary: z.array(sharedRefSchema).optional(),
});

export interface BackupV1 {
  format: typeof BACKUP_FORMAT;
  schemaVersion: 1;
  appVersion?: string;
  exportedAt: string;
  tables: Record<string, Row[]>;
}

export interface BackupV2 {
  format: typeof BACKUP_FORMAT;
  schemaVersion: 2;
  appVersion?: string;
  exportedAt: string;
  tables: Record<string, Row[]>;
  /** Shared-library entries the user's rows refer to; re-linked by id, else by normalized headword. */
  sharedVocabulary: SharedVocabularyRef[];
}

export const invalid = (message: string, details?: unknown) => new AppError("INVALID_BACKUP", message, 422, details);

export function parseBackup(input: unknown): BackupV1 | BackupV2 {
  const parsed = backupFileSchema.safeParse(input);
  if (!parsed.success) throw invalid("This file is not a valid VocabFlow backup.", parsed.error.issues.slice(0, 5));
  const file = parsed.data;
  if (file.schemaVersion > BACKUP_FORMAT_VERSION) {
    throw new AppError(
      "UNSUPPORTED_BACKUP",
      `Backup schema v${file.schemaVersion} is newer than this app supports (v${BACKUP_FORMAT_VERSION}).`,
      422,
    );
  }
  const keys = file.schemaVersion === 1 ? V1_KEYS : V2_KEYS;
  const unknownTables = Object.keys(file.tables).filter((k) => !(k in keys));
  if (unknownTables.length) throw invalid(`Unknown tables in backup: ${unknownTables.join(", ")}`);
  for (const [table, pk] of Object.entries(keys)) {
    for (const row of file.tables[table] ?? []) {
      if (pk.some((k) => row[k] === undefined || row[k] === null)) throw invalid(`A ${table} row is missing its key (${pk.join(", ")}).`);
    }
  }
  if (file.schemaVersion === 1)
    return { format: BACKUP_FORMAT, schemaVersion: 1, appVersion: file.appVersion, exportedAt: file.exportedAt, tables: file.tables };
  return {
    format: BACKUP_FORMAT,
    schemaVersion: 2,
    appVersion: file.appVersion,
    exportedAt: file.exportedAt,
    tables: file.tables,
    sharedVocabulary: file.sharedVocabulary ?? [],
  };
}

/** A backup of either version, in v2 table shapes, plus where its vocabulary goes. */
export interface RestorePlan {
  schemaVersion: 1 | 2;
  exportedAt: string;
  target: LibraryTarget;
  tables: Record<string, Row[]>;
  sharedVocabulary: SharedVocabularyRef[];
}

const PERSONAL_FIELDS = ["isFavorite", "personalNotes", "sourceContext", "queuedAt", "introducedAt", "knownAt"] as const;
const USER_SETTING_KEYS = new Set(Object.keys(userSettingsSchema.shape));

/** The `app` setting keeps only per-user keys (v1 files also held the now system-wide AI fields). */
function cleanSetting(row: Row): Row {
  if (row.key !== "app" || !row.value || typeof row.value !== "object" || Array.isArray(row.value)) return row;
  return { ...row, value: Object.fromEntries(Object.entries(row.value).filter(([k]) => USER_SETTING_KEYS.has(k))) };
}

export function toPlan(backup: BackupV1 | BackupV2, actor: Actor): RestorePlan {
  if (backup.schemaVersion === 2) {
    return {
      schemaVersion: 2,
      exportedAt: backup.exportedAt,
      target: "private",
      tables: { ...backup.tables, setting: (backup.tables.setting ?? []).map(cleanSetting) },
      sharedVocabulary: backup.sharedVocabulary,
    };
  }
  const t = backup.tables;
  // Per-learner fields lived on Vocabulary in v1; they now belong to the learner's progress row.
  const progress = new Map((t.vocabularyProgress ?? []).map((p) => [String(p.vocabularyId), { ...p }]));
  const vocabulary = (t.vocabulary ?? []).map((v) => {
    const personal = Object.fromEntries(PERSONAL_FIELDS.map((f) => [f, v[f]]).filter(([, value]) => value !== undefined && value !== null));
    if (personal.isFavorite === false) delete personal.isFavorite;
    if (Object.keys(personal).length > 0) {
      const id = String(v.id);
      progress.set(id, { vocabularyId: id, weakReasons: [], updatedAt: v.updatedAt, ...progress.get(id), ...personal });
    }
    const rest = { ...v };
    for (const f of PERSONAL_FIELDS) delete rest[f];
    return rest;
  });
  return {
    schemaVersion: 1,
    exportedAt: backup.exportedAt,
    target: actor.role === "ADMIN" ? "shared" : "private",
    tables: {
      ...t,
      userProfile: (t.userProfile ?? []).slice(0, 1).map(({ id: _id, ...p }) => p),
      setting: (t.setting ?? []).map(cleanSetting),
      userCategoryPref: (t.roadmapCategory ?? []).map((c) => ({
        categoryKey: c.key,
        enabled: c.enabled ?? null,
        priority: c.priority ?? null,
        target: c.target ?? null,
      })),
      vocabulary,
      vocabularyProgress: [...progress.values()],
      roadmapCategory: [],
      achievement: [],
    },
    sharedVocabulary: [],
  };
}

export function chunk<T>(items: T[], size = 500): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function scopeOf(plan: RestorePlan, actor: Actor) {
  return plan.target === "shared" ? SHARED_SCOPE : actor.id;
}
