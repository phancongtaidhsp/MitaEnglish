import fs from "node:fs";
import path from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { DEFAULT_DATABASE_URL, databaseProvider } from "./db-provider";

export { DEFAULT_DATABASE_URL };

/** Resolve a SQLite `file:` URL to an absolute path (relative paths are relative to the project root). */
export function databaseFilePath(url = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL): string {
  if (databaseProvider(url) !== "sqlite") throw new Error("databaseFilePath() is only for SQLite URLs");
  const raw = url.replace(/^file:/, "").split("?")[0]!;
  return path.isAbsolute(raw) ? raw : path.join(/* turbopackIgnore: true */ process.cwd(), raw);
}

/**
 * Bind values one SQLite statement may carry. better-sqlite3 bundles SQLite ≥ 3.32, whose
 * SQLITE_MAX_VARIABLE_NUMBER is 32766 (checked in tests/unit/db-factory.test.ts).
 */
export const SQLITE_MAX_BIND_VALUES = 32_766;

/**
 * The better-sqlite3 adapter reports no connection info, so Prisma falls back to SQLite's old limit of
 * 999 bind values. Prisma loads relations with `IN (…parent ids)`, so any query that reads more than
 * 999 entries with their senses, category or progress failed ("query parameter limit … exceeded")
 * once the library passed 999 entries. Report the real limit instead.
 */
class SqliteAdapterFactory extends PrismaBetterSqlite3 {
  override async connect() {
    const adapter = await super.connect();
    return Object.assign(adapter, {
      getConnectionInfo: () => ({ maxBindValues: SQLITE_MAX_BIND_VALUES, supportsRelationJoins: false }),
    });
  }
}

/**
 * Create a Prisma client for `url`: SQLite (better-sqlite3, one connection) for `file:` URLs,
 * PostgreSQL (a pg pool of `DATABASE_POOL_SIZE`, default 10) for `postgres://` URLs. Used by the app
 * (src/server/db.ts), scripts and isolated test databases.
 *
 * The generated client is built for one provider: `pnpm db:generate` follows DATABASE_URL, and
 * Prisma refuses an adapter for the other provider on the first query.
 */
export function createPrismaClient(url = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL): PrismaClient {
  const log: ("query" | "warn" | "error")[] = process.env.PRISMA_LOG === "1" ? ["query", "warn", "error"] : ["error"];
  if (databaseProvider(url) === "postgresql") {
    const max = Number.parseInt(process.env.DATABASE_POOL_SIZE ?? "10", 10);
    const adapter = new PrismaPg({ connectionString: url, max: Number.isFinite(max) && max > 0 ? max : 10 });
    return new PrismaClient({ adapter, log });
  }
  const file = databaseFilePath(url);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const adapter = new SqliteAdapterFactory({ url: file, timeout: 10_000 });
  return new PrismaClient({ adapter, log });
}
