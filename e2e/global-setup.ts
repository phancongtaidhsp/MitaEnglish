import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ADMIN_NOAI_STATE, ADMIN_STATE } from "./accounts";

/**
 * Fresh, seeded, isolated databases for every E2E run, each with a signed-in admin.
 *
 * The web servers are declared on the project (playwright.config.ts), so they start only after
 * this function returns. That ordering matters: every server start rotates the admin setup code
 * (src/instrumentation.ts). Here, with no server running yet, e2e/claim-admin.ts claims the
 * legacy owner with a fresh code and opens a session; the servers then find the owner claimed
 * and print no code. The session token is saved as a Playwright storage state per server: both
 * servers run on 127.0.0.1 and cookies ignore the port, so each needs its own file.
 */
export default function globalSetup() {
  const dir = path.resolve(process.cwd(), "e2e/.data");
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, stateFile] of [
    ["e2e.db", ADMIN_STATE],
    ["e2e-noai.db", ADMIN_NOAI_STATE],
  ] as const) {
    const file = path.join(dir, name);
    for (const suffix of ["", "-journal", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true });
    // ADMIN_EMAIL would restrict who may use the setup code; the e2e servers run without it.
    const env = { ...process.env, DATABASE_URL: `file:${file}`, ADMIN_EMAIL: "", LOG_LEVEL: "warn" };
    execSync("pnpm exec prisma migrate deploy", { env, stdio: "pipe" });
    execSync("pnpm exec tsx --conditions=react-server prisma/seed.ts", { env, stdio: "pipe" });
    const out = execSync("pnpm exec tsx --conditions=react-server e2e/claim-admin.ts", { env, stdio: ["ignore", "pipe", "inherit"] });
    const { token, expiresAt } = JSON.parse(out.toString().trim().split("\n").pop()!) as { token: string; expiresAt: string };
    const state = {
      cookies: [
        {
          name: "vf_session",
          value: token,
          domain: "127.0.0.1",
          path: "/",
          expires: Math.floor(new Date(expiresAt).getTime() / 1000),
          httpOnly: true,
          secure: false,
          sameSite: "Lax" as const,
        },
      ],
      origins: [],
    };
    fs.writeFileSync(path.resolve(process.cwd(), stateFile), JSON.stringify(state, null, 2));
  }
}
