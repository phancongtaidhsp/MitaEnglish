import { prisma } from "@/server/db";
import { TABLES } from "@/server/backup/service";
import { seedReferenceData, seedVocabulary } from "@/server/seed/run-seed";
import { loadSeedEntries } from "@/server/seed/load-seed";

/** Wipe every table in the isolated integration database. */
export async function resetDatabase() {
  for (const t of [...TABLES].reverse()) {
    await (prisma as unknown as Record<string, { deleteMany: () => Promise<unknown> }>)[t.name]!.deleteMany();
  }
  await prisma.aIResponseCache.deleteMany();
}

/** Reset and seed reference data plus `count` seed vocabulary entries. */
export async function seedTestData(count = 24) {
  await resetDatabase();
  await seedReferenceData(prisma);
  const all = loadSeedEntries();
  // Always include the reference entry "mitigate", then fill up to `count`.
  const entries = [all.find((e) => e.doc?.headword === "mitigate")!, ...all.filter((e) => e.doc?.headword !== "mitigate")].slice(0, count);
  await seedVocabulary(prisma, entries);
  return entries;
}

export async function vocabId(headword: string) {
  const v = await prisma.vocabulary.findFirstOrThrow({ where: { headword } });
  return v.id;
}

let counter = 0;
export const requestId = (prefix = "req") => `${prefix}-${Date.now()}-${++counter}`;
