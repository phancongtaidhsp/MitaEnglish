/**
 * Which database a `DATABASE_URL` points to (phase 3, decision #41). SQLite stays the default for a
 * single machine; PostgreSQL is used when the URL is `postgres://…` or `postgresql://…` (AWS RDS).
 *
 * Shared by prisma.config.ts, the Prisma client factory, scripts and tests: no `server-only`, no
 * Prisma imports.
 */
export type DatabaseProvider = "sqlite" | "postgresql";

export const DEFAULT_DATABASE_URL = "file:./data/vocabflow.db";

export function databaseProvider(url: string = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL): DatabaseProvider {
  return /^postgres(?:ql)?:\/\//i.test(url.trim()) ? "postgresql" : "sqlite";
}

/**
 * Each provider has its own schema file and migration history. The PostgreSQL schema is generated
 * from the SQLite one (`pnpm db:schema:pg`); a unit test fails when they drift apart.
 */
export const PRISMA_PATHS: Record<DatabaseProvider, { schema: string; migrations: string }> = {
  sqlite: { schema: "prisma/schema.prisma", migrations: "prisma/migrations" },
  postgresql: { schema: "prisma/postgres/schema.prisma", migrations: "prisma/postgres/migrations" },
};

/**
 * The URL for Prisma's migration engine (prisma.config.ts). The app connects with node-postgres,
 * which takes libpq-style `sslmode=verify-full&sslrootcert=<CA file>`; the migration engine does not
 * know `verify-full` (it silently connects without TLS) and expects the CA as
 * `sslcert=<file>&sslaccept=strict` with `sslmode=require`. One DATABASE_URL, translated here.
 */
export function migrationEngineUrl(url: string): string {
  if (databaseProvider(url) !== "postgresql") return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const p = parsed.searchParams;
  const rootCert = p.get("sslrootcert");
  const mode = p.get("sslmode");
  if (!rootCert && mode !== "verify-full" && mode !== "verify-ca") return url;
  p.delete("sslrootcert");
  p.set("sslmode", "require");
  if (rootCert) p.set("sslcert", rootCert);
  // Always verify: the engine's default for `require` may accept any certificate.
  p.set("sslaccept", "strict");
  return parsed.toString();
}
