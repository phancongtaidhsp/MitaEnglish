/**
 * Moving back in a learning session ("Back" to the previous step, "Restart" from the beginning).
 *
 * A session is an ordered list of items; the current item is the first PENDING one, and a step is a run
 * of consecutive items with the same `step`. Rewinding reopens items (sets them PENDING again) so the
 * learner goes through them once more. Reviews and answers already recorded are kept: they happened.
 */

export interface RewindItem {
  id: string;
  step: string;
  kind: string;
  status: string;
  vocabularyId: string | null;
  result: unknown;
}

/** Index of the current item: the first pending one, or `items.length` when everything is done. */
export function currentIndex(items: readonly RewindItem[]): number {
  const i = items.findIndex((x) => x.status === "PENDING");
  return i === -1 ? items.length : i;
}

/** Start index of the step (run of equal `step`) that contains `index`. */
function runStart(items: readonly RewindItem[], index: number): number {
  let i = index;
  while (i > 0 && items[i - 1]!.step === items[index]!.step) i--;
  return i;
}

/**
 * Where "Back" goes: the start of the step before the current one. Spaced-repetition review blocks are
 * passed over (those reviews are scheduled, not repeated on demand). Null when there is no earlier step.
 */
export function previousStepStart(items: readonly RewindItem[]): number | null {
  const current = currentIndex(items);
  // When everything is done, "previous" is the last step.
  let boundary = current < items.length ? runStart(items, current) : items.length;
  while (boundary > 0) {
    const start = runStart(items, boundary - 1);
    if (items[start]!.step !== "REVIEW") return start;
    boundary = start;
  }
  return null;
}

/**
 * Ids of the items in [from, to) to reopen: finished ones, except those that must stay closed —
 * words the learner marked "I already know this" (and the items skipped with them) and items skipped
 * because their word is no longer available.
 */
export function itemsToReopen(items: readonly RewindItem[], from: number, to: number): string[] {
  const known = new Set(
    items
      .filter((i) => i.kind === "INTRODUCE" && i.status === "DONE" && (i.result as { known?: boolean } | null)?.known && i.vocabularyId)
      .map((i) => i.vocabularyId!),
  );
  return items
    .slice(from, to)
    .filter((i) => i.status !== "PENDING")
    .filter((i) => !(i.vocabularyId && known.has(i.vocabularyId)))
    .filter((i) => !(i.result as { unavailable?: boolean } | null)?.unavailable)
    .map((i) => i.id);
}
