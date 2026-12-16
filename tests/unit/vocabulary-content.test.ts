import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assessCompleteness } from "@/lib/vocabulary/completeness";
import { makeCloze, missingHighlights, segmentText } from "@/lib/vocabulary/highlight";
import { draftDocument, normalizedKey, parseVocabularyDocument, type VocabularyDocument } from "@/lib/vocabulary/schema";
import { applySection, changedSections, mergeGenerated, updateProvenance } from "@/lib/vocabulary/sections";

const mitigate = (): VocabularyDocument =>
  parseVocabularyDocument(
    JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../content/seed/entries/workplace/mitigate.json"), "utf8")),
  );

describe("vocabulary completeness validation", () => {
  it("accepts the complete reference entry as READY", () => {
    const report = assessCompleteness(mitigate());
    expect(report.errors).toEqual([]);
    expect(report.ready).toBe(true);
    expect(report.score).toBe(100);
  });

  it("marks a bare draft as incomplete with section-level issues", () => {
    const report = assessCompleteness(draftDocument("serendipity"));
    expect(report.ready).toBe(false);
    const sections = new Set(report.errors.map((e) => e.section));
    expect(sections).toContain("pronunciation");
    expect(sections).toContain("meaning");
    expect(sections).toContain("examples");
  });

  it("requires IPA for both accents, in slashes with IPA symbols", () => {
    const doc = mitigate();
    doc.pronunciation.us = "mitigate";
    const report = assessCompleteness(doc);
    expect(report.errors.some((e) => e.path === "pronunciation.us")).toBe(true);
  });

  it("requires at least three complete synonyms unless an exception is justified", () => {
    const doc = mitigate();
    doc.senses[0]!.synonyms = doc.senses[0]!.synonyms.slice(0, 2);
    expect(assessCompleteness(doc).ready).toBe(false);
    doc.senses[0]!.synonymException = "Only two accurate synonyms exist for this sense.";
    expect(assessCompleteness(doc).ready).toBe(true);
  });

  it("requires at least two workplace examples per sense", () => {
    const doc = mitigate();
    doc.senses[0]!.examples = doc.senses[0]!.examples.filter((e) => e.kind !== "WORKPLACE").concat(
      doc.senses[0]!.examples.find((e) => e.kind === "WORKPLACE")!,
    );
    const report = assessCompleteness(doc);
    expect(report.errors.some((e) => e.message.includes("workplace"))).toBe(true);
  });

  it("requires IELTS speaking and writing examples", () => {
    const doc = mitigate();
    doc.senses[0]!.examples = doc.senses[0]!.examples.filter((e) => e.kind !== "IELTS_WRITING");
    expect(assessCompleteness(doc).errors.some((e) => e.message.includes("IELTS Writing"))).toBe(true);
  });

  it("requires highlights that actually occur in the example sentence", () => {
    const doc = mitigate();
    doc.senses[0]!.examples[0]!.highlights = ["mitigation"];
    expect(assessCompleteness(doc).errors.some((e) => e.message.includes("Highlight not found"))).toBe(true);
  });

  it("rejects circular definitions", () => {
    const doc = mitigate();
    doc.senses[0]!.definitionEn = "To mitigate something.";
    expect(assessCompleteness(doc).errors.some((e) => e.message.includes("circular"))).toBe(true);
  });

  it("requires verb conjugations and transitivity for verbs", () => {
    const doc = mitigate();
    doc.senses[0]!.grammar.verbForms = null;
    expect(assessCompleteness(doc).errors.some((e) => e.path.endsWith("verbForms"))).toBe(true);
  });
});

describe("sense separation", () => {
  it("validates each sense independently", () => {
    const doc = mitigate();
    const second = structuredClone(doc.senses[0]!);
    second.meaningVi = "";
    second.examples = [];
    doc.senses.push(second);
    const report = assessCompleteness(doc);
    expect(report.ready).toBe(false);
    expect(report.errors.every((e) => !e.path.startsWith("senses[0]"))).toBe(true);
    expect(report.errors.some((e) => e.path.startsWith("senses[1]"))).toBe(true);
  });
});

describe("highlighting", () => {
  it("matches whole words only, case-insensitively", () => {
    expect(missingHighlights("We need to act fast to reduce the impact.", ["act"])).toEqual([]);
    expect(missingHighlights("The impact was huge.", ["act"])).toEqual(["act"]);
    expect(segmentText("Mitigate risks early.", ["mitigate"])).toEqual([
      { text: "Mitigate", highlighted: true },
      { text: " risks early.", highlighted: false },
    ]);
  });

  it("supports separable phrasal verbs", () => {
    const cloze = makeCloze("I finally figured it out after lunch.", ["figured", "out"]);
    expect(cloze).toEqual({ cloze: "I finally _____ it _____ after lunch.", answers: ["figured", "out"] });
  });
});

describe("sections and provenance", () => {
  it("detects changed sections", () => {
    const before = mitigate();
    const after = structuredClone(before);
    after.mnemonic = "New tip";
    after.senses[0]!.synonyms[0]!.note = "Changed note";
    expect(changedSections(before, after).sort()).toEqual(["mnemonic", "synonyms"]);
  });

  it("preserves manually edited sections during AI merges", () => {
    const existing = mitigate();
    const generated = structuredClone(existing);
    generated.mnemonic = "AI mnemonic";
    generated.senses[0]!.definitionEn = "AI definition";
    const provenance = updateProvenance({}, ["mnemonic"], "MANUAL");
    const merged = mergeGenerated(existing, generated, provenance);
    expect(merged.doc.mnemonic).toBe(existing.mnemonic);
    expect(merged.preserved).toContain("mnemonic");
    expect(merged.doc.senses[0]!.definitionEn).toBe("AI definition");
    const overwritten = mergeGenerated(existing, generated, provenance, { overwrite: ["mnemonic"] });
    expect(overwritten.doc.mnemonic).toBe("AI mnemonic");
  });

  it("applies per-sense sections without mixing senses", () => {
    const base = draftDocument("test");
    const src = mitigate();
    const out = applySection(parseVocabularyDocument({ headword: "test", senses: [{ partOfSpeech: "VERB" }] }), src, "collocations");
    expect(out.senses[0]!.collocations).toHaveLength(src.senses[0]!.collocations.length);
    expect(base.senses).toHaveLength(0);
  });
});

describe("duplicate prevention keys", () => {
  it("normalises case, whitespace and quotes", () => {
    expect(normalizedKey("  Take  into Account ")).toBe("take into account");
    expect(normalizedKey("It’s up to you")).toBe("it's up to you");
  });
});
