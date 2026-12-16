/**
 * E2E only: claims the legacy owner of the database in DATABASE_URL as `E2E_ADMIN` with a
 * freshly generated setup code, then opens a session for it and prints `{ token, expiresAt }`
 * as JSON. Runs from global-setup before the web servers start, so it never races with the
 * setup-code rotation in `src/instrumentation.ts`.
 *
 *   DATABASE_URL=file:./e2e/.data/e2e.db tsx --conditions=react-server e2e/claim-admin.ts
 */
import { registerWithPassword } from "../src/server/auth/accounts";
import { createSession } from "../src/server/auth/session";
import { ensureSetupCode } from "../src/server/auth/setup-code";
import { prisma } from "../src/server/db";
import { E2E_ADMIN } from "./accounts";

async function main() {
  const setupCode = await ensureSetupCode();
  if (!setupCode) throw new Error("The legacy owner is already claimed in this database.");
  const { userId, claimedLegacy } = await registerWithPassword({ ...E2E_ADMIN, setupCode });
  if (!claimedLegacy) throw new Error("The e2e admin did not claim the legacy owner.");
  const { token, expiresAt } = await createSession(userId, "e2e global-setup");
  process.stdout.write(JSON.stringify({ token, expiresAt: expiresAt.toISOString() }));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
