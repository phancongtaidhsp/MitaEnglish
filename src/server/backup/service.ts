import fs from "node:fs";
import path from "node:path";
import { Prisma } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { badRequest } from "@/server/errors";
import { databaseFilePath } from "@/server/db-factory";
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

function backupRoot() {
  return path.join(path.dirname(databaseFilePath()), "backups");
}

/** data/backups/<userId>/ — only ever the caller's own folder. */
function userBackupDir(userId: string) {
  if (!SAFE_NAME.test(userId)) throw badRequest("Invalid user id for a backup folder.");
  return path.join(backupRoot(), userId);
}

/** Write a backup of the user's own data to data/backups/<userId>/ before a destructive operation. */
export async function writeSafetyBackup(userId: string, reason: string): Promise<string> {
  if (!SAFE_NAME.test(reason)) throw badRequest("Invalid safety backup reason.");
  const dir = userBackupDir(userId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `safety-${reason}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(await createBackup(userId)));
  // Keep the 10 most recent safety backups of this user.
  const old = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith("safety-"))
    .sort()
    .reverse()
    .slice(10);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return path.relative(process.cwd(), file);
}

/** The user's own safety backups, newest first. */
export function listSafetyBackups(userId: string): { file: string; size: number }[] {
  const dir = userBackupDir(userId);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse()
    .map((f) => ({ file: f, size: fs.statSync(path.join(dir, f)).size }));
}

/** Delete all of a user's safety backups (used when the account is deleted). */
export function removeSafetyBackups(userId: string): void {
  fs.rmSync(userBackupDir(userId), { recursive: true, force: true });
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
