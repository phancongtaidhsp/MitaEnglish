import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/server/db";
import { SHARED_SCOPE } from "@/server/vocabulary/access";
import { BACKUP_FORMAT, chunk, type BackupRow, type BackupV2 } from "./format";

type Row = BackupRow;
type Db = PrismaClient | Prisma.TransactionClient;

function without(rows: object[], fields: string[]): Row[] {
  return rows.map((r) => {
    const out: Row = { ...(r as Row) };
    for (const f of fields) delete out[f];
    return out;
  });
}

/** The user's own data. Never includes accounts, sessions, system settings, shared content or user ids. */
export async function createBackup(userId: string, db: Db = prisma): Promise<BackupV2> {
  const owned = { userId };
  const privateEntry = { ownerId: userId };
  const ofPrivateSense = { sense: { vocabulary: privateEntry } };
  const [
    userProfile,
    setting,
    userCategoryPref,
    topic,
    tag,
    collection,
    vocabulary,
    pronunciation,
    vocabularySense,
    exampleSentence,
    synonym,
    antonym,
    collocation,
    wordFamily,
    usageNote,
    vocabularyTag,
    collectionItem,
    vocabularyProgress,
    flashcard,
    reviewLog,
    exercise,
    exerciseAttempt,
    learningSession,
    learningSessionItem,
    dailyProgress,
    grammarProgress,
    xpEvent,
    userAchievement,
    aIConversation,
    aIMessage,
    aIUsageLog,
    importJob,
    importJobItem,
  ] = await Promise.all([
    db.userProfile.findMany({ where: owned }),
    db.setting.findMany({ where: owned }),
    db.userCategoryPref.findMany({ where: owned }),
    db.topic.findMany({ where: { vocabularies: { some: privateEntry } } }),
    db.tag.findMany({ where: { items: { some: { vocabulary: privateEntry } } }, select: { id: true, name: true } }),
    db.collection.findMany({ where: owned }),
    db.vocabulary.findMany({ where: privateEntry, orderBy: { createdAt: "asc" } }),
    db.pronunciation.findMany({ where: { vocabulary: privateEntry } }),
    db.vocabularySense.findMany({ where: { vocabulary: privateEntry } }),
    db.exampleSentence.findMany({ where: ofPrivateSense }),
    db.synonym.findMany({ where: ofPrivateSense }),
    db.antonym.findMany({ where: ofPrivateSense }),
    db.collocation.findMany({ where: ofPrivateSense }),
    db.wordFamily.findMany({ where: { vocabulary: privateEntry } }),
    db.usageNote.findMany({ where: { vocabulary: privateEntry } }),
    db.vocabularyTag.findMany({ where: { vocabulary: privateEntry } }),
    db.collectionItem.findMany({ where: { collection: owned } }),
    db.vocabularyProgress.findMany({ where: owned }),
    db.flashcard.findMany({ where: owned }),
    db.reviewLog.findMany({ where: owned }),
    db.exercise.findMany({ where: owned }),
    db.exerciseAttempt.findMany({ where: owned }),
    db.learningSession.findMany({ where: owned }),
    db.learningSessionItem.findMany({ where: { session: owned } }),
    db.dailyProgress.findMany({ where: owned }),
    db.grammarProgress.findMany({ where: owned }),
    db.xpEvent.findMany({ where: owned }),
    db.userAchievement.findMany({ where: owned }),
    db.aIConversation.findMany({ where: owned }),
    db.aIMessage.findMany({ where: { conversation: owned } }),
    db.aIUsageLog.findMany({ where: owned }),
    db.importJob.findMany({ where: owned }),
    db.importJobItem.findMany({ where: { job: owned } }),
  ]);

  const privateIds = new Set(vocabulary.map((v) => v.id));
  // Shared entries referenced without a database foreign key (soft references).
  const softRefs = new Set<string>();
  const addRef = (id: unknown) => typeof id === "string" && !privateIds.has(id) && softRefs.add(id);
  for (const i of learningSessionItem) addRef(i.vocabularyId);
  for (const i of importJobItem) {
    addRef(i.existingVocabularyId);
    addRef(i.savedVocabularyId);
  }
  for (const c of aIConversation) if (Array.isArray(c.contextVocabularyIds)) c.contextVocabularyIds.forEach(addRef);
  const learnerRefs: Prisma.VocabularyWhereInput[] = [
    { progress: { some: owned } },
    { flashcards: { some: owned } },
    { reviewLogs: { some: owned } },
    { exercises: { some: owned } },
    { attempts: { some: owned } },
    { confusions: { some: owned } },
    { collections: { some: { collection: owned } } },
  ];
  const shared = await db.vocabulary.findMany({
    where: { ownerScope: SHARED_SCOPE, OR: [...learnerRefs, ...chunk([...softRefs]).map((ids) => ({ id: { in: ids } }))] },
    select: { id: true, normalizedKey: true, headword: true, senses: { select: { id: true, order: true }, orderBy: { order: "asc" } } },
    orderBy: { normalizedKey: "asc" },
  });

  const tables: Record<string, object[]> = {
    userProfile: without(userProfile, ["userId"]),
    setting: without(setting, ["userId"]),
    userCategoryPref: without(userCategoryPref, ["userId"]),
    topic,
    tag,
    collection: without(collection, ["userId"]),
    vocabulary: without(vocabulary, ["ownerId", "ownerScope"]),
    pronunciation,
    vocabularySense,
    exampleSentence,
    synonym,
    antonym,
    collocation,
    wordFamily,
    usageNote,
    vocabularyTag,
    collectionItem,
    vocabularyProgress: without(vocabularyProgress, ["userId"]),
    flashcard: without(flashcard, ["userId"]),
    reviewLog: without(reviewLog, ["userId"]),
    exercise: without(exercise, ["userId"]),
    exerciseAttempt: without(exerciseAttempt, ["userId"]),
    learningSession: without(learningSession, ["userId"]),
    learningSessionItem,
    dailyProgress: without(dailyProgress, ["userId"]),
    grammarProgress: without(grammarProgress, ["userId"]),
    xpEvent: without(xpEvent, ["userId"]),
    userAchievement: without(userAchievement, ["userId"]),
    aIConversation: without(aIConversation, ["userId"]),
    aIMessage,
    aIUsageLog: without(aIUsageLog, ["userId"]),
    importJob: without(importJob, ["userId"]),
    importJobItem,
  };
  return {
    format: BACKUP_FORMAT,
    schemaVersion: 2,
    appVersion: process.env.npm_package_version ?? "0.1.0",
    exportedAt: new Date().toISOString(),
    tables: JSON.parse(JSON.stringify(tables)) as Record<string, Row[]>,
    sharedVocabulary: shared,
  };
}
