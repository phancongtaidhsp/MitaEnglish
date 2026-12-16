import { describe, expect, it } from "vitest";
import { computePathProgress, normalizeSteps, type PathVocabRow } from "@/server/roadmap/path-progress";

const v = (id: string, categoryKey: string | null, topicName: string | null, ready: boolean, learned: boolean): PathVocabRow => ({
  id,
  categoryKey,
  topicName,
  ready,
  learned,
});

const categories = [
  { key: "WORKPLACE", name: "Workplace", enabled: true },
  { key: "SOFTWARE_ENGINEERING", name: "Software engineering", enabled: false },
];

describe("learning path progress", () => {
  const vocab = [
    v("a", "WORKPLACE", "Meetings", true, true),
    v("b", "WORKPLACE", "Meetings", true, true),
    v("c", "WORKPLACE", "Feedback", true, false),
    v("d", "WORKPLACE", "Feedback", false, false), // draft: not learnable
    v("e", "SOFTWARE_ENGINEERING", "Incidents", true, false), // category disabled
  ];

  it("derives per-step status, unique totals and the next learnable step", () => {
    const p = computePathProgress(
      {
        id: "p-1",
        name: "Mine",
        steps: [
          { type: "topic", value: "Meetings" },
          { type: "topic", value: "Incidents" },
          { type: "category", value: "WORKPLACE" },
          { type: "topic", value: "Gone" },
        ],
      },
      vocab,
      categories,
      "p-1",
    );
    expect(p.active).toBe(true);
    expect(p.steps.map((s) => s.status)).toEqual(["complete", "waiting", "available", "empty"]);
    expect(p.steps[2]).toMatchObject({ label: "Workplace", categoryKey: "WORKPLACE", total: 4, learned: 2, available: 1 });
    expect(p.steps[1]).toMatchObject({ categoryKey: "SOFTWARE_ENGINEERING", available: 0 });
    expect(p.nextStepIndex).toBe(2);
    // Meetings entries are counted once even though the category step includes them.
    expect(p.total).toBe(5);
    expect(p.learned).toBe(2);
    expect(p.complete).toBe(false);
  });

  it("is complete when every step is fully learned", () => {
    const p = computePathProgress({ id: "p-2", name: "Done", steps: [{ type: "topic", value: "Meetings" }] }, vocab, categories, null);
    expect(p.complete).toBe(true);
    expect(p.nextStepIndex).toBeNull();
    expect(p.active).toBe(false);
  });

  it("normalises steps: trims, removes duplicates and empty values", () => {
    expect(
      normalizeSteps([
        { type: "topic", value: " Meetings " },
        { type: "topic", value: "meetings" },
        { type: "category", value: "Meetings" },
        { type: "topic", value: "  " },
      ]),
    ).toEqual([
      { type: "topic", value: "Meetings" },
      { type: "category", value: "Meetings" },
    ]);
  });
});
