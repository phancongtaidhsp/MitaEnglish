import { describe, expect, it } from "vitest";
import { buildSeedQualityReport, loadSeedEntries } from "@/server/seed/load-seed";
import { ROADMAP_CATEGORIES } from "@/lib/vocabulary/constants";

describe("seed data", () => {
  const results = loadSeedEntries();
  const report = buildSeedQualityReport(results);

  it("contains at least 100 entries", () => {
    expect(report.totalEntries).toBeGreaterThanOrEqual(100);
  });

  it("has no structurally invalid or incomplete entries", () => {
    expect(report.structurallyInvalid).toEqual([]);
    expect(report.incomplete).toEqual([]);
    expect(report.completeEntries).toBe(report.totalEntries);
  });

  it("has no duplicate headwords or duplicate example sentences", () => {
    expect(report.duplicates).toEqual([]);
    expect(report.duplicateSentences).toEqual([]);
  });

  it("covers every roadmap category", () => {
    for (const c of ROADMAP_CATEGORIES) expect(report.categoryDistribution[c] ?? 0).toBeGreaterThanOrEqual(15);
  });

  it("includes the required core vocabulary", () => {
    const words = new Set(results.map((r) => r.doc?.headword.toLowerCase()));
    for (const w of [
      "mitigate",
      "encounter",
      "take into account",
      "look into",
      "identify the root cause",
      "have a significant impact on",
      "prioritize",
    ]) {
      expect(words.has(w)).toBe(true);
    }
  });

  it("marks every CEFR level as an estimate", () => {
    expect(results.every((r) => r.doc?.cefrSource === "ESTIMATED")).toBe(true);
  });
});
