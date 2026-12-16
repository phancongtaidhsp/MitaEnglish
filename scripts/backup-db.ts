/**
 * Copy the SQLite database named by DATABASE_URL to data/backups/pre-migrate-<YYYYMMDD-HHmmss>.db
 * (UTC timestamp) before migrations run. Does nothing when the database file does not exist yet.
 *
 *   pnpm tsx scripts/backup-db.ts
 *
 * Runs before `prisma generate`, so it only uses Node built-ins (no Prisma client).
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_DATABASE_URL = "file:./data/vocabflow.db";

function databaseFile(url: string): string | null {
  if (!url.startsWith("file:")) return null;
  const raw = url.slice("file:".length).split("?")[0]!;
  return path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
}

function timestamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-` +
    `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`
  );
}

function main() {
  const file = databaseFile(process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    console.log("No existing database file; nothing to back up.");
    return;
  }
  const dir = path.resolve(process.cwd(), "data/backups");
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `pre-migrate-${timestamp()}.db`);
  fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL);
  // A write-ahead log, if present, holds committed pages that are not in the main file yet.
  if (fs.existsSync(`${file}-wal`)) fs.copyFileSync(`${file}-wal`, `${target}-wal`, fs.constants.COPYFILE_EXCL);
  console.log(`Database backed up to ${path.relative(process.cwd(), target)}`);
}

main();
