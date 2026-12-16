import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assessCompleteness } from "@/lib/vocabulary/completeness";
import { buildLearningTimeline, displayAnswer, overallAccuracy } from "@/lib/vocabulary/history";
import { draftDocument, parseVocabularyDocument, type VocabularyDocument } from "@/lib/vocabulary/schema";
import { changedSections, fillMissing, type ProvenanceMap } from "@/lib/vocabulary/sections";

const mitigate = (): VocabularyDocument =>
  parseVocabularyDocument(
    JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../content/seed/entries/workplace/mitigate.json"), "utf8")),
  );

/** What a flat CSV row produces: one sense, a meaning, one example. */
const flatRow = (headword: string) =>
  parseVocabularyDocument({
    headword,
    cefr: "A2",
    topic: "Imported topic",
    pronunciation: { uk: "/x/", us: null },
    senses: [
      {
        partOfSpeech: "PHRASE",
        meaningVi: "nghĩa từ CSV",
        definitionEn: "csv definition",
        examples: [{ kind: "WORKPLACE", context: "Imported", en: "A csv example.", vi: "", highlights: [] }],
      },
    ],
  });

describe("fill-only merge keeps example sentences and their translations together", () => {
  it("does not copy a translation or highlights from a different collocation example", () => {
    const existing = mitigate();
    const col = existing.senses[0]!.collocations[0]!;
    existing.senses[0]!.collocations[0] = { ...col, exampleVi: "", highlights: [] };
    const incoming = mitigate();
    incoming.senses[0]!.collocations[0] = {
      ...col,
      example: "A completely different sentence.",
      exampleVi: "Một câu khác.",
      highlights: ["different"],
    };
    const merged = fillMissing(existing, incoming).doc.senses[0]!.collocations[0]!;
    expect(merged.example).toBe(col.example);
    expect(merged.exampleVi).toBe("");
    expect(merged.highlights).toEqual([]);
    // Same sentence: the translation may be filled.
    incoming.senses[0]!.collocations[0] = { ...col };
    expect(fillMissing(existing, incoming).doc.senses[0]!.collocations[0]!.exampleVi).toBe(col.exampleVi);
  });
});

describe("fill-only merge (import merge / bulk AI completion)", () => {
  it("never changes a complete entry when merging a flat CSV row", () => {
    const existing = mitigate();
    const merged = fillMissing(existing, flatRow("mitigate"));
    expect(merged.applied).toEqual([]);
    expect(changedSections(existing, merged.doc)).toEqual([]);
    expect(merged.doc).toEqual(existing);
    expect(assessCompleteness(merged.doc).ready).toBe(true);
  });

  it("fills only blank fields and empty sections of a draft", () => {
    const existing = draftDocument("serendipity");
    existing.cefr = "C1";
    existing.senses = [
      parseVocabularyDocument({ headword: "x", senses: [{ partOfSpeech: "NOUN", meaningVi: "sự tình cờ may mắn" }] }).senses[0]!,
    ];
    const incoming = mitigate();
    const merged = fillMissing(existing, incoming);
    expect(merged.doc.cefr).toBe("C1"); // learner choice kept
    expect(merged.doc.senses[0]!.meaningVi).toBe("sự tình cờ may mắn"); // existing meaning kept
    expect(merged.doc.senses[0]!.definitionEn).toBe(incoming.senses[0]!.definitionEn); // blank filled
    expect(merged.doc.senses[0]!.synonyms).toEqual(incoming.senses[0]!.synonyms); // empty list filled
    expect(merged.doc.pronunciation).toEqual(incoming.pronunciation);
    expect(merged.applied).toEqual(expect.arrayContaining(["pronunciation", "meaning", "synonyms", "examples"]));
  });

  it("appends to failing sections without removing or rewriting existing items", () => {
    const existing = mitigate();
    const kept = existing.senses[0]!.examples.slice(0, 1);
    existing.senses[0]!.examples = structuredClone(kept);
    const incoming = mitigate();
    incoming.senses[0]!.examples = incoming.senses[0]!.examples.map((e, i) => (i === 0 ? { ...e, vi: "REWRITTEN" } : e));
    const filled = fillMissing(existing, incoming, { appendTo: ["examples"] });
    expect(filled.doc.senses[0]!.examples[0]).toEqual(kept[0]); // existing example untouched
    expect(filled.doc.senses[0]!.examples.length).toBe(incoming.senses[0]!.examples.length);
    // Without appendTo, a non-empty list is left alone.
    expect(fillMissing(existing, incoming).doc.senses[0]!.examples).toEqual(kept);
  });

  it("never touches manually edited sections, even to append", () => {
    const existing = mitigate();
    existing.senses[0]!.synonyms = existing.senses[0]!.synonyms.slice(0, 1);
    const provenance: ProvenanceMap = { synonyms: { source: "MANUAL", manual: true, updatedAt: new Date().toISOString() } };
    const merged = fillMissing(existing, mitigate(), { appendTo: ["synonyms"], provenance });
    expect(merged.doc.senses[0]!.synonyms).toHaveLength(1);
    expect(merged.applied).not.toContain("synonyms");
  });

  it("respects the allowed section list", () => {
    const existing = draftDocument("serendipity");
    const merged = fillMissing(existing, mitigate(), { sections: ["pronunciation"] });
    expect(merged.applied).toEqual(["pronunciation"]);
    expect(merged.doc.senses).toEqual([]);
  });
});

describe("learning history helpers", () => {
  it("resolves legacy option-index answers to option text", () => {
    const prompt = { data: { options: ["alleviate", "aggravate", "ignore"] } };
    expect(displayAnswer("1", prompt)).toBe("aggravate");
    expect(displayAnswer("7", prompt)).toBe("option 8");
    expect(displayAnswer("aggravate", prompt)).toBe("aggravate");
    expect(displayAnswer("3", { data: {} })).toBe("3");
    expect(displayAnswer(null, prompt)).toBeNull();
  });

  it("orders milestones, reviews and attempts newest first", () => {
    const events = buildLearningTimeline(
      {
        createdAt: "2026-01-01T00:00:00.000Z",
        introducedAt: "2026-01-02T00:00:00.000Z",
        knownAt: null,
        weakSince: "2026-01-05T00:00:00.000Z",
        recoveredAt: null,
      },
      [{ id: "r1", kind: "RECOGNITION", rating: 1, reviewedAt: "2026-01-04T00:00:00.000Z" }],
      [{ id: "a1", type: "MCQ_WORD", isCorrect: true, createdAt: "2026-01-03T00:00:00.000Z" }],
    );
    expect(events.map((e) => e.kind)).toEqual(["milestone", "review", "attempt", "milestone", "milestone"]);
    expect(events[0]!.label).toMatch(/weak/i);
    expect(events[1]!.tone).toBe("bad");
  });

  it("computes overall accuracy weighted by review counts", () => {
    expect(overallAccuracy({ recognitionAccuracy: 1, productionAccuracy: 0.5, recognitionReviews: 3, productionReviews: 1 })).toBeCloseTo(
      0.875,
    );
    expect(overallAccuracy({ recognitionAccuracy: null, productionAccuracy: 0.4, recognitionReviews: 0, productionReviews: 2 })).toBe(0.4);
    expect(
      overallAccuracy({ recognitionAccuracy: null, productionAccuracy: null, recognitionReviews: 0, productionReviews: 0 }),
    ).toBeNull();
  });
});
