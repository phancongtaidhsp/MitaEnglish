-- Database-level integrity guards that Prisma's SQLite schema language cannot express.
-- SQLite cannot add CHECK constraints to existing tables, so triggers are used instead.

CREATE TRIGGER "ReviewLog_rating_check" BEFORE INSERT ON "ReviewLog"
WHEN NEW."rating" NOT BETWEEN 1 AND 4
BEGIN SELECT RAISE(ABORT, 'ReviewLog.rating must be between 1 and 4'); END;

CREATE TRIGGER "Flashcard_state_insert_check" BEFORE INSERT ON "Flashcard"
WHEN NEW."state" NOT BETWEEN 0 AND 3 OR NEW."stability" < 0 OR NEW."reps" < 0 OR NEW."lapses" < 0
BEGIN SELECT RAISE(ABORT, 'Flashcard scheduling values are out of range'); END;

CREATE TRIGGER "Flashcard_state_update_check" BEFORE UPDATE ON "Flashcard"
WHEN NEW."state" NOT BETWEEN 0 AND 3 OR NEW."stability" < 0 OR NEW."reps" < 0 OR NEW."lapses" < 0
BEGIN SELECT RAISE(ABORT, 'Flashcard scheduling values are out of range'); END;

CREATE TRIGGER "Vocabulary_priority_check" BEFORE INSERT ON "Vocabulary"
WHEN NEW."priority" NOT BETWEEN 1 AND 5 OR NEW."completenessScore" NOT BETWEEN 0 AND 100
BEGIN SELECT RAISE(ABORT, 'Vocabulary priority/completeness out of range'); END;

CREATE TRIGGER "Vocabulary_priority_update_check" BEFORE UPDATE ON "Vocabulary"
WHEN NEW."priority" NOT BETWEEN 1 AND 5 OR NEW."completenessScore" NOT BETWEEN 0 AND 100
BEGIN SELECT RAISE(ABORT, 'Vocabulary priority/completeness out of range'); END;

-- A vocabulary entry can only be READY when its completeness score is 100.
CREATE TRIGGER "Vocabulary_ready_insert_check" BEFORE INSERT ON "Vocabulary"
WHEN NEW."contentStatus" = 'READY' AND NEW."completenessScore" < 100
BEGIN SELECT RAISE(ABORT, 'Only complete vocabulary can be READY'); END;

CREATE TRIGGER "Vocabulary_ready_update_check" BEFORE UPDATE ON "Vocabulary"
WHEN NEW."contentStatus" = 'READY' AND NEW."completenessScore" < 100
BEGIN SELECT RAISE(ABORT, 'Only complete vocabulary can be READY'); END;
