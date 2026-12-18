-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "ContentStatus" AS ENUM ('DRAFT', 'INCOMPLETE', 'READY', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "VocabType" AS ENUM ('WORD', 'PHRASE', 'COLLOCATION', 'PHRASAL_VERB', 'IDIOM', 'EXPRESSION');

-- CreateEnum
CREATE TYPE "ContentSource" AS ENUM ('SEED', 'MANUAL', 'AI', 'IMPORT');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('UNREVIEWED', 'AI_REVIEWED', 'HUMAN_VERIFIED');

-- CreateEnum
CREATE TYPE "Accent" AS ENUM ('UK', 'US');

-- CreateEnum
CREATE TYPE "ExampleKind" AS ENUM ('WORKPLACE', 'IELTS_SPEAKING', 'IELTS_WRITING', 'DAILY', 'GENERAL');

-- CreateEnum
CREATE TYPE "UsageNoteKind" AS ENUM ('GRAMMAR_PATTERN', 'COMMON_MISTAKE', 'CONFUSED_WITH', 'USAGE_NOTE', 'RELATED_WORD');

-- CreateEnum
CREATE TYPE "CardKind" AS ENUM ('RECOGNITION', 'PRODUCTION');

-- CreateEnum
CREATE TYPE "LearningStatus" AS ENUM ('NEW', 'LEARNING', 'FAMILIAR', 'ACTIVE', 'MASTERED');

-- CreateEnum
CREATE TYPE "SessionType" AS ENUM ('DAILY', 'REVIEW', 'PRACTICE', 'WEAK', 'TOPIC', 'PLACEMENT');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('ACTIVE', 'PAUSED', 'COMPLETED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "SessionItemStatus" AS ENUM ('PENDING', 'DONE', 'SKIPPED');

-- CreateEnum
CREATE TYPE "ImportJobStatus" AS ENUM ('PENDING', 'RUNNING', 'PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ImportItemStatus" AS ENUM ('PENDING', 'PROCESSING', 'GENERATED', 'FAILED', 'SAVED', 'REJECTED', 'EXISTS_SHARED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" TIMESTAMP(3),
    "name" TEXT,
    "image" TEXT,
    "passwordHash" TEXT,
    "role" TEXT NOT NULL DEFAULT 'USER',
    "aiAccess" BOOLEAN NOT NULL DEFAULT false,
    "disabledAt" TIMESTAMP(3),
    "claimedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastLoginAt" TIMESTAMP(3),

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OAuthAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OAuthAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userAgent" TEXT,

    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "UserProfile" (
    "userId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL DEFAULT 'Learner',
    "nativeLanguage" TEXT NOT NULL DEFAULT 'Vietnamese',
    "targetLanguage" TEXT NOT NULL DEFAULT 'English',
    "currentLevel" TEXT NOT NULL DEFAULT 'B1-B2',
    "targetLevel" TEXT NOT NULL DEFAULT 'C1',
    "ieltsSpeakingGoal" TEXT NOT NULL DEFAULT '6.5-7.5',
    "ieltsWritingGoal" TEXT NOT NULL DEFAULT '6.5-7.5',
    "profession" TEXT NOT NULL DEFAULT 'Software Engineer',
    "experienceYears" INTEGER NOT NULL DEFAULT 5,
    "specialization" TEXT NOT NULL DEFAULT 'Backend Engineering',
    "location" TEXT NOT NULL DEFAULT 'Da Nang, Vietnam',
    "workEnvironment" TEXT NOT NULL DEFAULT 'International technology company',
    "technicalInterests" JSONB NOT NULL,
    "personalInterests" JSONB NOT NULL,
    "preferredTopics" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserProfile_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "Setting" (
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("userId","key")
);

-- CreateTable
CREATE TABLE "UserCategoryPref" (
    "userId" TEXT NOT NULL,
    "categoryKey" TEXT NOT NULL,
    "enabled" BOOLEAN,
    "priority" INTEGER,
    "target" INTEGER,

    CONSTRAINT "UserCategoryPref_pkey" PRIMARY KEY ("userId","categoryKey")
);

-- CreateTable
CREATE TABLE "RoadmapCategory" (
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "target" INTEGER NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 3,
    "sortOrder" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "RoadmapCategory_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "Topic" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "categoryKey" TEXT,

    CONSTRAINT "Topic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Vocabulary" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT,
    "ownerScope" TEXT NOT NULL DEFAULT 'shared',
    "headword" TEXT NOT NULL,
    "normalizedKey" TEXT NOT NULL,
    "lemma" TEXT NOT NULL,
    "type" "VocabType" NOT NULL DEFAULT 'WORD',
    "cefr" TEXT,
    "cefrEstimated" BOOLEAN NOT NULL DEFAULT true,
    "categoryKey" TEXT,
    "topicId" TEXT,
    "subtopic" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 3,
    "formality" TEXT,
    "registerNote" TEXT,
    "ukUsNote" TEXT,
    "mnemonic" TEXT,
    "contentStatus" "ContentStatus" NOT NULL DEFAULT 'DRAFT',
    "keepAsDraft" BOOLEAN NOT NULL DEFAULT false,
    "completenessScore" INTEGER NOT NULL DEFAULT 0,
    "missingFields" JSONB NOT NULL,
    "contentSource" "ContentSource" NOT NULL DEFAULT 'MANUAL',
    "verification" "VerificationStatus" NOT NULL DEFAULT 'UNREVIEWED',
    "fieldProvenance" JSONB NOT NULL,
    "aiModel" TEXT,
    "promptVersion" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Vocabulary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pronunciation" (
    "id" TEXT NOT NULL,
    "vocabularyId" TEXT NOT NULL,
    "accent" "Accent" NOT NULL,
    "ipa" TEXT NOT NULL,

    CONSTRAINT "Pronunciation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VocabularySense" (
    "id" TEXT NOT NULL,
    "vocabularyId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "partOfSpeech" TEXT NOT NULL,
    "grammar" JSONB NOT NULL,
    "meaningVi" TEXT NOT NULL,
    "definitionEn" TEXT NOT NULL,
    "senseNoteVi" TEXT,
    "synonymException" TEXT,
    "collocationException" TEXT,

    CONSTRAINT "VocabularySense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExampleSentence" (
    "id" TEXT NOT NULL,
    "senseId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "kind" "ExampleKind" NOT NULL,
    "context" TEXT,
    "en" TEXT NOT NULL,
    "vi" TEXT NOT NULL,
    "highlights" JSONB NOT NULL,
    "source" "ContentSource" NOT NULL DEFAULT 'MANUAL',

    CONSTRAINT "ExampleSentence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Synonym" (
    "id" TEXT NOT NULL,
    "senseId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "word" TEXT NOT NULL,
    "meaningVi" TEXT NOT NULL,
    "partOfSpeech" TEXT,
    "note" TEXT NOT NULL,
    "example" TEXT NOT NULL,
    "source" "ContentSource" NOT NULL DEFAULT 'MANUAL',

    CONSTRAINT "Synonym_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Antonym" (
    "id" TEXT NOT NULL,
    "senseId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "word" TEXT NOT NULL,
    "meaningVi" TEXT NOT NULL,
    "note" TEXT,

    CONSTRAINT "Antonym_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Collocation" (
    "id" TEXT NOT NULL,
    "senseId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "phrase" TEXT NOT NULL,
    "meaningVi" TEXT NOT NULL,
    "example" TEXT NOT NULL,
    "exampleVi" TEXT NOT NULL,
    "highlights" JSONB NOT NULL,
    "source" "ContentSource" NOT NULL DEFAULT 'MANUAL',

    CONSTRAINT "Collocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WordFamily" (
    "id" TEXT NOT NULL,
    "vocabularyId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "word" TEXT NOT NULL,
    "partOfSpeech" TEXT NOT NULL,
    "meaningVi" TEXT,

    CONSTRAINT "WordFamily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UsageNote" (
    "id" TEXT NOT NULL,
    "vocabularyId" TEXT NOT NULL,
    "kind" "UsageNoteKind" NOT NULL,
    "order" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "value" TEXT,
    "explanation" TEXT,

    CONSTRAINT "UsageNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tag" (
    "id" TEXT NOT NULL,
    "ownerScope" TEXT NOT NULL DEFAULT 'shared',
    "name" TEXT NOT NULL,

    CONSTRAINT "Tag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VocabularyTag" (
    "vocabularyId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,

    CONSTRAINT "VocabularyTag_pkey" PRIMARY KEY ("vocabularyId","tagId")
);

-- CreateTable
CREATE TABLE "Collection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Collection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CollectionItem" (
    "collectionId" TEXT NOT NULL,
    "vocabularyId" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CollectionItem_pkey" PRIMARY KEY ("collectionId","vocabularyId")
);

-- CreateTable
CREATE TABLE "Flashcard" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "senseId" TEXT NOT NULL,
    "vocabularyId" TEXT NOT NULL,
    "kind" "CardKind" NOT NULL,
    "due" TIMESTAMP(3) NOT NULL,
    "stability" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "difficulty" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "elapsedDays" INTEGER NOT NULL DEFAULT 0,
    "scheduledDays" INTEGER NOT NULL DEFAULT 0,
    "learningSteps" INTEGER NOT NULL DEFAULT 0,
    "reps" INTEGER NOT NULL DEFAULT 0,
    "lapses" INTEGER NOT NULL DEFAULT 0,
    "state" INTEGER NOT NULL DEFAULT 0,
    "lastReview" TIMESTAMP(3),
    "isLeech" BOOLEAN NOT NULL DEFAULT false,
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Flashcard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "vocabularyId" TEXT NOT NULL,
    "kind" "CardKind" NOT NULL,
    "rating" INTEGER NOT NULL,
    "state" INTEGER NOT NULL,
    "due" TIMESTAMP(3) NOT NULL,
    "stability" DOUBLE PRECISION NOT NULL,
    "difficulty" DOUBLE PRECISION NOT NULL,
    "elapsedDays" INTEGER NOT NULL,
    "lastElapsedDays" INTEGER NOT NULL,
    "scheduledDays" INTEGER NOT NULL,
    "learningSteps" INTEGER NOT NULL,
    "reviewedAt" TIMESTAMP(3) NOT NULL,
    "intervalDays" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "durationMs" INTEGER,
    "variant" TEXT,
    "sessionId" TEXT,
    "clientRequestId" TEXT NOT NULL,
    "previousCard" JSONB NOT NULL,
    "dayKey" TEXT NOT NULL,

    CONSTRAINT "ReviewLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Exercise" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "type" TEXT NOT NULL,
    "vocabularyId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'AI',
    "payload" JSONB NOT NULL,
    "promptVersion" TEXT,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Exercise_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExerciseAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "exerciseType" TEXT NOT NULL,
    "exerciseId" TEXT,
    "vocabularyId" TEXT,
    "senseId" TEXT,
    "skill" TEXT NOT NULL,
    "context" TEXT NOT NULL,
    "sessionId" TEXT,
    "sessionItemId" TEXT,
    "prompt" JSONB NOT NULL,
    "userAnswer" TEXT,
    "expectedAnswer" TEXT,
    "isCorrect" BOOLEAN,
    "score" INTEGER,
    "gradingMethod" TEXT NOT NULL,
    "typoDetected" BOOLEAN NOT NULL DEFAULT false,
    "hintUsed" BOOLEAN NOT NULL DEFAULT false,
    "responseMs" INTEGER,
    "feedback" JSONB,
    "confusedWithId" TEXT,
    "clientRequestId" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExerciseAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VocabularyProgress" (
    "userId" TEXT NOT NULL,
    "vocabularyId" TEXT NOT NULL,
    "isFavorite" BOOLEAN NOT NULL DEFAULT false,
    "personalNotes" TEXT,
    "sourceContext" TEXT,
    "queuedAt" TIMESTAMP(3),
    "introducedAt" TIMESTAMP(3),
    "knownAt" TIMESTAMP(3),
    "hiddenAt" TIMESTAMP(3),
    "learningStatus" "LearningStatus" NOT NULL DEFAULT 'NEW',
    "isWeak" BOOLEAN NOT NULL DEFAULT false,
    "weakScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "weakReasons" JSONB NOT NULL,
    "recognitionAccuracy" DOUBLE PRECISION,
    "productionAccuracy" DOUBLE PRECISION,
    "recognitionReviews" INTEGER NOT NULL DEFAULT 0,
    "productionReviews" INTEGER NOT NULL DEFAULT 0,
    "productionSuccessDays" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "correctAttempts" INTEGER NOT NULL DEFAULT 0,
    "lapses" INTEGER NOT NULL DEFAULT 0,
    "hintRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "medianResponseMs" INTEGER,
    "retrievability" DOUBLE PRECISION,
    "stability" DOUBLE PRECISION,
    "difficulty" DOUBLE PRECISION,
    "nextDueAt" TIMESTAMP(3),
    "lastReviewedAt" TIMESTAMP(3),
    "weakSince" TIMESTAMP(3),
    "recoveredAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VocabularyProgress_pkey" PRIMARY KEY ("userId","vocabularyId")
);

-- CreateTable
CREATE TABLE "LearningSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "SessionType" NOT NULL,
    "status" "SessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "dayKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "currentIndex" INTEGER NOT NULL DEFAULT 0,
    "activeMs" INTEGER NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pausedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "summary" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LearningSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LearningSessionItem" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "step" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "vocabularyId" TEXT,
    "cardId" TEXT,
    "exerciseType" TEXT,
    "payload" JSONB NOT NULL,
    "optional" BOOLEAN NOT NULL DEFAULT false,
    "status" "SessionItemStatus" NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "LearningSessionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyProgress" (
    "userId" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "newWords" INTEGER NOT NULL DEFAULT 0,
    "reviews" INTEGER NOT NULL DEFAULT 0,
    "correctReviews" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "correctAttempts" INTEGER NOT NULL DEFAULT 0,
    "productionSuccesses" INTEGER NOT NULL DEFAULT 0,
    "studyMs" INTEGER NOT NULL DEFAULT 0,
    "xp" INTEGER NOT NULL DEFAULT 0,
    "sessionsCompleted" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyProgress_pkey" PRIMARY KEY ("userId","dayKey")
);

-- CreateTable
CREATE TABLE "XpEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "XpEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Achievement" (
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "icon" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,

    CONSTRAINT "Achievement_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "UserAchievement" (
    "userId" TEXT NOT NULL,
    "achievementKey" TEXT NOT NULL,
    "unlockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserAchievement_pkey" PRIMARY KEY ("userId","achievementKey")
);

-- CreateTable
CREATE TABLE "AIConversation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "contextVocabularyIds" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AIConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AIMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "task" TEXT,
    "structured" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AIMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AIResponseCache" (
    "key" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "task" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "response" JSONB NOT NULL,
    "hitCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastHitAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "AIResponseCache_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AIUsageLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "task" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION,
    "cached" BOOLEAN NOT NULL DEFAULT false,
    "success" BOOLEAN NOT NULL,
    "errorCode" TEXT,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AIUsageLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" "ImportJobStatus" NOT NULL DEFAULT 'PENDING',
    "title" TEXT NOT NULL,
    "sourceText" TEXT,
    "options" JSONB NOT NULL,
    "total" INTEGER NOT NULL DEFAULT 0,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportJobItem" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "term" TEXT NOT NULL,
    "sourceContext" TEXT,
    "status" "ImportItemStatus" NOT NULL DEFAULT 'PENDING',
    "payload" JSONB,
    "existingVocabularyId" TEXT,
    "savedVocabularyId" TEXT,
    "error" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportJobItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SafetyBackup" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "size" INTEGER NOT NULL,
    "payload" TEXT NOT NULL,

    CONSTRAINT "SafetyBackup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthAttempt" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "OAuthAccount_userId_idx" ON "OAuthAccount"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "OAuthAccount_provider_providerAccountId_key" ON "OAuthAccount"("provider", "providerAccountId");

-- CreateIndex
CREATE INDEX "AuthSession_userId_idx" ON "AuthSession"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Topic_name_key" ON "Topic"("name");

-- CreateIndex
CREATE INDEX "Vocabulary_ownerId_idx" ON "Vocabulary"("ownerId");

-- CreateIndex
CREATE INDEX "Vocabulary_contentStatus_idx" ON "Vocabulary"("contentStatus");

-- CreateIndex
CREATE INDEX "Vocabulary_categoryKey_idx" ON "Vocabulary"("categoryKey");

-- CreateIndex
CREATE INDEX "Vocabulary_cefr_idx" ON "Vocabulary"("cefr");

-- CreateIndex
CREATE INDEX "Vocabulary_createdAt_idx" ON "Vocabulary"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Vocabulary_ownerScope_normalizedKey_key" ON "Vocabulary"("ownerScope", "normalizedKey");

-- CreateIndex
CREATE UNIQUE INDEX "Pronunciation_vocabularyId_accent_key" ON "Pronunciation"("vocabularyId", "accent");

-- CreateIndex
CREATE UNIQUE INDEX "VocabularySense_vocabularyId_order_key" ON "VocabularySense"("vocabularyId", "order");

-- CreateIndex
CREATE INDEX "ExampleSentence_senseId_idx" ON "ExampleSentence"("senseId");

-- CreateIndex
CREATE INDEX "ExampleSentence_kind_idx" ON "ExampleSentence"("kind");

-- CreateIndex
CREATE INDEX "Synonym_senseId_idx" ON "Synonym"("senseId");

-- CreateIndex
CREATE INDEX "Antonym_senseId_idx" ON "Antonym"("senseId");

-- CreateIndex
CREATE INDEX "Collocation_senseId_idx" ON "Collocation"("senseId");

-- CreateIndex
CREATE INDEX "WordFamily_vocabularyId_idx" ON "WordFamily"("vocabularyId");

-- CreateIndex
CREATE INDEX "UsageNote_vocabularyId_kind_idx" ON "UsageNote"("vocabularyId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "Tag_ownerScope_name_key" ON "Tag"("ownerScope", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Collection_userId_name_key" ON "Collection"("userId", "name");

-- CreateIndex
CREATE INDEX "Flashcard_userId_due_idx" ON "Flashcard"("userId", "due");

-- CreateIndex
CREATE INDEX "Flashcard_due_idx" ON "Flashcard"("due");

-- CreateIndex
CREATE INDEX "Flashcard_vocabularyId_idx" ON "Flashcard"("vocabularyId");

-- CreateIndex
CREATE INDEX "Flashcard_state_idx" ON "Flashcard"("state");

-- CreateIndex
CREATE UNIQUE INDEX "Flashcard_userId_senseId_kind_key" ON "Flashcard"("userId", "senseId", "kind");

-- CreateIndex
CREATE INDEX "ReviewLog_userId_reviewedAt_idx" ON "ReviewLog"("userId", "reviewedAt");

-- CreateIndex
CREATE INDEX "ReviewLog_reviewedAt_idx" ON "ReviewLog"("reviewedAt");

-- CreateIndex
CREATE INDEX "ReviewLog_cardId_idx" ON "ReviewLog"("cardId");

-- CreateIndex
CREATE INDEX "ReviewLog_vocabularyId_idx" ON "ReviewLog"("vocabularyId");

-- CreateIndex
CREATE INDEX "ReviewLog_dayKey_idx" ON "ReviewLog"("dayKey");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewLog_userId_clientRequestId_key" ON "ReviewLog"("userId", "clientRequestId");

-- CreateIndex
CREATE INDEX "Exercise_userId_idx" ON "Exercise"("userId");

-- CreateIndex
CREATE INDEX "Exercise_type_idx" ON "Exercise"("type");

-- CreateIndex
CREATE INDEX "Exercise_vocabularyId_idx" ON "Exercise"("vocabularyId");

-- CreateIndex
CREATE INDEX "ExerciseAttempt_userId_createdAt_idx" ON "ExerciseAttempt"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ExerciseAttempt_vocabularyId_idx" ON "ExerciseAttempt"("vocabularyId");

-- CreateIndex
CREATE INDEX "ExerciseAttempt_createdAt_idx" ON "ExerciseAttempt"("createdAt");

-- CreateIndex
CREATE INDEX "ExerciseAttempt_dayKey_idx" ON "ExerciseAttempt"("dayKey");

-- CreateIndex
CREATE INDEX "ExerciseAttempt_exerciseType_idx" ON "ExerciseAttempt"("exerciseType");

-- CreateIndex
CREATE UNIQUE INDEX "ExerciseAttempt_userId_clientRequestId_key" ON "ExerciseAttempt"("userId", "clientRequestId");

-- CreateIndex
CREATE INDEX "VocabularyProgress_vocabularyId_idx" ON "VocabularyProgress"("vocabularyId");

-- CreateIndex
CREATE INDEX "VocabularyProgress_userId_learningStatus_idx" ON "VocabularyProgress"("userId", "learningStatus");

-- CreateIndex
CREATE INDEX "VocabularyProgress_userId_isWeak_idx" ON "VocabularyProgress"("userId", "isWeak");

-- CreateIndex
CREATE INDEX "VocabularyProgress_userId_isFavorite_idx" ON "VocabularyProgress"("userId", "isFavorite");

-- CreateIndex
CREATE INDEX "LearningSession_userId_status_idx" ON "LearningSession"("userId", "status");

-- CreateIndex
CREATE INDEX "LearningSession_status_idx" ON "LearningSession"("status");

-- CreateIndex
CREATE INDEX "LearningSession_dayKey_idx" ON "LearningSession"("dayKey");

-- CreateIndex
CREATE INDEX "LearningSessionItem_sessionId_status_idx" ON "LearningSessionItem"("sessionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LearningSessionItem_sessionId_order_key" ON "LearningSessionItem"("sessionId", "order");

-- CreateIndex
CREATE INDEX "XpEvent_userId_dayKey_idx" ON "XpEvent"("userId", "dayKey");

-- CreateIndex
CREATE INDEX "XpEvent_dayKey_idx" ON "XpEvent"("dayKey");

-- CreateIndex
CREATE UNIQUE INDEX "XpEvent_userId_key_key" ON "XpEvent"("userId", "key");

-- CreateIndex
CREATE INDEX "AIConversation_userId_updatedAt_idx" ON "AIConversation"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "AIMessage_conversationId_createdAt_idx" ON "AIMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "AIResponseCache_userId_idx" ON "AIResponseCache"("userId");

-- CreateIndex
CREATE INDEX "AIResponseCache_task_idx" ON "AIResponseCache"("task");

-- CreateIndex
CREATE INDEX "AIUsageLog_userId_idx" ON "AIUsageLog"("userId");

-- CreateIndex
CREATE INDEX "AIUsageLog_createdAt_idx" ON "AIUsageLog"("createdAt");

-- CreateIndex
CREATE INDEX "ImportJob_userId_idx" ON "ImportJob"("userId");

-- CreateIndex
CREATE INDEX "ImportJobItem_jobId_status_idx" ON "ImportJobItem"("jobId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ImportJobItem_jobId_order_key" ON "ImportJobItem"("jobId", "order");

-- CreateIndex
CREATE INDEX "SafetyBackup_userId_createdAt_idx" ON "SafetyBackup"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "EmailToken_userId_purpose_idx" ON "EmailToken"("userId", "purpose");

-- CreateIndex
CREATE INDEX "EmailToken_expiresAt_idx" ON "EmailToken"("expiresAt");

-- CreateIndex
CREATE INDEX "AuthAttempt_kind_key_createdAt_idx" ON "AuthAttempt"("kind", "key", "createdAt");

-- CreateIndex
CREATE INDEX "AuthAttempt_createdAt_idx" ON "AuthAttempt"("createdAt");

-- AddForeignKey
ALTER TABLE "OAuthAccount" ADD CONSTRAINT "OAuthAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserProfile" ADD CONSTRAINT "UserProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Setting" ADD CONSTRAINT "Setting_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserCategoryPref" ADD CONSTRAINT "UserCategoryPref_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserCategoryPref" ADD CONSTRAINT "UserCategoryPref_categoryKey_fkey" FOREIGN KEY ("categoryKey") REFERENCES "RoadmapCategory"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Topic" ADD CONSTRAINT "Topic_categoryKey_fkey" FOREIGN KEY ("categoryKey") REFERENCES "RoadmapCategory"("key") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vocabulary" ADD CONSTRAINT "Vocabulary_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vocabulary" ADD CONSTRAINT "Vocabulary_categoryKey_fkey" FOREIGN KEY ("categoryKey") REFERENCES "RoadmapCategory"("key") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vocabulary" ADD CONSTRAINT "Vocabulary_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pronunciation" ADD CONSTRAINT "Pronunciation_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VocabularySense" ADD CONSTRAINT "VocabularySense_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExampleSentence" ADD CONSTRAINT "ExampleSentence_senseId_fkey" FOREIGN KEY ("senseId") REFERENCES "VocabularySense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Synonym" ADD CONSTRAINT "Synonym_senseId_fkey" FOREIGN KEY ("senseId") REFERENCES "VocabularySense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Antonym" ADD CONSTRAINT "Antonym_senseId_fkey" FOREIGN KEY ("senseId") REFERENCES "VocabularySense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Collocation" ADD CONSTRAINT "Collocation_senseId_fkey" FOREIGN KEY ("senseId") REFERENCES "VocabularySense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WordFamily" ADD CONSTRAINT "WordFamily_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageNote" ADD CONSTRAINT "UsageNote_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VocabularyTag" ADD CONSTRAINT "VocabularyTag_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VocabularyTag" ADD CONSTRAINT "VocabularyTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Collection" ADD CONSTRAINT "Collection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CollectionItem" ADD CONSTRAINT "CollectionItem_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CollectionItem" ADD CONSTRAINT "CollectionItem_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Flashcard" ADD CONSTRAINT "Flashcard_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Flashcard" ADD CONSTRAINT "Flashcard_senseId_fkey" FOREIGN KEY ("senseId") REFERENCES "VocabularySense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Flashcard" ADD CONSTRAINT "Flashcard_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewLog" ADD CONSTRAINT "ReviewLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewLog" ADD CONSTRAINT "ReviewLog_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Flashcard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewLog" ADD CONSTRAINT "ReviewLog_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Exercise" ADD CONSTRAINT "Exercise_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Exercise" ADD CONSTRAINT "Exercise_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExerciseAttempt" ADD CONSTRAINT "ExerciseAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExerciseAttempt" ADD CONSTRAINT "ExerciseAttempt_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExerciseAttempt" ADD CONSTRAINT "ExerciseAttempt_confusedWithId_fkey" FOREIGN KEY ("confusedWithId") REFERENCES "Vocabulary"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VocabularyProgress" ADD CONSTRAINT "VocabularyProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VocabularyProgress" ADD CONSTRAINT "VocabularyProgress_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningSession" ADD CONSTRAINT "LearningSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearningSessionItem" ADD CONSTRAINT "LearningSessionItem_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LearningSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyProgress" ADD CONSTRAINT "DailyProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "XpEvent" ADD CONSTRAINT "XpEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserAchievement" ADD CONSTRAINT "UserAchievement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserAchievement" ADD CONSTRAINT "UserAchievement_achievementKey_fkey" FOREIGN KEY ("achievementKey") REFERENCES "Achievement"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIConversation" ADD CONSTRAINT "AIConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIMessage" ADD CONSTRAINT "AIMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AIConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIResponseCache" ADD CONSTRAINT "AIResponseCache_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIUsageLog" ADD CONSTRAINT "AIUsageLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportJob" ADD CONSTRAINT "ImportJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportJobItem" ADD CONSTRAINT "ImportJobItem_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "ImportJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SafetyBackup" ADD CONSTRAINT "SafetyBackup_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailToken" ADD CONSTRAINT "EmailToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

