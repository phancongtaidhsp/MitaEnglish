import { buildCardView } from "@/server/session/card-view";
import { getVocabularyView } from "@/server/vocabulary/queries";
import { getIntervalPreview, getNextDueCard, type QueueOptions } from "./review-service";

/** The next card to review, rendered for the flashcard UI. */
export async function getReviewCard(opts: QueueOptions = {}) {
  const next = await getNextDueCard(opts);
  if (!next.card) {
    return {
      card: null,
      remaining: 0,
      waitingLearning: next.waitingLearning,
      nextWaitingDue: next.nextWaitingDue?.toISOString() ?? null,
      summary: next.summary,
    };
  }
  const c = next.card;
  const vocabulary = await getVocabularyView(c.vocabularyId);
  const senseIndex = Math.max(
    0,
    vocabulary.doc.senses.findIndex((s) => s.id === c.senseId),
  );
  const view = buildCardView({ cardId: c.id, kind: c.kind, reps: c.reps, doc: vocabulary.doc, senseIndex });
  return {
    card: {
      cardId: c.id,
      version: c.version,
      kind: c.kind,
      state: c.state,
      reps: c.reps,
      lapses: c.lapses,
      isLeech: c.isLeech,
      ...view,
      intervals: await getIntervalPreview(c),
      vocabulary,
    },
    remaining: next.remaining,
    waitingLearning: next.waitingLearning,
    nextWaitingDue: next.nextWaitingDue?.toISOString() ?? null,
    summary: next.summary,
  };
}

export type ReviewCardPayload = NonNullable<Awaited<ReturnType<typeof getReviewCard>>["card"]>;
