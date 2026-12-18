/**
 * Copy every row of a VocabFlow SQLite database into an empty, migrated PostgreSQL database (phase 3).
 * The SQLite file is only read. Use it once, when moving an install to PostgreSQL (e.g. AWS RDS):
 *
 *   1. DATABASE_URL=postgres://… pnpm exec prisma migrate deploy      # schema only, do NOT seed yet
 *   2. SOURCE_DATABASE_URL=file:./data/vocabflow.db TARGET_DATABASE_URL=postgres://… pnpm db:copy-to-pg
 *   3. DATABASE_URL=postgres://… pnpm db:seed                         # idempotent, fills anything new
 *
 * URLs come from the environment, never the command line, so a password is not left in `ps` or the
 * shell history. Everything is copied in one transaction: on any error nothing is written.
 * Not copied: sign-in sessions, sign-in attempt records and emailed links (short-lived, and tied to
 * the old address); people simply sign in again.
 */
import "dotenv/config";
import Database from "better-sqlite3";
import path from "node:path";
import { Client } from "pg";
import { LEGACY_OWNER_ID } from "../src/server/auth/constants";

const SKIPPED = new Set(["_prisma_migrations", "AuthSession", "AuthAttempt", "EmailToken"]);
const BATCH = 200;

interface Column {
  name: string;
  type: string; // information_schema data_type
  nullable: boolean;
}

function sqlitePath(url: string): string {
  if (!url.startsWith("file:")) throw new Error("SOURCE_DATABASE_URL must be a SQLite file: URL");
  const raw = url.slice("file:".length).split("?")[0]!;
  return path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
}

/** SQLite keeps dates as text ("2026-12-16T03:32:42.925+00:00" or "2026-12-18 09:51:19", both UTC) or epoch ms. */
export function toUtcTimestamp(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  let d: Date;
  if (typeof value === "number" || typeof value === "bigint") d = new Date(Number(value));
  else {
    const s = String(value).trim();
    const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s) ? `${s.replace(" ", "T")}Z` : s;
    d = new Date(iso);
  }
  if (Number.isNaN(d.getTime())) throw new Error(`Unreadable date value: ${String(value).slice(0, 40)}`);
  // PostgreSQL `timestamp` (without time zone) holds UTC wall-clock time, like Prisma writes it.
  return d.toISOString().replace("Z", "");
}

export function convert(value: unknown, column: Column): unknown {
  if (value === null || value === undefined) return null;
  switch (column.type) {
    case "boolean":
      return value === 1 || value === BigInt(1) || value === true || value === "1" || value === "true";
    case "timestamp without time zone":
    case "timestamp with time zone":
      return toUtcTimestamp(value);
    case "jsonb":
    case "json":
      // Stored as JSON text in SQLite; validate it so a bad row fails loudly, then pass the text through.
      return JSON.stringify(typeof value === "string" ? JSON.parse(value) : value);
    case "integer":
    case "bigint":
    case "double precision":
      return typeof value === "bigint" ? Number(value) : value;
    default:
      return value; // text, varchar, enums (USER-DEFINED)
  }
}

/** Tables ordered so every table comes after the tables its foreign keys point to. */
export function dependencyOrder(tables: string[], edges: [child: string, parent: string][]): string[] {
  const parents = new Map(tables.map((t) => [t, new Set<string>()]));
  for (const [child, parent] of edges) if (child !== parent && parents.has(child) && parents.has(parent)) parents.get(child)!.add(parent);
  const done: string[] = [];
  const left = new Set(tables);
  while (left.size > 0) {
    const ready = [...left].filter((t) => [...parents.get(t)!].every((p) => !left.has(p))).sort();
    if (ready.length === 0) throw new Error(`Foreign keys form a cycle between: ${[...left].join(", ")}`);
    for (const t of ready) {
      done.push(t);
      left.delete(t);
    }
  }
  return done;
}

async function main() {
  const source = process.env.SOURCE_DATABASE_URL ?? process.env.DATABASE_URL ?? "file:./data/vocabflow.db";
  const target = process.env.TARGET_DATABASE_URL;
  if (!target || !/^postgres(?:ql)?:\/\//i.test(target))
    throw new Error("Set TARGET_DATABASE_URL to the postgres:// URL of the new database");

  const sqlite = new Database(sqlitePath(source), { readonly: true, fileMustExist: true });
  sqlite.defaultSafeIntegers(false);
  const pg = new Client({ connectionString: target });
  await pg.connect();
  try {
    const cols = await pg.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string }>(
      `SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
       WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
    );
    const columns = new Map<string, Column[]>();
    for (const c of cols.rows) {
      if (SKIPPED.has(c.table_name)) continue;
      const list = columns.get(c.table_name) ?? [];
      list.push({ name: c.column_name, type: c.data_type, nullable: c.is_nullable === "YES" });
      columns.set(c.table_name, list);
    }
    if (!columns.has("User")) throw new Error("The target has no VocabFlow tables: run `prisma migrate deploy` against it first");

    const fks = await pg.query<{ child: string; parent: string }>(
      `SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent FROM pg_constraint WHERE contype = 'f'`,
    );
    const unquote = (n: string) => n.replace(/^"|"$/g, "");
    const order = dependencyOrder(
      [...columns.keys()],
      fks.rows.map((r) => [unquote(r.child), unquote(r.parent)]),
    );

    // A freshly migrated database holds exactly one row: the unclaimed legacy-owner placeholder
    // (migration 20261218170200_legacy_owner). It is replaced by the source's own row below.
    const placeholder = `"id" = '${LEGACY_OWNER_ID}' AND "claimedAt" IS NULL AND "passwordHash" IS NULL`;
    for (const table of order) {
      const where = table === "User" ? ` WHERE NOT (${placeholder})` : "";
      const n = (await pg.query<{ n: string }>(`SELECT count(*)::text AS n FROM "${table}"${where}`)).rows[0]!.n;
      if (n !== "0")
        throw new Error(`The target is not empty ("${table}" has ${n} rows). Copy into a freshly migrated, unseeded database.`);
    }

    const sqliteTables = new Set(
      (sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name),
    );
    const copied: [string, number][] = [];
    await pg.query("BEGIN");
    try {
      await pg.query(`DELETE FROM "User" WHERE ${placeholder}`);
      for (const table of order) {
        if (!sqliteTables.has(table)) {
          copied.push([table, 0]);
          continue;
        }
        const target = columns.get(table)!;
        const sourceCols = new Set((sqlite.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((c) => c.name));
        const missing = target.filter((c) => !sourceCols.has(c.name) && !c.nullable);
        const usable = target.filter((c) => sourceCols.has(c.name));
        const rows = sqlite.prepare(`SELECT ${usable.map((c) => `"${c.name}"`).join(", ")} FROM "${table}"`).all() as Record<
          string,
          unknown
        >[];
        if (missing.length > 0 && rows.length > 0)
          throw new Error(`"${table}" needs ${missing.map((c) => c.name).join(", ")}, which the SQLite file lacks`);
        for (let i = 0; i < rows.length; i += BATCH) {
          const batch = rows.slice(i, i + BATCH);
          const params: unknown[] = [];
          const tuples = batch.map((row) => {
            const placeholders = usable.map((c) => {
              params.push(convert(row[c.name], c));
              return `$${params.length}`;
            });
            return `(${placeholders.join(", ")})`;
          });
          await pg.query(`INSERT INTO "${table}" (${usable.map((c) => `"${c.name}"`).join(", ")}) VALUES ${tuples.join(", ")}`, params);
        }
        copied.push([table, rows.length]);
      }
      // Same counts on both sides, checked inside the transaction before committing.
      for (const [table, count] of copied) {
        const n = Number((await pg.query<{ n: string }>(`SELECT count(*)::text AS n FROM "${table}"`)).rows[0]!.n);
        if (n !== count) throw new Error(`"${table}": copied ${count} rows but the target has ${n}`);
      }
      await pg.query("COMMIT");
    } catch (error) {
      await pg.query("ROLLBACK").catch(() => {});
      throw error;
    }
    const total = copied.reduce((s, [, n]) => s + n, 0);
    for (const [table, n] of copied) if (n > 0) console.log(`  ${table}: ${n}`);
    console.log(`Copied ${total} rows in ${copied.length} tables (sessions, sign-in attempts and email links are not copied).`);
  } finally {
    sqlite.close();
    await pg.end();
  }
}

if (process.argv[1] && /copy-to-postgres\.ts$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(`Copy failed, nothing was written: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
