-- CreateTable
CREATE TABLE "GrammarProgress" (
    "userId" TEXT NOT NULL,
    "lessonKey" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastPercent" INTEGER NOT NULL,
    "bestPercent" INTEGER NOT NULL,
    "passStreak" INTEGER NOT NULL DEFAULT 0,
    "reviewOn" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GrammarProgress_pkey" PRIMARY KEY ("userId","lessonKey")
);

-- AddForeignKey
ALTER TABLE "GrammarProgress" ADD CONSTRAINT "GrammarProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
