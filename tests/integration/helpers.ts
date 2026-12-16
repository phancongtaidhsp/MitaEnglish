import { prisma } from "@/server/db";
import { getSessionState, performItemAction } from "@/server/session/service";
import type { ItemPayload } from "@/server/session/types";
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

/** Answer the current item using the stored answer key; `wrong` answers objective items incorrectly. */
export async function answerCurrent(sessionId: string, wrong = false) {
  const state = await getSessionState(sessionId);
  const current = state.current;
  if (!current) return false;
  const item = await prisma.learningSessionItem.findUniqueOrThrow({ where: { id: current.id } });
  const payload = item.payload as unknown as ItemPayload;
  if (payload.kind === "INTRODUCE") {
    await performItemAction(sessionId, item.id, { action: "complete" });
  } else if (payload.kind === "FLASHCARD") {
    await performItemAction(sessionId, item.id, { action: "review", rating: wrong ? 1 : 3, clientRequestId: requestId() });
  } else if (payload.kind === "REVIEW_BLOCK") {
    const block = (current as { reviewBlock?: { done: boolean; card?: { cardId: string } } }).reviewBlock!;
    if (block.done || !block.card) await performItemAction(sessionId, item.id, { action: "finish-block" });
    else
      await performItemAction(sessionId, item.id, { action: "review", rating: 3, cardId: block.card.cardId, clientRequestId: requestId() });
  } else {
    const p = payload.exercise.private;
    if (p.kind === "subjective") {
      if (item.optional) await performItemAction(sessionId, item.id, { action: "skip" });
      else await performItemAction(sessionId, item.id, { action: "self", correct: !wrong, clientRequestId: requestId() });
      return true;
    }
    const answer =
      p.kind === "choice"
        ? wrong
          ? (p.correctIndex + 1) % 4
          : p.correctIndex
        : p.kind === "text"
          ? wrong
            ? "zzzz"
            : p.accepted[0]
          : p.kind === "blanks"
            ? p.accepted.map((a) => (wrong ? "zzzz" : a[0]))
            : p.kind === "sentence"
              ? wrong
                ? "zzzz"
                : p.accepted[0]
              : p.pairs;
    await performItemAction(sessionId, item.id, { action: "answer", answer, clientRequestId: requestId() });
  }
  return true;
}
