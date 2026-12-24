import fs from "node:fs";
import path from "node:path";
import { GRAMMAR_KEYS, grammarLessonSchema, lessonProblems, type GrammarLesson } from "@/lib/grammar/schema";

export const GRAMMAR_LESSONS_DIR = path.join(/* turbopackIgnore: true */ process.cwd(), "content", "grammar", "lessons");

/** Read and check one lesson file; throws with every problem found. */
export function readLessonFile(file: string): GrammarLesson {
  const parsed = grammarLessonSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
  if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("\n"));
  const problems = lessonProblems(parsed.data);
  if (parsed.data.key !== path.basename(file, ".json")) problems.push("key must match the file name");
  if (!GRAMMAR_KEYS.includes(parsed.data.key)) problems.push("key is not in GRAMMAR_SYLLABUS");
  if (problems.length) throw new Error(problems.join("\n"));
  return parsed.data;
}

let cache: Map<string, GrammarLesson> | null = null;

/** Every lesson, in syllabus order. Cached for the life of the process, except in development. */
export function grammarLessons(): Map<string, GrammarLesson> {
  if (cache && process.env.NODE_ENV !== "development") return cache;
  cache = new Map(GRAMMAR_KEYS.map((key) => [key, readLessonFile(path.join(GRAMMAR_LESSONS_DIR, `${key}.json`))]));
  return cache;
}
