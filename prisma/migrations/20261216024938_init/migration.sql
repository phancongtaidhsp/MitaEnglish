-- CreateTable
CREATE TABLE "UserProfile" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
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
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" JSONB NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "RoadmapCategory" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "target" INTEGER NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 3,
    "sortOrder" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true
);

-- CreateTable
CREATE TABLE "Topic" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "categoryKey" TEXT,
    CONSTRAINT "Topic_categoryKey_fkey" FOREIGN KEY ("categoryKey") REFERENCES "RoadmapCategory" ("key") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Vocabulary" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "headword" TEXT NOT NULL,
    "normalizedKey" TEXT NOT NULL,
    "lemma" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'WORD',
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
    "personalNotes" TEXT,
    "sourceContext" TEXT,
    "contentStatus" TEXT NOT NULL DEFAULT 'DRAFT',
    "keepAsDraft" BOOLEAN NOT NULL DEFAULT false,
    "completenessScore" INTEGER NOT NULL DEFAULT 0,
    "missingFields" JSONB NOT NULL,
    "contentSource" TEXT NOT NULL DEFAULT 'MANUAL',
    "verification" TEXT NOT NULL DEFAULT 'UNREVIEWED',
    "fieldProvenance" JSONB NOT NULL,
    "aiModel" TEXT,
    "promptVersion" TEXT,
    "isFavorite" BOOLEAN NOT NULL DEFAULT false,
    "queuedAt" DATETIME,
    "introducedAt" DATETIME,
    "knownAt" DATETIME,
    "archivedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Vocabulary_categoryKey_fkey" FOREIGN KEY ("categoryKey") REFERENCES "RoadmapCategory" ("key") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Vocabulary_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Pronunciation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "vocabularyId" TEXT NOT NULL,
    "accent" TEXT NOT NULL,
    "ipa" TEXT NOT NULL,
    CONSTRAINT "Pronunciation_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "VocabularySense" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "vocabularyId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "partOfSpeech" TEXT NOT NULL,
    "grammar" JSONB NOT NULL,
    "meaningVi" TEXT NOT NULL,
    "definitionEn" TEXT NOT NULL,
    "senseNoteVi" TEXT,
    "synonymException" TEXT,
    "collocationException" TEXT,
    CONSTRAINT "VocabularySense_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ExampleSentence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "senseId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "context" TEXT,
    "en" TEXT NOT NULL,
    "vi" TEXT NOT NULL,
    "highlights" JSONB NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    CONSTRAINT "ExampleSentence_senseId_fkey" FOREIGN KEY ("senseId") REFERENCES "VocabularySense" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Synonym" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "senseId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "word" TEXT NOT NULL,
    "meaningVi" TEXT NOT NULL,
    "partOfSpeech" TEXT,
    "note" TEXT NOT NULL,
    "example" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    CONSTRAINT "Synonym_senseId_fkey" FOREIGN KEY ("senseId") REFERENCES "VocabularySense" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Antonym" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "senseId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "word" TEXT NOT NULL,
    "meaningVi" TEXT NOT NULL,
    "note" TEXT,
    CONSTRAINT "Antonym_senseId_fkey" FOREIGN KEY ("senseId") REFERENCES "VocabularySense" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Collocation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "senseId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "phrase" TEXT NOT NULL,
    "meaningVi" TEXT NOT NULL,
    "example" TEXT NOT NULL,
    "exampleVi" TEXT NOT NULL,
    "highlights" JSONB NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    CONSTRAINT "Collocation_senseId_fkey" FOREIGN KEY ("senseId") REFERENCES "VocabularySense" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WordFamily" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "vocabularyId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "word" TEXT NOT NULL,
    "partOfSpeech" TEXT NOT NULL,
    "meaningVi" TEXT,
    CONSTRAINT "WordFamily_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "UsageNote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "vocabularyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "value" TEXT,
    "explanation" TEXT,
    CONSTRAINT "UsageNote_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Tag" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "VocabularyTag" (
    "vocabularyId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,

    PRIMARY KEY ("vocabularyId", "tagId"),
    CONSTRAINT "VocabularyTag_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "VocabularyTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "Tag" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Collection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "CollectionItem" (
    "collectionId" TEXT NOT NULL,
    "vocabularyId" TEXT NOT NULL,
    "addedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("collectionId", "vocabularyId"),
    CONSTRAINT "CollectionItem_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CollectionItem_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Flashcard" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "senseId" TEXT NOT NULL,
    "vocabularyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "due" DATETIME NOT NULL,
    "stability" REAL NOT NULL DEFAULT 0,
    "difficulty" REAL NOT NULL DEFAULT 0,
    "elapsedDays" INTEGER NOT NULL DEFAULT 0,
    "scheduledDays" INTEGER NOT NULL DEFAULT 0,
    "learningSteps" INTEGER NOT NULL DEFAULT 0,
    "reps" INTEGER NOT NULL DEFAULT 0,
    "lapses" INTEGER NOT NULL DEFAULT 0,
    "state" INTEGER NOT NULL DEFAULT 0,
    "lastReview" DATETIME,
    "isLeech" BOOLEAN NOT NULL DEFAULT false,
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Flashcard_senseId_fkey" FOREIGN KEY ("senseId") REFERENCES "VocabularySense" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Flashcard_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ReviewLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cardId" TEXT NOT NULL,
    "vocabularyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "state" INTEGER NOT NULL,
    "due" DATETIME NOT NULL,
    "stability" REAL NOT NULL,
    "difficulty" REAL NOT NULL,
    "elapsedDays" INTEGER NOT NULL,
    "lastElapsedDays" INTEGER NOT NULL,
    "scheduledDays" INTEGER NOT NULL,
    "learningSteps" INTEGER NOT NULL,
    "reviewedAt" DATETIME NOT NULL,
    "intervalDays" REAL NOT NULL DEFAULT 0,
    "durationMs" INTEGER,
    "variant" TEXT,
    "sessionId" TEXT,
    "clientRequestId" TEXT NOT NULL,
    "previousCard" JSONB NOT NULL,
    "dayKey" TEXT NOT NULL,
    CONSTRAINT "ReviewLog_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "Flashcard" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ReviewLog_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Exercise" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "vocabularyId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'AI',
    "payload" JSONB NOT NULL,
    "promptVersion" TEXT,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Exercise_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ExerciseAttempt" (
    "id" TEXT NOT NULL PRIMARY KEY,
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
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExerciseAttempt_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ExerciseAttempt_confusedWithId_fkey" FOREIGN KEY ("confusedWithId") REFERENCES "Vocabulary" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "VocabularyProgress" (
    "vocabularyId" TEXT NOT NULL PRIMARY KEY,
    "learningStatus" TEXT NOT NULL DEFAULT 'NEW',
    "isWeak" BOOLEAN NOT NULL DEFAULT false,
    "weakScore" REAL NOT NULL DEFAULT 0,
    "weakReasons" JSONB NOT NULL,
    "recognitionAccuracy" REAL,
    "productionAccuracy" REAL,
    "recognitionReviews" INTEGER NOT NULL DEFAULT 0,
    "productionReviews" INTEGER NOT NULL DEFAULT 0,
    "productionSuccessDays" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "correctAttempts" INTEGER NOT NULL DEFAULT 0,
    "lapses" INTEGER NOT NULL DEFAULT 0,
    "hintRate" REAL NOT NULL DEFAULT 0,
    "medianResponseMs" INTEGER,
    "retrievability" REAL,
    "stability" REAL,
    "difficulty" REAL,
    "nextDueAt" DATETIME,
    "lastReviewedAt" DATETIME,
    "weakSince" DATETIME,
    "recoveredAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "VocabularyProgress_vocabularyId_fkey" FOREIGN KEY ("vocabularyId") REFERENCES "Vocabulary" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LearningSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "dayKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "currentIndex" INTEGER NOT NULL DEFAULT 0,
    "activeMs" INTEGER NOT NULL DEFAULT 0,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pausedAt" DATETIME,
    "completedAt" DATETIME,
    "summary" JSONB,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "LearningSessionItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "step" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "vocabularyId" TEXT,
    "cardId" TEXT,
    "exerciseType" TEXT,
    "payload" JSONB NOT NULL,
    "optional" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "completedAt" DATETIME,
    CONSTRAINT "LearningSessionItem_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LearningSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DailyProgress" (
    "dayKey" TEXT NOT NULL PRIMARY KEY,
    "newWords" INTEGER NOT NULL DEFAULT 0,
    "reviews" INTEGER NOT NULL DEFAULT 0,
    "correctReviews" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "correctAttempts" INTEGER NOT NULL DEFAULT 0,
    "productionSuccesses" INTEGER NOT NULL DEFAULT 0,
    "studyMs" INTEGER NOT NULL DEFAULT 0,
    "xp" INTEGER NOT NULL DEFAULT 0,
    "sessionsCompleted" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "XpEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "dayKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Achievement" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "icon" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL
);

-- CreateTable
CREATE TABLE "UserAchievement" (
    "achievementKey" TEXT NOT NULL PRIMARY KEY,
    "unlockedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserAchievement_achievementKey_fkey" FOREIGN KEY ("achievementKey") REFERENCES "Achievement" ("key") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AIConversation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "contextVocabularyIds" JSONB NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "AIMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "task" TEXT,
    "structured" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AIMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AIConversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AIResponseCache" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "task" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "response" JSONB NOT NULL,
    "hitCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastHitAt" DATETIME,
    "expiresAt" DATETIME
);

-- CreateTable
CREATE TABLE "AIUsageLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "task" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" REAL,
    "cached" BOOLEAN NOT NULL DEFAULT false,
    "success" BOOLEAN NOT NULL,
    "errorCode" TEXT,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ImportJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "title" TEXT NOT NULL,
    "sourceText" TEXT,
    "options" JSONB NOT NULL,
    "total" INTEGER NOT NULL DEFAULT 0,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ImportJobItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "term" TEXT NOT NULL,
    "sourceContext" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "payload" JSONB,
    "existingVocabularyId" TEXT,
    "savedVocabularyId" TEXT,
    "error" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ImportJobItem_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "ImportJob" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Topic_name_key" ON "Topic"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Vocabulary_normalizedKey_key" ON "Vocabulary"("normalizedKey");

-- CreateIndex
CREATE INDEX "Vocabulary_contentStatus_idx" ON "Vocabulary"("contentStatus");

-- CreateIndex
CREATE INDEX "Vocabulary_categoryKey_idx" ON "Vocabulary"("categoryKey");

-- CreateIndex
CREATE INDEX "Vocabulary_cefr_idx" ON "Vocabulary"("cefr");

-- CreateIndex
CREATE INDEX "Vocabulary_createdAt_idx" ON "Vocabulary"("createdAt");

-- CreateIndex
CREATE INDEX "Vocabulary_isFavorite_idx" ON "Vocabulary"("isFavorite");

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
CREATE UNIQUE INDEX "Tag_name_key" ON "Tag"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Collection_name_key" ON "Collection"("name");

-- CreateIndex
CREATE INDEX "Flashcard_due_idx" ON "Flashcard"("due");

-- CreateIndex
CREATE INDEX "Flashcard_vocabularyId_idx" ON "Flashcard"("vocabularyId");

-- CreateIndex
CREATE INDEX "Flashcard_state_idx" ON "Flashcard"("state");

-- CreateIndex
CREATE UNIQUE INDEX "Flashcard_senseId_kind_key" ON "Flashcard"("senseId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewLog_clientRequestId_key" ON "ReviewLog"("clientRequestId");

-- CreateIndex
CREATE INDEX "ReviewLog_reviewedAt_idx" ON "ReviewLog"("reviewedAt");

-- CreateIndex
CREATE INDEX "ReviewLog_cardId_idx" ON "ReviewLog"("cardId");

-- CreateIndex
CREATE INDEX "ReviewLog_vocabularyId_idx" ON "ReviewLog"("vocabularyId");

-- CreateIndex
CREATE INDEX "ReviewLog_dayKey_idx" ON "ReviewLog"("dayKey");

-- CreateIndex
CREATE INDEX "Exercise_type_idx" ON "Exercise"("type");

-- CreateIndex
CREATE INDEX "Exercise_vocabularyId_idx" ON "Exercise"("vocabularyId");

-- CreateIndex
CREATE UNIQUE INDEX "ExerciseAttempt_clientRequestId_key" ON "ExerciseAttempt"("clientRequestId");

-- CreateIndex
CREATE INDEX "ExerciseAttempt_vocabularyId_idx" ON "ExerciseAttempt"("vocabularyId");

-- CreateIndex
CREATE INDEX "ExerciseAttempt_createdAt_idx" ON "ExerciseAttempt"("createdAt");

-- CreateIndex
CREATE INDEX "ExerciseAttempt_dayKey_idx" ON "ExerciseAttempt"("dayKey");

-- CreateIndex
CREATE INDEX "ExerciseAttempt_exerciseType_idx" ON "ExerciseAttempt"("exerciseType");

-- CreateIndex
CREATE INDEX "VocabularyProgress_learningStatus_idx" ON "VocabularyProgress"("learningStatus");

-- CreateIndex
CREATE INDEX "VocabularyProgress_isWeak_idx" ON "VocabularyProgress"("isWeak");

-- CreateIndex
CREATE INDEX "LearningSession_status_idx" ON "LearningSession"("status");

-- CreateIndex
CREATE INDEX "LearningSession_dayKey_idx" ON "LearningSession"("dayKey");

-- CreateIndex
CREATE INDEX "LearningSessionItem_sessionId_status_idx" ON "LearningSessionItem"("sessionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LearningSessionItem_sessionId_order_key" ON "LearningSessionItem"("sessionId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "XpEvent_key_key" ON "XpEvent"("key");

-- CreateIndex
CREATE INDEX "XpEvent_dayKey_idx" ON "XpEvent"("dayKey");

-- CreateIndex
CREATE INDEX "AIMessage_conversationId_createdAt_idx" ON "AIMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "AIResponseCache_task_idx" ON "AIResponseCache"("task");

-- CreateIndex
CREATE INDEX "AIUsageLog_createdAt_idx" ON "AIUsageLog"("createdAt");

-- CreateIndex
CREATE INDEX "ImportJobItem_jobId_status_idx" ON "ImportJobItem"("jobId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ImportJobItem_jobId_order_key" ON "ImportJobItem"("jobId", "order");
