/**
 * Before migrations run, copy the SQLite database named by DATABASE_URL to
 * data/backups/pre-migrate-<db name>-<YYYYMMDD-HHmmss>.db (UTC timestamp), and keep the 10 newest
 * copies of that database (older ones are deleted). Does nothing when the database file does not
 * exist yet. Copies made before phase 3 (`pre-migrate-<timestamp>.db`, without the name) are left
 * alone: their database cannot be told from the name, so delete them yourself when no longer needed.
 *
 * PostgreSQL is not copied here: use the database's own backups (RDS automated backups/snapshots, or
 * `pg_dump`) before a migration.
 *
 *   pnpm tsx scripts/backup-db.ts
 *
 * Runs before `prisma generate`, so it only uses Node built-ins (no Prisma client).
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_DATABASE_URL = "file:./data/vocabflow.db";
export const KEEP = 10;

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

/** "vocabflow" for data/vocabflow.db; only letters, digits, "-" and "_". */
export function databaseName(file: string): string {
  return (
    path
      .basename(file)
      .replace(/\.[^.]*$/, "")
      .replace(/[^A-Za-z0-9_-]/g, "_") || "database"
  );
}

/** The copies of `name` beyond the `keep` newest (names sort by time). */
export function backupsToPrune(files: string[], name: string, keep = KEEP): string[] {
  const pattern = new RegExp(`^pre-migrate-${name}-\\d{8}-\\d{6}\\.db$`);
  return files
    .filter((f) => pattern.test(f))
    .sort()
    .reverse()
    .slice(keep);
}

function main() {
  const url = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
  if (/^postgres(?:ql)?:\/\//i.test(url)) {
    console.log("PostgreSQL: not copied here. Rely on RDS automated backups or take a snapshot / pg_dump first.");
    return;
  }
  const file = databaseFile(url);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    console.log("No existing database file; nothing to back up.");
    return;
  }
  const dir = path.resolve(process.cwd(), "data/backups");
  fs.mkdirSync(dir, { recursive: true });
  const name = databaseName(file);
  const target = path.join(dir, `pre-migrate-${name}-${timestamp()}.db`);
  fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL);
  // A write-ahead log, if present, holds committed pages that are not in the main file yet.
  if (fs.existsSync(`${file}-wal`)) fs.copyFileSync(`${file}-wal`, `${target}-wal`, fs.constants.COPYFILE_EXCL);
  console.log(`Database backed up to ${path.relative(process.cwd(), target)}`);
  for (const old of backupsToPrune(fs.readdirSync(dir), name)) {
    fs.rmSync(path.join(dir, old), { force: true });
    fs.rmSync(path.join(dir, `${old}-wal`), { force: true });
    console.log(`Removed old backup ${old}`);
  }
}

if (process.argv[1] && /backup-db\.ts$/.test(process.argv[1])) main();
