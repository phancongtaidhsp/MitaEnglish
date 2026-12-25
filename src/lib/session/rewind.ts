/** The parts of a session item that decide whether "Restart" reopens it. */
export interface RewindItem {
  id: string;
  kind: string;
  status: string;
  vocabularyId: string | null;
  result: unknown;
}

/**
 * Ids of the items "Restart" reopens (sets PENDING again): finished ones, except those that must stay
 * closed — words the learner marked "I already know this" (and the items skipped with them) and items
 * skipped because their word is no longer available. Recorded reviews and answers are kept.
 */
export function itemsToReopen(items: readonly RewindItem[]): string[] {
  const known = new Set(
    items
      .filter((i) => i.kind === "INTRODUCE" && i.status === "DONE" && (i.result as { known?: boolean } | null)?.known && i.vocabularyId)
      .map((i) => i.vocabularyId!),
  );
  return items
    .filter((i) => i.status !== "PENDING")
    .filter((i) => !(i.vocabularyId && known.has(i.vocabularyId)))
    .filter((i) => !(i.result as { unavailable?: boolean } | null)?.unavailable)
    .map((i) => i.id);
}
