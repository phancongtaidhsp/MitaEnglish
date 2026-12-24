import { readJson, route } from "@/server/http";
import { grammarAnswersSchema, submitGrammarRound } from "@/server/grammar/service";

/** Save a finished round of exercises for the signed-in learner. */
export const POST = route<{ key: string }>(async (req, { key }, user) => {
  const { answers } = await readJson(req, grammarAnswersSchema);
  return submitGrammarRound(user.id, key, answers);
});
