import fs from "node:fs";
import path from "node:path";
import { Prisma } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { badRequest } from "@/server/errors";
import { databaseFilePath } from "@/server/db-factory";
import { databaseProvider } from "@/server/db-provider";
import { logger } from "@/server/logger";
import type { Actor } from "@/server/auth/types";
import { SHARED_SCOPE, visibleVocabularyWhere } from "@/server/vocabulary/access";
import { normalizedKey } from "@/lib/vocabulary/schema";
import { createBackup } from "./export";
import { chunk, invalid, parseBackup, scopeOf, toPlan } from "./format";
import { applyRestore, matchShared, readableSharedFor, type RestoreResult } from "./restore";

/**
 * Per-user JSON backup and restore (spec §7.8).
 *
 * A backup holds one learner's own rows from every per-user table, their private vocabulary with
 * its content and tags, and *references* (id + normalized headword + sense ids/orders) to the
 * shared-library entries their rows point at. It never holds accounts, sessions, OAuth links,
 * system settings, the AI response cache, shared content or any user id: every restored row is
 * written for the restoring user. Secrets never appear: API keys live only in the environment.
 *
 * Format v1 (single-user era, whole database) is still accepted: every learner row goes to the
 * restoring user; its vocabulary goes to the shared library (fill-only) for an admin and to the
 * user's private library otherwise.
 */

export { BACKUP_FORMAT, BACKUP_FORMAT_VERSION, parseBackup } from "./format";
export type { BackupRow, BackupV1, BackupV2, SharedVocabularyRef } from "./format";
export { createBackup } from "./export";
export type { RestoreResult, RestoreStats } from "./restore";

/** Every data table, parents first. Integration tests wipe the database in reverse order. */
export const TABLES: { name: string }[] = [
  "userProfile",
  "setting",
  "roadmapCategory",
  "userCategoryPref",
  "topic",
  "tag",
  "collection",
  "achievement",
  "vocabulary",
  "pronunciation",
  "vocabularySense",
  "exampleSentence",
  "synonym",
  "antonym",
  "collocation",
  "wordFamily",
  "usageNote",
  "vocabularyTag",
  "collectionItem",
  "vocabularyProgress",
  "flashcard",
  "reviewLog",
  "exercise",
  "exerciseAttempt",
  "learningSession",
  "learningSessionItem",
  "dailyProgress",
  "grammarProgress",
  "xpEvent",
  "userAchievement",
  "aIConversation",
  "aIMessage",
  "aIUsageLog",
  "importJob",
  "importJobItem",
].map((name) => ({ name }));

export async function previewRestore(actor: Actor, input: unknown) {
  const plan = toPlan(parseBackup(input), actor);
  const scope = scopeOf(plan, actor);
  const counts = Object.fromEntries(Object.entries(plan.tables).map(([name, rows]) => [name, rows.length]));
  const keys = [...new Set((plan.tables.vocabulary ?? []).map((v) => normalizedKey(String(v.headword ?? ""))))];
  const duplicates = new Set<string>();
  for (const part of chunk(keys)) {
    const rows = await prisma.vocabulary.findMany({
      where: {
        normalizedKey: { in: part },
        OR: [
          { ownerScope: scope },
          ...(scope === SHARED_SCOPE ? [] : [{ AND: [{ ownerScope: SHARED_SCOPE }, visibleVocabularyWhere(actor)] }]),
        ],
      },
      select: { normalizedKey: true },
    });
    for (const r of rows) duplicates.add(r.normalizedKey);
  }
  const candidates = await readableSharedFor(prisma, actor, plan.sharedVocabulary);
  return {
    schemaVersion: plan.schemaVersion,
    exportedAt: plan.exportedAt,
    /** Where the file's vocabulary goes: the shared library (v1, admin) or the user's own library. */
    target: plan.target,
    counts,
    currentVocabulary: await prisma.vocabulary.count({ where: { ownerScope: scope } }),
    duplicateVocabulary: duplicates.size,
    sharedReferences: plan.sharedVocabulary.length,
    missingSharedReferences: plan.sharedVocabulary.filter((r) => !matchShared(r, candidates)).length,
  };
}

// ───────────────────────────── Safety backups ─────────────────────────────

const SAFE_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const SAFETY_BACKUPS_KEPT = 10;

function safetyLabel(reason: string, createdAt: Date): string {
  return `safety-${reason}-${createdAt.toISOString().replace(/[:.]/g, "-")}.json`;
}

/**
 * Save a backup of the user's own data before a destructive operation (restore, bulk delete) and
 * keep their 10 newest. Stored in the `SafetyBackup` table (phase 3): it survives container
 * redeploys and is deleted with the account. Returns the backup's label.
 */
export async function writeSafetyBackup(userId: string, reason: string): Promise<string> {
  if (!SAFE_NAME.test(reason)) throw badRequest("Invalid safety backup reason.");
  const payload = JSON.stringify(await createBackup(userId));
  const createdAt = new Date();
  await withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      await tx.safetyBackup.create({ data: { userId, reason, createdAt, size: Buffer.byteLength(payload), payload } });
      const old = await tx.safetyBackup.findMany({
        where: { userId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: SAFETY_BACKUPS_KEPT,
        select: { id: true },
      });
      if (old.length > 0) await tx.safetyBackup.deleteMany({ where: { userId, id: { in: old.map((o) => o.id) } } });
    }),
  );
  return safetyLabel(reason, createdAt);
}

/** The user's own safety backups, newest first (labels and sizes, never the content). */
export async function listSafetyBackups(userId: string): Promise<{ file: string; size: number }[]> {
  const rows = await prisma.safetyBackup.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { reason: true, createdAt: true, size: true },
  });
  return rows.map((r) => ({ file: safetyLabel(r.reason, r.createdAt), size: r.size }));
}

/**
 * Delete the user's safety backups written as files before phase 3 (data/backups/<userId>/, SQLite
 * installs only). The table rows go with the account (cascade).
 */
export function removeLegacySafetyBackupFiles(userId: string): void {
  if (databaseProvider() !== "sqlite" || !SAFE_NAME.test(userId)) return;
  fs.rmSync(path.join(path.dirname(databaseFilePath()), "backups", userId), { recursive: true, force: true });
}

// ───────────────────────────── Restore ─────────────────────────────

/** Restore a backup into `actor`'s account inside one transaction, after a safety backup of their own data. */
export async function restoreBackup(actor: Actor, input: unknown, mode: "replace" | "merge"): Promise<RestoreResult> {
  const plan = toPlan(parseBackup(input), actor);
  return withWriteLock(async () => {
    const safetyBackup = await writeSafetyBackup(actor.id, mode === "replace" ? "before-restore" : "before-merge");
    let stats: RestoreResult["stats"];
    try {
      stats = await prisma.$transaction((tx) => applyRestore(tx, actor, plan, mode), { timeout: 300_000, maxWait: 30_000 });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientValidationError || e instanceof Prisma.PrismaClientKnownRequestError) {
        logger.warn("backup.restore_rejected", { mode, code: e instanceof Prisma.PrismaClientKnownRequestError ? e.code : "VALIDATION" });
        throw invalid("This backup contains rows that cannot be restored. Nothing was changed.");
      }
      throw e;
    }
    logger.info("backup.restored", { userId: actor.id, mode, version: plan.schemaVersion });
    return { mode, schemaVersion: plan.schemaVersion, safetyBackup, stats };
  });
}
