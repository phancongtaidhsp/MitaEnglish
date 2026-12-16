import fs from "node:fs";
import path from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";

export const DEFAULT_DATABASE_URL = "file:./data/vocabflow.db";

/** Resolve a `file:` URL to an absolute path (relative paths are relative to the project root). */
export function databaseFilePath(url = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL): string {
  const raw = url.replace(/^file:/, "");
  return path.isAbsolute(raw) ? raw : path.join(/* turbopackIgnore: true */ process.cwd(), raw);
}

/**
 * Create a Prisma client for the SQLite database at `url`.
 * Used by the app (src/server/db.ts), scripts and isolated test databases.
 */
export function createPrismaClient(url = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL): PrismaClient {
  const file = databaseFilePath(url);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const adapter = new PrismaBetterSqlite3({ url: file, timeout: 10_000 });
  return new PrismaClient({ adapter, log: process.env.PRISMA_LOG === "1" ? ["query", "warn", "error"] : ["error"] });
}
