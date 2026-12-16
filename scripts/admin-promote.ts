/**
 * Make an existing account an admin, from the server's shell (fallback when the setup code is
 * lost or the last admin was disabled):
 *
 *   pnpm admin:promote <email>
 *
 * Sets role ADMIN, re-enables the account and marks it claimed. Exits with code 1 when the email
 * is unknown.
 */
import "dotenv/config";
import { createPrismaClient } from "../src/server/db-factory";
import { promoteAdmin } from "../src/server/auth/promote";

async function main() {
  const email = process.argv[2];
  if (!email) {
    console.error("Usage: pnpm admin:promote <email>");
    process.exitCode = 1;
    return;
  }
  const db = createPrismaClient();
  try {
    const user = await promoteAdmin(db, email);
    if (!user) {
      console.error(`No account with email ${email.trim().toLowerCase()}.`);
      process.exitCode = 1;
      return;
    }
    console.log(`${user.email} is now ${user.role} (id ${user.id}, enabled, claimed ${user.claimedAt?.toISOString()}).`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
