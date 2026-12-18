import path from "node:path";

// Must run before any app module creates the Prisma client.
process.env.DATABASE_URL = `file:${path.resolve(__dirname, "../.data", process.env.INTEGRATION_DB_NAME ?? "integration.db")}`;
process.env.AI_PROVIDER = "mock";
process.env.OPENAI_API_KEY = "";
process.env.EMAIL_TRANSPORT = "memory";
