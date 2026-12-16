import { describe, expect, it } from "vitest";
import { generateExercise, poolItemFromDocument, type TargetItem } from "@/lib/practice/generators";
import { EXERCISE_TYPES } from "@/lib/practice/types";
import { gradeExercise } from "@/server/practice/grade";
import { buildCardView } from "@/server/session/card-view";
import { loadSeedEntries } from "@/server/seed/load-seed";

const entries = loadSeedEntries().filter((e) => e.doc);
const targets: TargetItem[] = entries.map((e, i) => ({ id: `v${i}`, doc: e.doc! }));
const pool = targets.map((t) => poolItemFromDocument(t.id, t.doc, true));
const mitigate = targets.find((t) => t.doc.headword === "mitigate")!;
const ctx = { pool, seed: "test", companions: targets.slice(0, 4) };

describe("exercise generation", () => {
  it("is deterministic for the same seed", () => {
    const a = generateExercise("MCQ_WORD", mitigate, ctx);
    const b = generateExercise("MCQ_WORD", mitigate, ctx);
    expect(a).toEqual(b);
  });

  it("supports every exercise type for a complete entry", () => {
    for (const type of EXERCISE_TYPES) {
      const ex = generateExercise(type, mitigate, ctx);
      expect(ex, type).not.toBeNull();
    }
  });

  it("produces four distinct options with exactly one correct answer", () => {
    const ex = generateExercise("MCQ_MEANING", mitigate, ctx)!;
    const options = ex.public.data.options as string[];
    expect(new Set(options).size).toBe(options.length);
    expect(options.length).toBe(4);
    expect(ex.private.kind).toBe("choice");
    if (ex.private.kind === "choice") expect(options[ex.private.correctIndex]).toBe(mitigate.doc.senses[0]!.meaningVi);
  });

  it("never exposes the answer key in the public payload", () => {
    for (const type of ["MCQ_WORD", "FILL_BLANK", "RECALL_WORD", "COLLOCATION"] as const) {
      const ex = generateExercise(type, mitigate, ctx)!;
      expect(JSON.stringify(ex.public)).not.toMatch(/correctIndex|accepted/);
    }
    const recall = generateExercise("RECALL_WORD", mitigate, ctx)!;
    expect(JSON.stringify(recall.public.data)).not.toMatch(/\bmitigate\b/i);
  });

  it("uses distractors that are not synonyms of the target", () => {
    const ex = generateExercise("MCQ_WORD", mitigate, ctx)!;
    const synonyms = mitigate.doc.senses[0]!.synonyms.map((s) => s.word);
    const options = ex.public.data.options as string[];
    expect(options.filter((o) => synonyms.includes(o))).toEqual([]);
  });
});

describe("deterministic grading", () => {
  it("grades fill-in-the-blank, including wrong forms", () => {
    const ex = generateExercise("FILL_BLANK", mitigate, ctx)!;
    if (ex.private.kind !== "blanks") throw new Error("expected blanks");
    const right = ex.private.accepted.map((a) => a[0]);
    expect(gradeExercise(ex, right, "LENIENT").feedback.correct).toBe(true);
    expect(gradeExercise(ex, ["reduce"], "LENIENT").feedback.correct).toBe(false);
  });

  it("grades multiple choice by index", () => {
    const ex = generateExercise("MCQ_WORD", mitigate, ctx)!;
    if (ex.private.kind !== "choice") throw new Error("expected choice");
    expect(gradeExercise(ex, ex.private.correctIndex, "LENIENT").feedback.correct).toBe(true);
    expect(gradeExercise(ex, (ex.private.correctIndex + 1) % 4, "LENIENT").feedback.correct).toBe(false);
  });

  it("grades matching per pair", () => {
    const ex = generateExercise("MATCHING", mitigate, ctx)!;
    if (ex.private.kind !== "matching") throw new Error("expected matching");
    const graded = gradeExercise(ex, ex.private.pairs, "LENIENT");
    expect(graded.feedback.correct).toBe(true);
    expect(graded.perVocabulary.every((p) => p.correct)).toBe(true);
  });

  it("asks for self-assessment on subjective tasks", () => {
    const ex = generateExercise("SENTENCE_BUILD", mitigate, ctx)!;
    const g = gradeExercise(ex, "We mitigated the risk with feature flags.", "LENIENT");
    expect(g.feedback.needsSelfAssessment).toBe(true);
    expect(g.feedback.modelAnswers!.length).toBeGreaterThan(0);
  });
});

describe("flashcard views", () => {
  it("does not reveal the headword on production prompts", () => {
    for (const variant of ["VI_EN", "DEFINITION", "CLOZE", "COLLOCATION"] as const) {
      const v = buildCardView({ cardId: "c1", kind: "PRODUCTION", reps: 3, doc: mitigate.doc, senseIndex: 0, variant });
      expect(JSON.stringify(v.front).toLowerCase()).not.toMatch(/\bmitigat(e|es|ed|ing)\b/);
    }
  });
  it("starts with the most direct variant", () => {
    expect(buildCardView({ cardId: "c1", kind: "RECOGNITION", reps: 0, doc: mitigate.doc, senseIndex: 0 }).front.variant).toBe("EN_VI");
    expect(buildCardView({ cardId: "c1", kind: "PRODUCTION", reps: 0, doc: mitigate.doc, senseIndex: 0 }).front.variant).toBe("VI_EN");
  });
});
