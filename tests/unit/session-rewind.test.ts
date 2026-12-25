import { describe, expect, it } from "vitest";
import { itemsToReopen, type RewindItem } from "@/lib/session/rewind";

let n = 0;
const item = (step: string, status = "DONE", extra: Partial<RewindItem> = {}): RewindItem => ({
  id: `i${++n}`,
  kind: step === "NEW" ? "INTRODUCE" : "EXERCISE",
  status,
  vocabularyId: null,
  result: null,
  ...extra,
});

describe("session restart", () => {
  it("keeps known words and unavailable items closed", () => {
    const items = [
      item("NEW", "DONE", { vocabularyId: "a", result: { known: true } }),
      item("NEW", "DONE", { vocabularyId: "b" }),
      item("RETRIEVAL", "SKIPPED", { vocabularyId: "a" }),
      item("RETRIEVAL", "SKIPPED", { vocabularyId: "c", result: { unavailable: true } }),
      item("RETRIEVAL", "SKIPPED", { vocabularyId: "b" }),
    ];
    expect(itemsToReopen(items)).toEqual([items[1]!.id, items[4]!.id]);
  });
});
