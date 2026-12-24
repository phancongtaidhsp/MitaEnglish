import { z } from "zod";

/**
 * Grammar lessons: one JSON file per lesson in `content/grammar/lessons/<key>.json`, written to
 * `content/grammar/AUTHORING_GUIDE.md` and checked by `pnpm grammar:validate`. Lessons are shared
 * content that ships with the app; only a learner's progress is stored in the database.
 */

export const GRAMMAR_GROUPS = {
  TENSES: { title: "Tenses", titleVi: "Thì của động từ" },
  NOUNS: { title: "Nouns, articles & comparison", titleVi: "Danh từ, mạo từ và so sánh" },
  VERBS: { title: "Verb patterns", titleVi: "Cấu trúc động từ" },
  SENTENCES: { title: "Clauses & sentences", titleVi: "Mệnh đề và câu" },
  ACADEMIC: { title: "Grammar for IELTS Writing", titleVi: "Ngữ pháp cho IELTS Writing" },
} as const;
export type GrammarGroup = keyof typeof GRAMMAR_GROUPS;

/** The syllabus, in learning order. A lesson file must exist for every key. */
export const GRAMMAR_SYLLABUS: Record<GrammarGroup, readonly string[]> = {
  TENSES: ["present-simple-continuous", "present-perfect-past-simple", "present-perfect-continuous", "narrative-tenses", "future-forms"],
  NOUNS: ["articles", "countable-uncountable", "subject-verb-agreement", "comparisons", "dependent-prepositions"],
  VERBS: ["modal-verbs", "perfect-modals", "passive-voice", "reporting-passives", "gerunds-infinitives"],
  SENTENCES: [
    "relative-clauses",
    "participle-clauses",
    "conditionals-0-1-2",
    "third-mixed-conditionals",
    "wishes",
    "reported-speech",
    "contrast-linkers",
    "cause-result-purpose",
  ],
  ACADEMIC: ["run-ons-fragments", "parallel-structure", "nominalisation", "hedging", "describing-trends", "inversion", "cleft-sentences"],
};
export const GRAMMAR_KEYS: readonly string[] = Object.values(GRAMMAR_SYLLABUS).flat();

export const EXERCISES_PER_LESSON = 10;
/** Marks the blank in a gap or choice prompt. */
export const GAP = "___";

const text = (max: number) => z.string().trim().min(1).max(max);

const exampleSchema = z.strictObject({ en: text(300), vi: text(400), highlights: z.array(text(120)).min(1).max(4) });

const choiceSchema = z.strictObject({
  type: z.literal("choice"),
  /** An instruction in Vietnamese when the prompt is not simply "fill the blank". */
  taskVi: text(200).optional(),
  prompt: text(400),
  options: z.array(text(250)).min(3).max(4),
  /** Index of the correct option. */
  answer: z.number().int().min(0).max(3),
  explanationVi: text(500),
});

const gapSchema = z.strictObject({
  type: z.literal("gap"),
  taskVi: text(200).optional(),
  /** One sentence with exactly one `___`. */
  prompt: text(400),
  /** What to build the answer from, e.g. "not / finish" or "the base verb: rise". */
  cue: text(100),
  /** Every correct answer (contracted and full forms); the first one is shown as the answer. */
  accepted: z.array(text(120)).min(1).max(8),
  explanationVi: text(500),
});

export const grammarExerciseSchema = z.discriminatedUnion("type", [choiceSchema, gapSchema]);

export const grammarLessonSchema = z.strictObject({
  key: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  title: text(80),
  titleVi: text(100),
  cefr: z.enum(["B1", "B2", "C1"]),
  /** One or two sentences: what the learner will be able to do. */
  summaryVi: text(300),
  sections: z
    .array(
      z.strictObject({
        headingVi: text(120),
        bodyVi: text(1200),
        patterns: z.array(z.strictObject({ pattern: text(120), useVi: text(250) })).max(6),
        examples: z.array(exampleSchema).min(2).max(5),
      }),
    )
    .min(2)
    .max(4),
  mistakes: z
    .array(z.strictObject({ incorrect: text(250), correct: text(250), explanationVi: text(400) }))
    .min(3)
    .max(5),
  /** How the point helps in the IELTS test. */
  ieltsTipVi: text(600),
  exercises: z.array(grammarExerciseSchema).length(EXERCISES_PER_LESSON),
});

export type GrammarExercise = z.infer<typeof grammarExerciseSchema>;
export type GrammarLesson = z.infer<typeof grammarLessonSchema>;

const countOf = (s: string, part: string) => s.split(part).length - 1;

/** Content problems the schema cannot express. Empty = the lesson is ready. */
export function lessonProblems(lesson: GrammarLesson): string[] {
  const out: string[] = [];
  const checkExample = (where: string, en: string, highlights: string[]) => {
    for (const h of highlights) if (!en.toLowerCase().includes(h.toLowerCase())) out.push(`${where}: highlight not in sentence: ${h}`);
  };
  lesson.sections.forEach((s, i) => s.examples.forEach((e, j) => checkExample(`sections[${i}].examples[${j}]`, e.en, e.highlights)));
  lesson.mistakes.forEach((m, i) => {
    if (m.incorrect.trim() === m.correct.trim()) out.push(`mistakes[${i}]: incorrect and correct are the same`);
  });
  const answers: number[] = [];
  const prompts = new Set<string>();
  lesson.exercises.forEach((e, i) => {
    const where = `exercises[${i}]`;
    const id = JSON.stringify([e.prompt, e.type === "choice" ? e.options : e.cue]);
    if (prompts.has(id)) out.push(`${where}: repeated exercise`);
    prompts.add(id);
    if (e.type === "choice") {
      if (e.answer >= e.options.length) out.push(`${where}: answer index out of range`);
      if (new Set(e.options.map((o) => o.toLowerCase())).size !== e.options.length) out.push(`${where}: duplicate options`);
      if (countOf(e.prompt, GAP) === 0 && !e.taskVi) out.push(`${where}: no "${GAP}" in the prompt, so taskVi must say what to do`);
      if (countOf(e.prompt, GAP) > 1) out.push(`${where}: more than one gap`);
      answers.push(e.answer);
    } else {
      if (countOf(e.prompt, GAP) !== 1) out.push(`${where}: a gap prompt needs exactly one "${GAP}"`);
      if (new Set(e.accepted.map((a) => a.toLowerCase())).size !== e.accepted.length) out.push(`${where}: duplicate accepted answers`);
    }
  });
  if (answers.length < 5 || answers.length > 7) out.push(`exercises: ${answers.length} choice questions (5 to 7 needed, the rest gaps)`);
  if (answers.length && new Set(answers).size < 3) out.push("exercises: spread the correct answers over at least 3 positions");
  return out;
}
