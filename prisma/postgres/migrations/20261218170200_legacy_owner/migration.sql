-- The unclaimed admin account that the one-time setup code claims (decision #32), as the SQLite
-- migration 20261216082212_multi_user creates it. Without it a fresh PostgreSQL install would have no
-- way to get its first administrator from the web.
INSERT INTO "User" ("id", "email", "role", "createdAt")
VALUES ('legacy-owner', 'owner@vocabflow.invalid', 'ADMIN', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
