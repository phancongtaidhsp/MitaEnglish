/**
 * Write prisma/postgres/schema.prisma from prisma/schema.prisma (the one you edit): same models,
 * PostgreSQL provider, client generated to the same place.
 *
 *   pnpm db:schema:pg           # write it
 *   pnpm db:schema:pg --check   # exit 1 when it is out of date
 *
 * After a schema change, also add a PostgreSQL migration (see docs/DEPLOY_AWS.md, "Schema changes").
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE = path.join(root, "prisma/schema.prisma");
export const TARGET = path.join(root, "prisma/postgres/schema.prisma");

export function postgresSchema(source: string): string {
  const header =
    "// GENERATED from prisma/schema.prisma by `pnpm db:schema:pg` — do not edit by hand.\n" +
    "// Same models for PostgreSQL (phase 3); migrations live in prisma/postgres/migrations.\n\n";
  const out = source
    .replace(
      /^\/\/ VocabFlow database schema \(SQLite[^\n]*\n/m,
      "// VocabFlow database schema (PostgreSQL, Prisma 7 with the pg driver adapter).\n",
    )
    .replace(/(output\s*=\s*")\.\.\/src\/generated\/prisma(")/, "$1../../src/generated/prisma$2")
    .replace(/(datasource db \{\s*provider\s*=\s*)"sqlite"/, '$1"postgresql"');
  if (!out.includes('provider = "postgresql"') || !out.includes('"../../src/generated/prisma"')) {
    throw new Error("prisma/schema.prisma no longer has the expected generator/datasource blocks");
  }
  return header + out;
}

function main() {
  const expected = postgresSchema(fs.readFileSync(SOURCE, "utf8"));
  if (process.argv.includes("--check")) {
    const current = fs.existsSync(TARGET) ? fs.readFileSync(TARGET, "utf8") : "";
    if (current !== expected) {
      console.error("prisma/postgres/schema.prisma is out of date: run `pnpm db:schema:pg`.");
      process.exit(1);
    }
    return;
  }
  fs.mkdirSync(path.dirname(TARGET), { recursive: true });
  fs.writeFileSync(TARGET, expected);
  console.log("Wrote prisma/postgres/schema.prisma");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
