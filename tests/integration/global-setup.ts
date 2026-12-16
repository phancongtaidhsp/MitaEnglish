import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Isolated integration database: never touches data/vocabflow.db. */
export const TEST_DB = path.resolve(__dirname, "../.data/integration.db");

export default function setup() {
  fs.mkdirSync(path.dirname(TEST_DB), { recursive: true });
  for (const suffix of ["", "-journal", "-wal", "-shm"]) fs.rmSync(TEST_DB + suffix, { force: true });
  execSync("pnpm exec prisma migrate deploy", {
    env: { ...process.env, DATABASE_URL: `file:${TEST_DB}` },
    stdio: "pipe",
  });
}
