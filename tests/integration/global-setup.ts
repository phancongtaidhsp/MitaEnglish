import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

/**
 * Isolated integration database: never touches data/vocabflow.db.
 * - SQLite (default): a fresh file under tests/.data; INTEGRATION_DB_NAME lets parallel runs (several
 *   worktrees or agents) use separate files.
 * - PostgreSQL: INTEGRATION_DATABASE_URL names a database that is wiped (its `public` schema is
 *   dropped) and migrated. Point it at a throwaway database only.
 */
export const TEST_DB = path.resolve(__dirname, "../.data", process.env.INTEGRATION_DB_NAME ?? "integration.db");

export default async function setup() {
  const pgUrl = process.env.INTEGRATION_DATABASE_URL;
  if (pgUrl) {
    if (!/^postgres(?:ql)?:\/\//i.test(pgUrl)) throw new Error("INTEGRATION_DATABASE_URL must be a postgres:// URL");
    // The schema is dropped below: refuse anything that does not look like a throwaway database.
    const dbName = decodeURIComponent(new URL(pgUrl).pathname.replace(/^\//, ""));
    if (!/test|scratch|throwaway|tmp/i.test(dbName) && process.env.INTEGRATION_DATABASE_WIPE !== "1") {
      throw new Error(
        `Refusing to wipe database "${dbName}": its name must contain test, scratch, throwaway or tmp ` +
          "(or set INTEGRATION_DATABASE_WIPE=1 if it really is disposable).",
      );
    }
    const client = new Client({ connectionString: pgUrl });
    await client.connect();
    try {
      await client.query('DROP SCHEMA IF EXISTS "public" CASCADE');
      await client.query('CREATE SCHEMA "public"');
    } finally {
      await client.end();
    }
    execSync("pnpm exec prisma migrate deploy", { env: { ...process.env, DATABASE_URL: pgUrl }, stdio: "pipe" });
    return;
  }
  fs.mkdirSync(path.dirname(TEST_DB), { recursive: true });
  for (const suffix of ["", "-journal", "-wal", "-shm"]) fs.rmSync(TEST_DB + suffix, { force: true });
  execSync("pnpm exec prisma migrate deploy", {
    env: { ...process.env, DATABASE_URL: `file:${TEST_DB}` },
    stdio: "pipe",
  });
}
