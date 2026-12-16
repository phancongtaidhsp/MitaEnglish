import { diffWords, gradeSentence, gradeTextAnswer, type TypoTolerance } from "@/lib/practice/grading";
import type { ExerciseFeedback, GeneratedExercise } from "@/lib/practice/types";
import { badRequest } from "@/server/errors";

export interface GradedAnswer {
  feedback: ExerciseFeedback;
  /** Per-vocabulary correctness (matching involves several entries). */
  perVocabulary: { vocabularyId: string; correct: boolean; confusedWithId?: string | null }[];
}

const asString = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** Grade an answer against the stored (private) exercise definition. Pure. */
export function gradeExercise(ex: GeneratedExercise, answer: unknown, tolerance: TypoTolerance): GradedAnswer {
  const p = ex.private;
  const base = { explanationVi: ex.explanationVi, typo: false, wrongForm: false } as const;
  const target = ex.public.vocabularyId;

  switch (p.kind) {
    case "choice": {
      const chosen = typeof answer === "number" ? answer : Number(answer);
      if (!Number.isInteger(chosen)) throw badRequest("Choose an option");
      const options = (ex.public.data.options as string[]) ?? [];
      const correct = chosen === p.correctIndex;
      const confused = !correct ? (p.optionVocabularyIds?.[chosen] ?? null) : null;
      return {
        feedback: {
          ...base,
          correct,
          score: correct ? 100 : 0,
          expected: options[p.correctIndex] ?? "",
          method: correct ? "EXACT" : "INCORRECT",
          correctIndex: p.correctIndex,
        },
        perVocabulary: target ? [{ vocabularyId: target, correct, confusedWithId: confused }] : [],
      };
    }
    case "text": {
      const r = gradeTextAnswer(asString(answer), p.accepted, { tolerance, otherForms: p.otherForms });
      return {
        feedback: {
          ...base,
          correct: r.correct,
          score: r.correct ? (r.typo ? 80 : 100) : 0,
          expected: p.accepted[0] ?? "",
          method: r.method,
          typo: r.typo,
          wrongForm: r.wrongForm,
        },
        perVocabulary: target ? [{ vocabularyId: target, correct: r.correct }] : [],
      };
    }
    case "blanks": {
      const parts = Array.isArray(answer) ? answer.map(asString) : asString(answer).split(/\s*\|\s*/);
      const results = p.accepted.map((acc, i) => gradeTextAnswer(parts[i] ?? "", acc, { tolerance, otherForms: p.otherForms }));
      const correct = results.every((r) => r.correct);
      return {
        feedback: {
          ...base,
          correct,
          score: Math.round((results.filter((r) => r.correct).length / results.length) * 100),
          expected: p.accepted.map((a) => a[0]).join(" … "),
          method: correct ? (results.some((r) => r.typo) ? "TYPO" : "NORMALIZED") : "INCORRECT",
          typo: results.some((r) => r.typo),
          wrongForm: results.some((r) => r.wrongForm),
        },
        perVocabulary: target ? [{ vocabularyId: target, correct }] : [],
      };
    }
    case "sentence": {
      const r = gradeSentence(asString(answer), p.accepted, tolerance);
      const diff = diffWords(p.accepted[0] ?? "", asString(answer));
      return {
        feedback: {
          ...base,
          correct: r.correct,
          score: r.correct ? 100 : Math.round(diff.accuracy * 100),
          expected: p.accepted[0] ?? "",
          method: r.method,
          typo: r.typo,
          details: { diff },
        },
        perVocabulary: target ? [{ vocabularyId: target, correct: r.correct }] : [],
      };
    }
    case "matching": {
      const chosen = Array.isArray(answer) ? answer.map(Number) : [];
      const flags = p.pairs.map((right, i) => chosen[i] === right);
      const correct = flags.every(Boolean);
      return {
        feedback: {
          ...base,
          correct,
          score: Math.round((flags.filter(Boolean).length / flags.length) * 100),
          expected: "",
          method: correct ? "EXACT" : "INCORRECT",
          pairs: p.pairs,
          details: { flags },
        },
        perVocabulary: ex.vocabularyIds
          .map((id, i) => ({ vocabularyId: id, correct: flags[i] ?? false }))
          .filter((v) => v.vocabularyId !== ""),
      };
    }
    case "subjective":
      return {
        feedback: {
          ...base,
          correct: null,
          score: null,
          expected: p.modelAnswers[0] ?? "",
          method: "SELF",
          modelAnswers: p.modelAnswers,
          modelTranslation: p.modelTranslation ?? null,
          needsSelfAssessment: true,
        },
        perVocabulary: [],
      };
  }
}
