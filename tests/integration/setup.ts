import path from "node:path";

// Must run before any app module creates the Prisma client.
// INTEGRATION_DATABASE_URL (postgres://…) runs the suite on PostgreSQL (`pnpm test:integration:pg`);
// otherwise an isolated SQLite file under tests/.data (never data/vocabflow.db).
process.env.DATABASE_URL =
  process.env.INTEGRATION_DATABASE_URL ||
  `file:${path.resolve(__dirname, "../.data", process.env.INTEGRATION_DB_NAME ?? "integration.db")}`;
process.env.AI_PROVIDER = "mock";
process.env.OPENAI_API_KEY = "";
process.env.EMAIL_TRANSPORT = "memory";
