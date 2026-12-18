-- Database-level integrity rules, the PostgreSQL equivalent of the SQLite triggers in
-- prisma/migrations/20261216024947_integrity_checks (re-created in 20261216082212_multi_user).
-- Kept as raw SQL because Prisma does not model CHECK constraints.

ALTER TABLE "ReviewLog" ADD CONSTRAINT "ReviewLog_rating_check" CHECK ("rating" BETWEEN 1 AND 4);

ALTER TABLE "Flashcard" ADD CONSTRAINT "Flashcard_state_check"
  CHECK ("state" BETWEEN 0 AND 3 AND "stability" >= 0 AND "reps" >= 0 AND "lapses" >= 0);

ALTER TABLE "Vocabulary" ADD CONSTRAINT "Vocabulary_priority_check"
  CHECK ("priority" BETWEEN 1 AND 5 AND "completenessScore" BETWEEN 0 AND 100);

-- A vocabulary entry can only be READY when its completeness score is 100.
ALTER TABLE "Vocabulary" ADD CONSTRAINT "Vocabulary_ready_check"
  CHECK ("contentStatus" <> 'READY' OR "completenessScore" >= 100);
