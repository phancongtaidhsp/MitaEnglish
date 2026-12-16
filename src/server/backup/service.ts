import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { AppError } from "@/server/errors";
import { databaseFilePath } from "@/server/db-factory";
import { logger } from "@/server/logger";

/**
 * Complete JSON backup and restore.
 * Secrets are never included: API keys live only in environment variables.
 * The AI response cache is excluded (it can be regenerated).
 */

export const BACKUP_FORMAT = "vocabflow-backup";
export const BACKUP_SCHEMA_VERSION = 1;

interface TableSpec {
  /** Key in the backup file and Prisma delegate name. */
  name: string;
  /** Primary key fields. */
  pk: string[];
  /** Foreign-key fields → referenced table name. */
  fks?: Record<string, string>;
  /** Unique business keys used to detect duplicates when merging. */
  unique?: string[];
}

/** Tables in dependency order (parents first). */
export const TABLES: TableSpec[] = [
  { name: "userProfile", pk: ["id"] },
  { name: "setting", pk: ["key"] },
  { name: "roadmapCategory", pk: ["key"] },
  { name: "topic", pk: ["id"], unique: ["name"], fks: { categoryKey: "roadmapCategory" } },
  { name: "tag", pk: ["id"], unique: ["name"] },
  { name: "collection", pk: ["id"], unique: ["name"] },
  { name: "achievement", pk: ["key"] },
  { name: "vocabulary", pk: ["id"], unique: ["normalizedKey"], fks: { topicId: "topic", categoryKey: "roadmapCategory" } },
  { name: "pronunciation", pk: ["id"], fks: { vocabularyId: "vocabulary" } },
  { name: "vocabularySense", pk: ["id"], fks: { vocabularyId: "vocabulary" } },
  { name: "exampleSentence", pk: ["id"], fks: { senseId: "vocabularySense" } },
  { name: "synonym", pk: ["id"], fks: { senseId: "vocabularySense" } },
  { name: "antonym", pk: ["id"], fks: { senseId: "vocabularySense" } },
  { name: "collocation", pk: ["id"], fks: { senseId: "vocabularySense" } },
  { name: "wordFamily", pk: ["id"], fks: { vocabularyId: "vocabulary" } },
  { name: "usageNote", pk: ["id"], fks: { vocabularyId: "vocabulary" } },
  { name: "vocabularyTag", pk: ["vocabularyId", "tagId"], fks: { vocabularyId: "vocabulary", tagId: "tag" } },
  { name: "collectionItem", pk: ["collectionId", "vocabularyId"], fks: { collectionId: "collection", vocabularyId: "vocabulary" } },
  { name: "vocabularyProgress", pk: ["vocabularyId"], fks: { vocabularyId: "vocabulary" } },
  { name: "flashcard", pk: ["id"], fks: { senseId: "vocabularySense", vocabularyId: "vocabulary" } },
  { name: "reviewLog", pk: ["id"], unique: ["clientRequestId"], fks: { cardId: "flashcard", vocabularyId: "vocabulary" } },
  { name: "exercise", pk: ["id"], fks: { vocabularyId: "vocabulary" } },
  { name: "exerciseAttempt", pk: ["id"], unique: ["clientRequestId"], fks: { vocabularyId: "vocabulary", confusedWithId: "vocabulary" } },
  { name: "learningSession", pk: ["id"] },
  { name: "learningSessionItem", pk: ["id"], fks: { sessionId: "learningSession" } },
  { name: "dailyProgress", pk: ["dayKey"] },
  { name: "xpEvent", pk: ["id"], unique: ["key"] },
  { name: "userAchievement", pk: ["achievementKey"], fks: { achievementKey: "achievement" } },
  { name: "aIConversation", pk: ["id"] },
  { name: "aIMessage", pk: ["id"], fks: { conversationId: "aIConversation" } },
  { name: "aIUsageLog", pk: ["id"] },
  { name: "importJob", pk: ["id"] },
  { name: "importJobItem", pk: ["id"], fks: { jobId: "importJob" } },
];

type Row = Record<string, unknown>;

/** Nullable Json columns: SQL NULL must be written as Prisma.DbNull. */
const NULLABLE_JSON: Record<string, string[]> = {
  exerciseAttempt: ["feedback"],
  learningSession: ["summary"],
  learningSessionItem: ["result"],
  aIMessage: ["structured"],
  importJobItem: ["payload"],
};

function prepareRow(table: string, row: Row): Row {
  const out = { ...row };
  for (const field of NULLABLE_JSON[table] ?? []) if (out[field] === null || out[field] === undefined) out[field] = Prisma.DbNull;
  return out;
}
type Delegate = {
  findMany: (args?: unknown) => Promise<Row[]>;
  findFirst: (args: unknown) => Promise<Row | null>;
  createMany: (args: { data: Row[] }) => Promise<{ count: number }>;
  create: (args: { data: Row }) => Promise<Row>;
  deleteMany: (args?: unknown) => Promise<{ count: number }>;
};
const delegate = (db: unknown, name: string) => (db as Record<string, Delegate>)[name]!;

export const backupFileSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.number().int(),
  appVersion: z.string().optional(),
  exportedAt: z.string(),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});
export type BackupFile = z.infer<typeof backupFileSchema>;

export async function createBackup(db: PrismaClient = prisma): Promise<BackupFile> {
  const tables: Record<string, Row[]> = {};
  for (const t of TABLES) tables[t.name] = await delegate(db, t.name).findMany();
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: process.env.npm_package_version ?? "0.1.0",
    exportedAt: new Date().toISOString(),
    tables: JSON.parse(JSON.stringify(tables)) as Record<string, Row[]>,
  };
}

export function parseBackup(input: unknown): BackupFile {
  const parsed = backupFileSchema.safeParse(input);
  if (!parsed.success)
    throw new AppError("INVALID_BACKUP", "This file is not a valid VocabFlow backup.", 422, parsed.error.issues.slice(0, 5));
  if (parsed.data.schemaVersion > BACKUP_SCHEMA_VERSION) {
    throw new AppError(
      "UNSUPPORTED_BACKUP",
      `Backup schema v${parsed.data.schemaVersion} is newer than this app supports (v${BACKUP_SCHEMA_VERSION}).`,
      422,
    );
  }
  const unknownTables = Object.keys(parsed.data.tables).filter((k) => !TABLES.some((t) => t.name === k));
  if (unknownTables.length) throw new AppError("INVALID_BACKUP", `Unknown tables in backup: ${unknownTables.join(", ")}`, 422);
  for (const t of TABLES) {
    for (const row of parsed.data.tables[t.name] ?? []) {
      if (t.pk.some((k) => row[k] === undefined || row[k] === null)) {
        throw new AppError("INVALID_BACKUP", `A ${t.name} row is missing its key (${t.pk.join(", ")}).`, 422);
      }
    }
  }
  return parsed.data;
}

export async function previewRestore(input: unknown) {
  const backup = parseBackup(input);
  const counts = Object.fromEntries(TABLES.map((t) => [t.name, backup.tables[t.name]?.length ?? 0]));
  const keys = (backup.tables.vocabulary ?? []).map((v) => String(v.normalizedKey));
  const existing = keys.length
    ? await prisma.vocabulary.findMany({ where: { normalizedKey: { in: keys } }, select: { normalizedKey: true, id: true } })
    : [];
  const backupIds = new Map((backup.tables.vocabulary ?? []).map((v) => [String(v.normalizedKey), String(v.id)]));
  const current = await prisma.vocabulary.count();
  return {
    exportedAt: backup.exportedAt,
    schemaVersion: backup.schemaVersion,
    counts,
    currentVocabulary: current,
    duplicateVocabulary: existing.length,
    sameIdDuplicates: existing.filter((e) => backupIds.get(e.normalizedKey) === e.id).length,
  };
}

function backupDir() {
  return path.join(path.dirname(databaseFilePath()), "backups");
}

/** Write a safety backup to data/backups/ before destructive operations. */
export async function writeSafetyBackup(reason: string): Promise<string> {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `safety-${reason}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(await createBackup()));
  // Keep the 10 most recent safety backups.
  const old = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith("safety-"))
    .sort()
    .reverse()
    .slice(10);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return path.relative(process.cwd(), file);
}

export function listSafetyBackups() {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse()
    .map((f) => ({ file: f, size: fs.statSync(path.join(dir, f)).size }));
}

/**
 * Restore a backup inside one transaction.
 * - replace: delete everything, then insert the backup (after a safety backup).
 * - merge: keep current data; insert rows that do not exist yet. Vocabulary with
 *   the same headword is kept as-is (its backup children are skipped); topics,
 *   tags and collections with the same name are re-linked by name.
 */
export async function restoreBackup(input: unknown, mode: "replace" | "merge") {
  const backup = parseBackup(input);
  const safety = await writeSafetyBackup(mode === "replace" ? "before-restore" : "before-merge");
  return withWriteLock(async () => {
    const stats: Record<string, { inserted: number; skipped: number }> = {};
    await prisma.$transaction(
      async (tx) => {
        if (mode === "replace") {
          for (const t of [...TABLES].reverse()) await delegate(tx, t.name).deleteMany();
          await tx.aIResponseCache.deleteMany();
          for (const t of TABLES) {
            const rows = backup.tables[t.name] ?? [];
            const prepared = rows.map((r) => prepareRow(t.name, r));
            for (let i = 0; i < prepared.length; i += 200) await delegate(tx, t.name).createMany({ data: prepared.slice(i, i + 200) });
            stats[t.name] = { inserted: rows.length, skipped: 0 };
          }
          return;
        }
        // "dropped" = backup rows that were not inserted and do not exist under that key (children must be dropped too).
        // Rows that already exist (same primary key, or same name for topics/tags/collections) are kept and
        // children keep pointing at them.
        const dropped: Record<string, Set<string>> = {};
        const remap: Record<string, Map<string, string>> = {};
        for (const t of TABLES) {
          const d = delegate(tx, t.name);
          stats[t.name] = { inserted: 0, skipped: 0 };
          dropped[t.name] = new Set();
          remap[t.name] = new Map();
          for (const original of backup.tables[t.name] ?? []) {
            const row: Row = { ...original };
            let reason: "parent-dropped" | "exists" | "conflict" | null = null;
            for (const [field, table] of Object.entries(t.fks ?? {})) {
              const ref = row[field];
              if (ref === null || ref === undefined) continue;
              if (dropped[table]?.has(String(ref))) reason = "parent-dropped";
              const mapped = remap[table]?.get(String(ref));
              if (mapped) row[field] = mapped;
            }
            const pkValue = t.pk.map((k) => String(original[k])).join("|");
            if (!reason) {
              const byPk = await d.findFirst({ where: Object.fromEntries(t.pk.map((k) => [k, row[k]])) });
              if (byPk) reason = "exists";
            }
            if (!reason && t.unique) {
              for (const u of t.unique) {
                const clash = await d.findFirst({ where: { [u]: row[u] } });
                if (!clash) continue;
                if (["topic", "tag", "collection"].includes(t.name)) {
                  remap[t.name]!.set(String(original.id), String(clash.id));
                  reason = "exists";
                } else reason = "conflict"; // e.g. the same headword with a different id: keep the current entry
                break;
              }
            }
            if (reason) {
              stats[t.name]!.skipped++;
              if (reason !== "exists") dropped[t.name]!.add(pkValue);
              continue;
            }
            await d.create({ data: prepareRow(t.name, row) });
            stats[t.name]!.inserted++;
          }
        }
      },
      { timeout: 300_000, maxWait: 30_000 },
    );
    logger.info("backup.restored", { mode, tables: Object.keys(stats).length });
    return { mode, safetyBackup: safety, stats };
  });
}
