/**
 * E2E only: signs up `E2E_ADMIN` on the database in DATABASE_URL and makes it an administrator the
 * way an operator does (`pnpm admin:promote`), then opens a session for it and prints
 * `{ token, expiresAt }` as JSON. Runs from global-setup before the web servers start.
 *
 *   DATABASE_URL=file:./e2e/.data/e2e.db tsx --conditions=react-server e2e/claim-admin.ts
 */
import { registerWithPassword } from "../src/server/auth/accounts";
import { promoteAdmin } from "../src/server/auth/promote";
import { createSession } from "../src/server/auth/session";
import { closeWriteLockConnection, prisma } from "../src/server/db";
import { E2E_ADMIN } from "./accounts";

async function main() {
  const { userId } = await registerWithPassword(E2E_ADMIN);
  const promoted = await promoteAdmin(prisma, E2E_ADMIN.email);
  if (promoted.status !== "promoted") throw new Error(`The e2e admin could not be promoted (${promoted.status}).`);
  const { token, expiresAt } = await createSession(userId, "e2e global-setup");
  process.stdout.write(JSON.stringify({ token, expiresAt: expiresAt.toISOString() }));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await closeWriteLockConnection();
  });
