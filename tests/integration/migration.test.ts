import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe as baseDescribe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/server/db-factory";

// These upgrade tests replay the SQLite migration history on SQLite files; PostgreSQL starts from
// its own baseline (prisma/postgres/migrations), so they do not apply to a PostgreSQL run.
const describe = process.env.INTEGRATION_DATABASE_URL ? baseDescribe.skip : baseDescribe;

/**
 * The multi-user migration moves every existing single-user row to the pre-created
 * "legacy-owner" admin. Migrations are applied straight from the SQL files so the test can
 * stop after the last single-user migration, insert a fixture, then apply the rest.
 */
const MIGRATIONS_DIR = path.resolve(__dirname, "../../prisma/migrations");
const LAST_SINGLE_USER_MIGRATION = "20261216024947_integrity_checks";

function migrationNames(): string[] {
  return fs
    .readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

function applyMigrations(file: string, names: string[]) {
  const sqlite = new Database(file);
  try {
    for (const name of names) sqlite.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, name, "migration.sql"), "utf8"));
  } finally {
    sqlite.close();
  }
}

function runSql(file: string, sql: string) {
  const sqlite = new Database(file);
  try {
    sqlite.exec(sql);
  } finally {
    sqlite.close();
  }
}

const T = "'2026-12-01T08:00:00.000+00:00'";

/** One learner's data, written against the single-user schema. */
const FIXTURE_SQL = `
INSERT INTO "UserProfile" ("id", "technicalInterests", "personalInterests", "preferredTopics", "updatedAt")
  VALUES (1, '[]', '[]', '[]', ${T});
INSERT INTO "Setting" ("key", "value", "updatedAt") VALUES ('app', '{"dailyNewWords":10}', ${T});
INSERT INTO "Setting" ("key", "value", "updatedAt") VALUES ('progress.refreshedDay', '"2026-12-01"', ${T});
INSERT INTO "RoadmapCategory" ("key", "name", "description", "target", "sortOrder") VALUES ('workplace', 'Workplace', 'd', 100, 1);
INSERT INTO "RoadmapCategory" ("key", "name", "description", "target", "priority", "sortOrder", "enabled")
  VALUES ('ielts', 'IELTS', 'd', 40, 5, 2, false);
INSERT INTO "Achievement" ("key", "name", "description", "icon", "sortOrder") VALUES ('first-review', 'First', 'd', 'star', 1);

INSERT INTO "Vocabulary" ("id", "headword", "normalizedKey", "lemma", "contentStatus", "completenessScore", "missingFields",
  "fieldProvenance", "isFavorite", "personalNotes", "sourceContext", "introducedAt", "updatedAt")
  VALUES ('v-fav', 'mitigate', 'mitigate', 'mitigate', 'READY', 100, '[]', '{}', true, 'my note', 'seen in standup', ${T}, ${T});
INSERT INTO "Vocabulary" ("id", "headword", "normalizedKey", "lemma", "contentStatus", "completenessScore", "missingFields",
  "fieldProvenance", "queuedAt", "knownAt", "updatedAt")
  VALUES ('v-known', 'leverage', 'leverage', 'leverage', 'READY', 100, '[]', '{}', ${T}, ${T}, ${T});
INSERT INTO "Vocabulary" ("id", "headword", "normalizedKey", "lemma", "contentStatus", "completenessScore", "missingFields",
  "fieldProvenance", "updatedAt")
  VALUES ('v-draft', 'serendipity', 'serendipity', 'serendipity', 'DRAFT', 50, '[]', '{}', ${T});

INSERT INTO "VocabularySense" ("id", "vocabularyId", "order", "partOfSpeech", "grammar", "meaningVi", "definitionEn")
  VALUES ('s-fav', 'v-fav', 0, 'verb', '{}', 'giảm nhẹ', 'to make less severe');
INSERT INTO "Tag" ("id", "name") VALUES ('t-1', 'risk');
INSERT INTO "VocabularyTag" ("vocabularyId", "tagId") VALUES ('v-fav', 't-1');
INSERT INTO "Collection" ("id", "name") VALUES ('c-1', 'Standup words');
INSERT INTO "CollectionItem" ("collectionId", "vocabularyId") VALUES ('c-1', 'v-fav');

INSERT INTO "VocabularyProgress" ("vocabularyId", "learningStatus", "weakReasons", "updatedAt") VALUES ('v-known', 'LEARNING', '[]', ${T});
INSERT INTO "VocabularyProgress" ("vocabularyId", "weakReasons", "updatedAt") VALUES ('v-draft', '[]', ${T});

INSERT INTO "Flashcard" ("id", "senseId", "vocabularyId", "kind", "due", "updatedAt") VALUES ('f-1', 's-fav', 'v-fav', 'RECOGNITION', ${T}, ${T});
INSERT INTO "ReviewLog" ("id", "cardId", "vocabularyId", "kind", "rating", "state", "due", "stability", "difficulty", "elapsedDays",
  "lastElapsedDays", "scheduledDays", "learningSteps", "reviewedAt", "clientRequestId", "previousCard", "dayKey")
  VALUES ('r-1', 'f-1', 'v-fav', 'RECOGNITION', 3, 0, ${T}, 1, 5, 0, 0, 1, 0, ${T}, 'req-1', '{}', '2026-12-01');
INSERT INTO "Exercise" ("id", "type", "vocabularyId", "payload") VALUES ('e-1', 'gap-fill', 'v-fav', '{}');
INSERT INTO "ExerciseAttempt" ("id", "exerciseType", "vocabularyId", "skill", "context", "prompt", "gradingMethod", "clientRequestId", "dayKey")
  VALUES ('a-1', 'gap-fill', 'v-fav', 'PRODUCTION', 'PRACTICE', '{}', 'EXACT', 'req-2', '2026-12-01');
INSERT INTO "LearningSession" ("id", "type", "dayKey", "title", "config", "updatedAt") VALUES ('ls-1', 'DAILY', '2026-12-01', 'Daily', '{}', ${T});
INSERT INTO "LearningSessionItem" ("id", "sessionId", "order", "step", "kind", "payload") VALUES ('li-1', 'ls-1', 0, 'NEW', 'INTRODUCE', '{}');
INSERT INTO "DailyProgress" ("dayKey", "reviews", "updatedAt") VALUES ('2026-12-01', 1, ${T});
INSERT INTO "XpEvent" ("id", "key", "amount", "reason", "dayKey") VALUES ('x-1', 'review:r-1', 10, 'review', '2026-12-01');
INSERT INTO "UserAchievement" ("achievementKey") VALUES ('first-review');
INSERT INTO "AIConversation" ("id", "title", "contextVocabularyIds", "updatedAt") VALUES ('ai-1', 'Tutor', '[]', ${T});
INSERT INTO "AIMessage" ("id", "conversationId", "role", "content") VALUES ('m-1', 'ai-1', 'user', 'hello');
INSERT INTO "AIUsageLog" ("id", "task", "provider", "model", "success") VALUES ('u-1', 'tutor', 'mock', 'mock', true);
INSERT INTO "AIResponseCache" ("key", "task", "model", "promptVersion", "response") VALUES ('k-1', 'tutor', 'mock', 'v1', '{}');
INSERT INTO "ImportJob" ("id", "kind", "title", "options", "updatedAt") VALUES ('ij-1', 'WORDS', 'Import', '{}', ${T});
INSERT INTO "ImportJobItem" ("id", "jobId", "order", "term", "updatedAt") VALUES ('ii-1', 'ij-1', 0, 'synergy', ${T});
`;

const fx = { favoriteWordId: "v-fav", knownWordId: "v-known", draftId: "v-draft" };

const TRIGGERS = [
  "Flashcard_state_insert_check",
  "Flashcard_state_update_check",
  "ReviewLog_rating_check",
  "Vocabulary_priority_check",
  "Vocabulary_priority_update_check",
  "Vocabulary_ready_insert_check",
  "Vocabulary_ready_update_check",
];

let tmpDir: string;
let db: PrismaClient;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vf-migration-"));
  const file = path.join(tmpDir, "existing.db");
  const names = migrationNames();
  const cut = names.indexOf(LAST_SINGLE_USER_MIGRATION) + 1;
  applyMigrations(file, names.slice(0, cut));
  runSql(file, FIXTURE_SQL);
  applyMigrations(file, names.slice(cut));
  db = createPrismaClient(`file:${file}`);
});

afterAll(async () => {
  await db?.$disconnect();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("multi-user migration on an existing single-user database", () => {
  it("assigns all existing learner rows to legacy-owner and keeps vocabulary shared", async () => {
    expect(await db.user.findUnique({ where: { id: "legacy-owner" } })).toMatchObject({
      email: "owner@vocabflow.invalid",
      role: "ADMIN",
      claimedAt: null,
      passwordHash: null,
      aiAccess: false,
      disabledAt: null,
      createdAt: expect.any(Date),
    });
    const tables = [
      "flashcard",
      "reviewLog",
      "learningSession",
      "xpEvent",
      "dailyProgress",
      "vocabularyProgress",
      "setting",
      "collection",
      "aIConversation",
      "importJob",
      "exerciseAttempt",
      "userAchievement",
      "userProfile",
      "exercise",
      "aIUsageLog",
      "aIResponseCache",
    ] as const;
    const delegates = db as unknown as Record<string, { count: (args?: object) => Promise<number> }>;
    for (const t of tables) {
      expect(await delegates[t]!.count(), `${t} kept its rows`).toBeGreaterThan(0);
      expect(await delegates[t]!.count({ where: { NOT: { userId: "legacy-owner" } } }), `${t} owned by legacy-owner`).toBe(0);
    }
    expect(await db.vocabulary.count()).toBe(3);
    expect(await db.vocabulary.count({ where: { ownerScope: "shared", ownerId: null } })).toBe(await db.vocabulary.count());
    expect(await db.tag.findUnique({ where: { ownerScope_name: { ownerScope: "shared", name: "risk" } } })).not.toBeNull();
  });

  it("keeps child rows and composite keys addressable", async () => {
    expect(await db.setting.findUnique({ where: { userId_key: { userId: "legacy-owner", key: "app" } } })).toMatchObject({
      value: { dailyNewWords: 10 },
    });
    expect(await db.dailyProgress.findUnique({ where: { userId_dayKey: { userId: "legacy-owner", dayKey: "2026-12-01" } } })).toMatchObject(
      {
        reviews: 1,
      },
    );
    expect(
      await db.userAchievement.findUnique({
        where: { userId_achievementKey: { userId: "legacy-owner", achievementKey: "first-review" } },
      }),
    ).not.toBeNull();
    expect(
      await db.flashcard.findUnique({
        where: { userId_senseId_kind: { userId: "legacy-owner", senseId: "s-fav", kind: "RECOGNITION" } },
      }),
    ).not.toBeNull();
    expect(
      await db.reviewLog.findUnique({ where: { userId_clientRequestId: { userId: "legacy-owner", clientRequestId: "req-1" } } }),
    ).not.toBeNull();
    expect(
      await db.exerciseAttempt.findUnique({ where: { userId_clientRequestId: { userId: "legacy-owner", clientRequestId: "req-2" } } }),
    ).not.toBeNull();
    expect(await db.xpEvent.findUnique({ where: { userId_key: { userId: "legacy-owner", key: "review:r-1" } } })).not.toBeNull();
    expect(
      await db.vocabulary.findUnique({ where: { ownerScope_normalizedKey: { ownerScope: "shared", normalizedKey: "mitigate" } } }),
    ).toMatchObject({ id: "v-fav" });
    expect(await db.collection.findUnique({ where: { userId_name: { userId: "legacy-owner", name: "Standup words" } } })).not.toBeNull();
    // Rebuilding Vocabulary must not cascade into its content rows.
    expect(await db.vocabularySense.count()).toBe(1);
    expect(await db.collectionItem.count()).toBe(1);
    expect(await db.vocabularyTag.count()).toBe(1);
    expect(await db.learningSessionItem.count()).toBe(1);
    expect(await db.aIMessage.count()).toBe(1);
    expect(await db.importJobItem.count()).toBe(1);
    expect(await db.userProfile.findUnique({ where: { userId: "legacy-owner" } })).toMatchObject({ displayName: "Learner" });
    const fkProblems = await db.$queryRawUnsafe<unknown[]>(`PRAGMA foreign_key_check`);
    expect(fkProblems).toEqual([]);
  });

  it("moves the owner's roadmap preferences into UserCategoryPref and keeps the catalog", async () => {
    const prefs = await db.userCategoryPref.findMany({ where: { userId: "legacy-owner" }, orderBy: { categoryKey: "asc" } });
    expect(prefs.map(({ categoryKey, enabled, priority, target }) => ({ categoryKey, enabled, priority, target }))).toEqual([
      { categoryKey: "ielts", enabled: false, priority: 5, target: 40 },
      { categoryKey: "workplace", enabled: true, priority: 3, target: 100 },
    ]);
    expect(await db.roadmapCategory.findUnique({ where: { key: "ielts" } })).toMatchObject({ enabled: false, priority: 5, target: 40 });
  });

  it("moves per-learner vocabulary fields into VocabularyProgress", async () => {
    const p = await db.vocabularyProgress.findUnique({
      where: { userId_vocabularyId: { userId: "legacy-owner", vocabularyId: fx.favoriteWordId } },
    });
    expect(p).toMatchObject({
      isFavorite: true,
      personalNotes: "my note",
      sourceContext: "seen in standup",
      introducedAt: expect.any(Date),
      queuedAt: null,
      knownAt: null,
      hiddenAt: null,
      learningStatus: "NEW",
    });
    const known = await db.vocabularyProgress.findUnique({
      where: { userId_vocabularyId: { userId: "legacy-owner", vocabularyId: fx.knownWordId } },
    });
    expect(known).toMatchObject({
      learningStatus: "LEARNING",
      queuedAt: expect.any(Date),
      knownAt: expect.any(Date),
      isFavorite: false,
      personalNotes: null,
    });
    expect(await db.vocabularyProgress.count()).toBe(3);
  });

  it("re-creates every integrity trigger", async () => {
    await expect(
      db.$executeRawUnsafe(`UPDATE "Vocabulary" SET "contentStatus"='READY', "completenessScore"=50 WHERE id='${fx.draftId}'`),
    ).rejects.toThrow();
    await expect(
      db.$executeRawUnsafe(
        `INSERT INTO "ReviewLog" ("id", "userId", "cardId", "vocabularyId", "kind", "rating", "state", "due", "stability", "difficulty",
          "elapsedDays", "lastElapsedDays", "scheduledDays", "learningSteps", "reviewedAt", "clientRequestId", "previousCard", "dayKey")
         VALUES ('r-bad', 'legacy-owner', 'f-1', 'v-fav', 'RECOGNITION', 7, 0, ${T}, 1, 5, 0, 0, 1, 0, ${T}, 'req-bad', '{}', '2026-12-01')`,
      ),
    ).rejects.toThrow();
    await expect(db.$executeRawUnsafe(`UPDATE "Flashcard" SET "state"=9 WHERE id='f-1'`)).rejects.toThrow();
    await expect(db.$executeRawUnsafe(`UPDATE "Vocabulary" SET "priority"=9 WHERE id='${fx.draftId}'`)).rejects.toThrow();
    const names = await db.$queryRawUnsafe<{ name: string }[]>(`SELECT name FROM sqlite_master WHERE type='trigger'`);
    expect(names.map((n) => n.name).sort()).toEqual(TRIGGERS);
  });
});

describe("multi-user migration on an empty database", () => {
  let emptyDb: PrismaClient;

  beforeAll(() => {
    const file = path.join(tmpDir, "empty.db");
    applyMigrations(file, migrationNames());
    emptyDb = createPrismaClient(`file:${file}`);
  });

  afterAll(async () => {
    await emptyDb?.$disconnect();
  });

  it("creates legacy-owner on an empty database too", async () => {
    expect(await emptyDb.user.findUnique({ where: { id: "legacy-owner" } })).toMatchObject({
      email: "owner@vocabflow.invalid",
      role: "ADMIN",
      claimedAt: null,
      passwordHash: null,
    });
    expect(await emptyDb.user.count()).toBe(1);
    expect(await emptyDb.vocabularyProgress.count()).toBe(0);
    const names = await emptyDb.$queryRawUnsafe<{ name: string }[]>(`SELECT name FROM sqlite_master WHERE type='trigger'`);
    expect(names.map((n) => n.name).sort()).toEqual(TRIGGERS);
  });
});

describe("seeding after the multi-user migration", () => {
  it("writes only shared library content and reference data, no learner rows", async () => {
    const { prisma } = await import("@/server/db");
    const { seedTestData } = await import("./helpers");
    await seedTestData(5);
    expect(await prisma.vocabulary.count()).toBe(5);
    expect(await prisma.vocabulary.count({ where: { ownerScope: "shared", ownerId: null } })).toBe(5);
    expect(await prisma.tag.count({ where: { NOT: { ownerScope: "shared" } } })).toBe(0);
    expect(await prisma.vocabularyProgress.count()).toBe(0);
    expect(await prisma.userProfile.count()).toBe(0);
    expect(await prisma.flashcard.count()).toBe(0);
  });
});
