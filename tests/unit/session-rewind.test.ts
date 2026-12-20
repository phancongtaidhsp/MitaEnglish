import { describe, expect, it } from "vitest";
import { currentIndex, itemsToReopen, previousStepStart, type RewindItem } from "@/lib/session/rewind";

let n = 0;
const item = (step: string, status = "DONE", extra: Partial<RewindItem> = {}): RewindItem => ({
  id: `i${++n}`,
  step,
  kind: step === "NEW" ? "INTRODUCE" : "EXERCISE",
  status,
  vocabularyId: null,
  result: null,
  ...extra,
});

describe("session rewind", () => {
  it("goes back from Immediate recall to the start of New vocabulary", () => {
    const items = [item("REVIEW"), item("NEW"), item("NEW"), item("RETRIEVAL"), item("RETRIEVAL", "PENDING"), item("CONTEXT", "PENDING")];
    expect(currentIndex(items)).toBe(4);
    expect(previousStepStart(items)).toBe(1);
    // The new-vocabulary items and the recall item already answered are reopened.
    expect(itemsToReopen(items, 1, 4)).toEqual([items[1]!.id, items[2]!.id, items[3]!.id]);
  });

  it("passes over review blocks and has nothing before the first step", () => {
    const items = [item("WARM_UP"), item("REVIEW"), item("NEW", "PENDING")];
    expect(previousStepStart(items)).toBe(0);
    expect(previousStepStart([item("REVIEW"), item("NEW", "PENDING")])).toBeNull();
    expect(previousStepStart([item("NEW", "PENDING")])).toBeNull();
  });

  it("treats the last step as previous when everything is done", () => {
    const items = [item("NEW"), item("RETRIEVAL"), item("RETRIEVAL")];
    expect(currentIndex(items)).toBe(3);
    expect(previousStepStart(items)).toBe(1);
  });

  it("keeps known words and unavailable items closed", () => {
    const items = [
      item("NEW", "DONE", { vocabularyId: "a", result: { known: true } }),
      item("NEW", "DONE", { vocabularyId: "b" }),
      item("RETRIEVAL", "SKIPPED", { vocabularyId: "a" }),
      item("RETRIEVAL", "SKIPPED", { vocabularyId: "c", result: { unavailable: true } }),
      item("RETRIEVAL", "SKIPPED", { vocabularyId: "b" }),
    ];
    expect(itemsToReopen(items, 0, items.length)).toEqual([items[1]!.id, items[4]!.id]);
  });
});
