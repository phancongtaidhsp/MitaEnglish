/**
 * Check grammar lessons: `pnpm grammar:validate [files…]`. Without files it checks the whole syllabus,
 * including missing lessons and example sentences repeated between lessons.
 */
import fs from "node:fs";
import path from "node:path";
import { GAP, GRAMMAR_KEYS } from "@/lib/grammar/schema";
import { GRAMMAR_LESSONS_DIR, readLessonFile } from "@/server/grammar/lessons";

const given = process.argv.slice(2);
const files = given.length ? given : fs.readdirSync(GRAMMAR_LESSONS_DIR).map((f) => path.join(GRAMMAR_LESSONS_DIR, f));
let failed = 0;
const sentences = new Map<string, string>();
const fail = (name: string, message: string) => {
  failed++;
  console.log(`✗ ${name}\n    ${message.replaceAll("\n", "\n    ")}`);
};
for (const file of files) {
  const name = path.basename(file, ".json");
  try {
    const lesson = readLessonFile(file);
    const used = [
      ...lesson.sections.flatMap((s) => s.examples.map((e) => e.en)),
      ...lesson.exercises.filter((e) => e.prompt.includes(GAP)).map((e) => e.prompt),
    ];
    const repeated = used.filter((s) => {
      const key = s.toLowerCase();
      const other = sentences.get(key);
      sentences.set(key, name);
      return other !== undefined && other !== name;
    });
    if (repeated.length) fail(name, `sentence already used in another lesson: ${repeated.join(" | ")}`);
  } catch (e) {
    fail(name, (e as Error).message);
  }
}
if (!given.length)
  for (const key of GRAMMAR_KEYS) if (!files.some((f) => path.basename(f, ".json") === key)) fail(key, "missing lesson file");
console.log(`${files.length} lesson file(s) checked, ${failed} problem(s).`);
process.exitCode = failed ? 1 : 0;
