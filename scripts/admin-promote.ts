/**
 * Make an existing account an admin. This is the only way to create an administrator (decision #45):
 * the person signs up on /register, then someone with access to the server runs
 *
 *   pnpm admin:promote <email>
 *
 * (on the AWS server: `docker compose -f /opt/vocabflow/compose.yaml exec app pnpm admin:promote <email>`).
 * Sets role ADMIN, re-enables the account and marks it claimed. Exits with code 1 when the email
 * is unknown, or when it is the unclaimed legacy-owner placeholder.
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
        "This is the placeholder account for data from before multi-user accounts; it cannot be promoted. " +
          "Sign up on /register with your own email, then promote that account. Nothing was changed.",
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
