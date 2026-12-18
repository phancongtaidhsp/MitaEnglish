/**
 * Make an existing account an admin, from the server's shell (fallback when the setup code is
 * lost or the last admin was disabled):
 *
 *   pnpm admin:promote <email>
 *
 * Sets role ADMIN, re-enables the account and marks it claimed. Exits with code 1 when the email
 * is unknown, or when it is the unclaimed legacy owner (claim that one with the setup code).
 */
import "dotenv/config";
import { createPrismaClient } from "../src/server/db-factory";
import { closeWriteLockConnection } from "../src/server/write-lock";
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
    const result = await promoteAdmin(db, email);
    if (result.status === "not_found") {
      console.error(`No account with email ${email.trim().toLowerCase()}.`);
      process.exitCode = 1;
      return;
    }
    if (result.status === "legacy_unclaimed") {
      console.error(
        "This is the unclaimed legacy owner account; it cannot be promoted. Claim it instead: start the server, " +
          "copy the setup code printed on the console, and sign up on /register with that code. Nothing was changed.",
      );
      process.exitCode = 1;
      return;
    }
    const { user } = result;
    console.log(`${user.email} is now ${user.role} (id ${user.id}, enabled, claimed ${user.claimedAt?.toISOString()}).`);
  } finally {
    await db.$disconnect();
    await closeWriteLockConnection();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
