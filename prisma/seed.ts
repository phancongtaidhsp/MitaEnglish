/**
 * Idempotent database seed: reference data + validated seed vocabulary.
 * Run with `pnpm db:seed` (safe to run any number of times).
 */
import "dotenv/config";
import { createPrismaClient } from "../src/server/db-factory";
import { closeWriteLockConnection } from "../src/server/write-lock";
import { seedReferenceData, seedVocabulary } from "../src/server/seed/run-seed";

async function main() {
  const db = createPrismaClient();
  try {
    await seedReferenceData(db);
    const summary = await seedVocabulary(db);
    console.log(
      `Seed complete: ${summary.created} created, ${summary.updated} updated, ${summary.unchanged} unchanged, ` +
        `${summary.skippedEdited} kept (edited by you), ${summary.skippedInUse.length} kept (senses in use), ` +
        `${summary.invalid.length} invalid, ` +
        `${summary.revalidated} revalidated.`,
    );
    for (const i of summary.invalid) console.warn(`  skipped ${i.file}: ${i.reason}`);
    for (const i of summary.skippedInUse) console.warn(`  kept ${i.file}: ${i.reason}`);
    if (summary.invalid.length > 0) process.exitCode = 1;
  } finally {
    await db.$disconnect();
    await closeWriteLockConnection();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
