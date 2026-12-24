import { describe, expect, it } from "vitest";
import { isRight, lessonState, nextReview, scorePercent } from "@/lib/grammar/progress";
import { GRAMMAR_KEYS, lessonProblems, type GrammarExercise, type GrammarLesson } from "@/lib/grammar/schema";
import { grammarLessons } from "@/server/grammar/lessons";

const choice: GrammarExercise = { type: "choice", prompt: "a ___", options: ["x", "y", "z"], answer: 1, explanationVi: "…" };
const gap: GrammarExercise = {
  type: "gap",
  prompt: "She ___ it.",
  cue: "not / finish",
  accepted: ["hasn't finished", "has not finished"],
  explanationVi: "…",
};

describe("grammar lessons", () => {
  it("has a valid lesson for every key of the syllabus", () => {
    expect([...grammarLessons().keys()]).toEqual(GRAMMAR_KEYS);
    expect(new Set(GRAMMAR_KEYS).size).toBe(GRAMMAR_KEYS.length);
  });

  it("scores 100% for its own answer key", () => {
    for (const { key, exercises } of grammarLessons().values()) {
      const answers = exercises.map((e) => (e.type === "choice" ? e.answer : e.accepted.at(-1)!));
      expect(scorePercent(exercises, answers), key).toBe(100);
    }
  });

  it("finds content problems the schema cannot", () => {
    const lesson = structuredClone(grammarLessons().get("articles")!) as GrammarLesson;
    lesson.sections[0]!.examples[0]!.highlights = ["not in there"];
    const first = lesson.exercises[0]!;
    if (first.type === "choice") first.options[1] = first.options[0]!;
    lesson.exercises[3]!.prompt = "No blank here.";
    const problems = lessonProblems(lesson).join("\n");
    expect(problems).toMatch(/highlight not in sentence/);
    expect(problems).toMatch(/duplicate options/);
    expect(problems).toMatch(/exactly one/);
  });
});

describe("grammar marking", () => {
  it("accepts every listed form and ignores case, spaces, curly quotes and the final full stop", () => {
    for (const a of ["hasn't finished", "Has not  finished", "hasn’t finished."]) expect(isRight(gap, a), a).toBe(true);
  });

  it("does not forgive a wrong ending as a typo", () => {
    expect(isRight(gap, "hasn't finish")).toBe(false);
    expect(isRight(gap, "")).toBe(false);
    expect(isRight(gap, null)).toBe(false);
  });

  it("marks a choice by its option index only", () => {
    expect(isRight(choice, 1)).toBe(true);
    expect(isRight(choice, 0)).toBe(false);
    expect(isRight(choice, "1")).toBe(false);
  });
});

describe("grammar review plan", () => {
  it("spaces reviews out after each pass and starts over after a fail", () => {
    expect(nextReview(0, 80)).toEqual({ passStreak: 1, days: 3 });
    expect(nextReview(1, 100)).toEqual({ passStreak: 2, days: 7 });
    expect(nextReview(9, 90)).toEqual({ passStreak: 10, days: 120 });
    expect(nextReview(4, 70)).toEqual({ passStreak: 0, days: 1 });
  });

  it("names the state of a lesson", () => {
    expect(lessonState(null, "2026-12-24")).toBe("NEW");
    expect(lessonState({ passStreak: 0, reviewOn: "2026-12-25" }, "2026-12-24")).toBe("RETRY");
    expect(lessonState({ passStreak: 1, reviewOn: "2026-12-24" }, "2026-12-24")).toBe("DUE");
    expect(lessonState({ passStreak: 1, reviewOn: "2026-12-25" }, "2026-12-24")).toBe("LEARNED");
  });
});
