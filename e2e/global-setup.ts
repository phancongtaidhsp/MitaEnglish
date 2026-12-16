import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Fresh, seeded, isolated databases for every E2E run. */
export default function globalSetup() {
  const dir = path.resolve(process.cwd(), "e2e/.data");
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ["e2e.db", "e2e-noai.db"]) {
    const file = path.join(dir, name);
    for (const suffix of ["", "-journal", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true });
    const env = { ...process.env, DATABASE_URL: `file:${file}` };
    execSync("pnpm exec prisma migrate deploy", { env, stdio: "pipe" });
    execSync("pnpm exec tsx --conditions=react-server prisma/seed.ts", { env, stdio: "pipe" });
  }
}
