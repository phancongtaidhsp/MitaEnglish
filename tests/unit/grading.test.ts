import { describe, expect, it } from "vitest";
import {
  damerauLevenshtein,
  diffWords,
  gradeSentence,
  gradeTextAnswer,
  normalizeAnswer,
  spellingVariants,
  typoAllowance,
} from "@/lib/practice/grading";

describe("answer normalisation", () => {
  it("normalises case, quotes, dashes, punctuation and whitespace", () => {
    expect(normalizeAnswer("  Trade‑Off! ")).toBe("trade off");
    expect(normalizeAnswer("It’s  up to YOU.")).toBe("it's up to you");
    expect(normalizeAnswer("“Hello,” she said.")).toBe("hello she said");
  });
});

describe("Damerau–Levenshtein", () => {
  it("counts transpositions as one edit", () => {
    expect(damerauLevenshtein("mitigate", "mitigtae")).toBe(1);
    expect(damerauLevenshtein("kitten", "sitting")).toBe(3);
  });
});

describe("typo tolerance", () => {
  it("scales allowance with length and mode", () => {
    expect(typoAllowance(3, "LENIENT")).toBe(0);
    expect(typoAllowance(6, "LENIENT")).toBe(1);
    expect(typoAllowance(10, "LENIENT")).toBe(2);
    expect(typoAllowance(10, "STRICT")).toBe(1);
    expect(typoAllowance(10, "OFF")).toBe(0);
  });
});

describe("text grading", () => {
  const accepted = ["mitigate"];
  it("accepts exact and normalised answers", () => {
    expect(gradeTextAnswer("mitigate", accepted, { tolerance: "LENIENT" })).toMatchObject({ correct: true, method: "EXACT" });
    expect(gradeTextAnswer(" Mitigate. ", accepted, { tolerance: "LENIENT" })).toMatchObject({ correct: true, method: "NORMALIZED" });
  });
  it("accepts alternatives", () => {
    expect(gradeTextAnswer("prioritise", ["prioritize", "prioritise"], { tolerance: "OFF" })).toMatchObject({
      correct: true,
      method: "ALTERNATIVE",
    });
  });
  it("accepts small typos when tolerance allows", () => {
    expect(gradeTextAnswer("mitigtae", accepted, { tolerance: "LENIENT" })).toMatchObject({ correct: true, typo: true, method: "TYPO" });
    expect(gradeTextAnswer("mitigtae", accepted, { tolerance: "OFF" }).correct).toBe(false);
  });
  it("flags the right word in the wrong form instead of accepting it as a typo", () => {
    const r = gradeTextAnswer("mitigates", ["mitigated"], { tolerance: "LENIENT", otherForms: ["mitigate", "mitigates", "mitigating"] });
    expect(r.correct).toBe(false);
    expect(r.wrongForm).toBe(true);
  });
  it("rejects empty and wrong answers", () => {
    expect(gradeTextAnswer("", accepted, { tolerance: "LENIENT" }).correct).toBe(false);
    expect(gradeTextAnswer("reduce", accepted, { tolerance: "LENIENT" }).correct).toBe(false);
  });
});

describe("sentence grading and transcript diff", () => {
  it("accepts punctuation differences and tiny typos in sentences", () => {
    expect(gradeSentence("we need to mitigate the risks", ["We need to mitigate the risks."], "LENIENT").correct).toBe(true);
    expect(gradeSentence("We need to mitigate about the risks.", ["We need to mitigate the risks."], "LENIENT").correct).toBe(false);
  });
  it("reports missing and extra words", () => {
    const d = diffWords("We should mitigate the risks", "we should reduce the risks now");
    expect(d.missing).toEqual(["mitigate"]);
    expect(d.extra).toEqual(["reduce", "now"]);
    expect(d.accuracy).toBeCloseTo(0.8);
  });
});

describe("spelling variants", () => {
  it("generates British -ise forms only from American -ize forms", () => {
    expect(spellingVariants("prioritize")).toEqual(["prioritise"]);
    expect(spellingVariants("analyzed")).toEqual(["analysed"]);
    expect(spellingVariants("promise")).toEqual([]);
    expect(spellingVariants("size")).toEqual([]);
  });
});
