import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { AppError } from "@/server/errors";
import { ACHIEVEMENTS } from "@/lib/gamification";
import { CONTENT_SECTIONS, ROADMAP_CATEGORIES, ROADMAP_CATEGORY_DEFAULTS } from "@/lib/vocabulary/constants";
import { normalizedKey } from "@/lib/vocabulary/schema";
import type { ProvenanceMap } from "@/lib/vocabulary/sections";
import { revalidateAllContent, saveVocabularyTx } from "@/server/vocabulary/repository";
import { loadLinguisticReview, loadSeedEntries, type SeedEntryResult } from "./load-seed";

export interface SeedSummary {
  created: number;
  updated: number;
  unchanged: number;
  skippedEdited: number;
  /** Shared entries whose seed update would remove a sense that learners have cards for. */
  skippedInUse: { file: string; reason: string }[];
  invalid: { file: string; reason: string }[];
  /** Existing entries whose completeness/status changed when revalidated against the current rules. */
  revalidated: number;
}

function seedProvenance(): ProvenanceMap {
  const updatedAt = new Date().toISOString();
  return Object.fromEntries(CONTENT_SECTIONS.map((s) => [s, { source: "SEED", manual: false, updatedAt }])) as ProvenanceMap;
}

/**
 * Reference data: roadmap categories and achievements. Safe to run repeatedly.
 * Learner data (profiles, settings) is created per user, never by the seed.
 */
export async function seedReferenceData(db: PrismaClient) {
  for (const key of ROADMAP_CATEGORIES) {
    const def = ROADMAP_CATEGORY_DEFAULTS[key];
    await db.roadmapCategory.upsert({
      where: { key },
      create: { key, name: def.name, description: def.description, target: def.target, sortOrder: def.order, priority: 3 },
      update: { name: def.name, description: def.description },
    });
  }
  for (const a of ACHIEVEMENTS) {
    await db.achievement.upsert({
      where: { key: a.key },
      create: a,
      update: { name: a.name, description: a.description, icon: a.icon, sortOrder: a.sortOrder },
    });
  }
}

/**
 * Idempotent vocabulary seed. Writes only the shared library (`ownerScope "shared"`, `ownerId null`).
 * - New entries are created as SEED content.
 * - Existing seed entries are refreshed only if the learner has not edited them.
 * - Entries edited by the learner (manual provenance) or not from the seed are never touched.
 * - A learner's HUMAN_VERIFIED mark is kept on entries whose content did not change.
 * - An update that would delete a sense somebody has cards for is skipped (`skippedInUse`).
 * - Finally every entry is revalidated against the current completeness rules.
 */
export async function seedVocabulary(db: PrismaClient, entries: SeedEntryResult[] = loadSeedEntries()): Promise<SeedSummary> {
  const review = loadLinguisticReview();
  const summary: SeedSummary = { created: 0, updated: 0, unchanged: 0, skippedEdited: 0, skippedInUse: [], invalid: [], revalidated: 0 };

  for (const entry of entries) {
    if (!entry.doc || !entry.completeness?.ready) {
      summary.invalid.push({
        file: entry.file,
        reason: entry.structuralErrors[0] ?? entry.completeness?.errors[0]?.message ?? "invalid",
      });
      continue;
    }
    const doc = entry.doc;
    const key = normalizedKey(doc.headword);
    const verification = review[key]?.status ?? "UNREVIEWED";
    const existing = await db.vocabulary.findUnique({
      where: { ownerScope_normalizedKey: { ownerScope: "shared", normalizedKey: key } },
      select: { id: true, contentSource: true, fieldProvenance: true, updatedAt: true, verification: true },
    });

    if (existing) {
      const prov = (existing.fieldProvenance ?? {}) as ProvenanceMap;
      const edited = Object.values(prov).some((p) => p?.manual);
      if (existing.contentSource !== "SEED" || edited) {
        summary.skippedEdited++;
        continue;
      }
    }

    try {
      await db.$transaction(
        async (tx) => {
          if (existing) {
            const { rowToDocument, documentInclude } = await import("@/server/vocabulary/mapper");
            const row = await tx.vocabulary.findUnique({ where: { id: existing.id }, include: documentInclude });
            const current = row ? rowToDocument(row) : null;
            const strip = (d: unknown) => JSON.stringify(d, (k, v) => (k === "id" ? undefined : v));
            if (current && strip(current) === strip(doc)) {
              summary.unchanged++;
              // Never downgrade the learner's own verification of content that did not change.
              const keep = existing.verification === "HUMAN_VERIFIED" ? "HUMAN_VERIFIED" : verification;
              if (keep !== existing.verification) await tx.vocabulary.update({ where: { id: existing.id }, data: { verification: keep } });
              return;
            }
            // Keep sense ids (and therefore flashcards) aligned by position.
            const withIds = { ...doc, senses: doc.senses.map((s, i) => ({ ...s, id: current?.senses[i]?.id })) };
            await saveVocabularyTx(tx as Prisma.TransactionClient, "system", withIds, {
              id: existing.id,
              source: "SEED",
              provenance: seedProvenance(),
              verification,
            });
            summary.updated++;
          } else {
            await saveVocabularyTx(tx as Prisma.TransactionClient, "system", doc, {
              source: "SEED",
              provenance: seedProvenance(),
              verification,
            });
            summary.created++;
          }
        },
        { timeout: 60_000 },
      );
    } catch (error) {
      if (!(error instanceof AppError && error.code === "CONFLICT")) throw error;
      summary.skippedInUse.push({ file: entry.file, reason: error.message });
    }
  }
  // Every existing record (seed or not) is revalidated so rule changes are reflected in its status.
  summary.revalidated = (await revalidateAllContent(db)).changed;
  return summary;
}
