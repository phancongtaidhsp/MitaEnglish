import "dotenv/config";
import { defineConfig } from "prisma/config";
import { DEFAULT_DATABASE_URL, PRISMA_PATHS, databaseProvider, migrationEngineUrl } from "./src/server/db-provider";

// SQLite by default; PostgreSQL when DATABASE_URL is postgres:// (each has its own schema and migrations).
const url = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
const paths = PRISMA_PATHS[databaseProvider(url)];

export default defineConfig({
  schema: paths.schema,
  migrations: {
    path: paths.migrations,
    seed: "tsx prisma/seed.ts",
  },
  // The migration engine reads TLS options differently from the app's driver (see migrationEngineUrl).
  datasource: { url: migrationEngineUrl(url) },
});
