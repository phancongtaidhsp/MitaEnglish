import { z } from "zod";
import { prisma } from "@/server/db";
import { AppError, notFound } from "@/server/errors";
import { readJson, route } from "@/server/http";
import { requireAiAccess } from "@/server/ai/runtime";
import { evaluateSentence, evaluateTranslation } from "@/server/ai/services";
import { performItemAction } from "@/server/session/service";
import type { ItemPayload } from "@/server/session/types";

const schema = z.object({ itemId: z.string(), answer: z.string().trim().min(1).max(3000), clientRequestId: z.string().min(8).max(100) });

/**
 * AI evaluation of a subjective answer (translation, own sentence, workplace or IELTS task).
 * The structured evaluation is stored with the attempt. Scores are formative feedback only.
 */
export const POST = route<{ id: string }>(async (req, { id }, user) => {
  const body = await readJson(req, schema);
  requireAiAccess(user);
  // Owner check next: another user's session or item is a 404 before any AI call is made.
  const item = await prisma.learningSessionItem.findFirst({ where: { id: body.itemId, sessionId: id, session: { userId: user.id } } });
  if (!item) throw notFound("Session item");
  const payload = item.payload as unknown as ItemPayload;
  if (payload.kind !== "EXERCISE" || payload.exercise.private.kind !== "subjective")
    throw new AppError("BAD_ACTION", "Only open-ended exercises can be evaluated by AI.", 400);
  const ex = payload.exercise;
  const priv = payload.exercise.private;
  const data = ex.public.data as Record<string, unknown>;
  const meaningVi = String(data.meaningVi ?? data.situationVi ?? "");
  const evaluation =
    ex.public.type === "TRANSLATE_VI_EN" || ex.public.type === "TRANSLATE_EN_VI"
      ? await evaluateTranslation(user, {
          direction: ex.public.type === "TRANSLATE_VI_EN" ? "VI_EN" : "EN_VI",
          source: String(data.vi ?? data.en ?? ""),
          reference: priv.modelAnswers[0] ?? "",
          answer: body.answer,
          target: priv.targetWord,
        })
      : await evaluateSentence(user, {
          sentence: body.answer,
          target: priv.targetWord,
          meaningVi,
          task: `${ex.public.instruction}. ${String(data.scenario ?? data.question ?? data.prompt ?? "")}`,
        });
  const result = await performItemAction(user.id, id, body.itemId, {
    action: "self",
    correct: evaluation.isCorrect && evaluation.targetWordUsedCorrectly,
    answer: body.answer,
    clientRequestId: body.clientRequestId,
    aiFeedback: evaluation,
  } as Parameters<typeof performItemAction>[3]);
  return { evaluation, ...result };
});
