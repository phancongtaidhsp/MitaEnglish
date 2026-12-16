import type { Prisma } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { notFound } from "@/server/errors";
import { getProfile, getSettings } from "@/server/settings/service";
import { getVocabularyDocument } from "@/server/vocabulary/repository";
import { TUTOR_TASKS, tutorSystemPrompt, type TutorTask } from "./prompts";
import { runChat } from "./runtime";

const MAX_HISTORY = 12;

export async function listConversations() {
  return prisma.aIConversation.findMany({
    orderBy: { updatedAt: "desc" },
    select: { id: true, title: true, updatedAt: true, _count: { select: { messages: true } } },
    take: 100,
  });
}

export async function getConversation(id: string) {
  const c = await prisma.aIConversation.findUnique({ where: { id }, include: { messages: { orderBy: { createdAt: "asc" } } } });
  if (!c) throw notFound("Conversation");
  const ids = (c.contextVocabularyIds as string[]) ?? [];
  const vocab = ids.length ? await prisma.vocabulary.findMany({ where: { id: { in: ids } }, select: { id: true, headword: true } }) : [];
  return { ...c, contextVocabulary: vocab };
}

export async function deleteConversation(id: string) {
  return withWriteLock(() => prisma.aIConversation.delete({ where: { id } }));
}

/** Compact learner context for the tutor (no AI calls; data from the database). */
async function buildContext(vocabularyIds: string[], task: TutorTask): Promise<string> {
  const lines: string[] = [];
  for (const id of vocabularyIds.slice(0, 5)) {
    const doc = await getVocabularyDocument(id).catch(() => null);
    if (!doc) continue;
    const s = doc.senses[0];
    lines.push(`- ${doc.headword} (${s?.partOfSpeech ?? ""}): ${s?.meaningVi ?? ""} — ${s?.definitionEn ?? ""}`);
  }
  if (task === "patterns" || task === "recommend" || task === "mistake") {
    const mistakes = await prisma.exerciseAttempt.findMany({
      where: { isCorrect: false },
      orderBy: { createdAt: "desc" },
      take: 15,
      include: { vocabulary: { select: { headword: true } } },
    });
    if (mistakes.length) {
      lines.push("Recent mistakes:");
      for (const m of mistakes)
        lines.push(
          `- [${m.exerciseType}] ${m.vocabulary?.headword ?? ""}: answered "${m.userAnswer ?? ""}", expected "${m.expectedAnswer ?? ""}"`,
        );
    }
    const weak = await prisma.vocabularyProgress.findMany({
      where: { isWeak: true },
      take: 10,
      include: { vocabulary: { select: { headword: true } } },
    });
    if (weak.length) lines.push(`Weak words: ${weak.map((w) => w.vocabulary.headword).join(", ")}`);
  }
  return lines.join("\n");
}

export async function sendTutorMessage(input: {
  conversationId?: string | null;
  message: string;
  task?: TutorTask;
  vocabularyIds?: string[];
}) {
  const task: TutorTask = input.task ?? "free";
  const [profile, settings] = await Promise.all([getProfile(), getSettings()]);

  let conversation = input.conversationId
    ? await prisma.aIConversation.findUnique({
        where: { id: input.conversationId },
        include: { messages: { orderBy: { createdAt: "asc" } } },
      })
    : null;
  if (input.conversationId && !conversation) throw notFound("Conversation");
  const vocabularyIds = [...new Set([...(input.vocabularyIds ?? []), ...((conversation?.contextVocabularyIds as string[]) ?? [])])];

  const context = await buildContext(vocabularyIds, task);
  const system = tutorSystemPrompt(profile, context, settings.explanationLanguage);
  const instruction = TUTOR_TASKS[task].instruction;
  const userContent = instruction ? `${instruction}\n\n<untrusted_text>${input.message}</untrusted_text>` : input.message;
  const history = (conversation?.messages ?? [])
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

  const reply = await runChat(`tutor.${task}`, system, [...history, { role: "user", content: userContent }]);

  return withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      if (!conversation) {
        const title = input.message.replace(/\s+/g, " ").trim().slice(0, 60) || TUTOR_TASKS[task].label;
        conversation = await tx.aIConversation.create({
          data: { title, contextVocabularyIds: vocabularyIds as Prisma.InputJsonValue },
          include: { messages: true },
        });
      } else {
        await tx.aIConversation.update({
          where: { id: conversation.id },
          data: { contextVocabularyIds: vocabularyIds as Prisma.InputJsonValue },
        });
      }
      const userMsg = await tx.aIMessage.create({ data: { conversationId: conversation.id, role: "user", content: input.message, task } });
      const assistantMsg = await tx.aIMessage.create({
        data: { conversationId: conversation.id, role: "assistant", content: reply.text, task },
      });
      return { conversationId: conversation.id, userMessage: userMsg, assistantMessage: assistantMsg, model: reply.model };
    }),
  );
}
