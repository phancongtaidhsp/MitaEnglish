import type { Prisma } from "@/generated/prisma/client";
import type { Actor } from "@/server/auth/types";
import { prisma, withWriteLock } from "@/server/db";
import { notFound } from "@/server/errors";
import { getProfile, getSettings } from "@/server/settings/service";
import { wordForms } from "@/lib/practice/generators";
import { findWholeWord } from "@/lib/vocabulary/highlight";
import { assertContentEditable, readableVocabularyWhere } from "@/server/vocabulary/access";
import { getVocabularyDocument, saveVocabulary } from "@/server/vocabulary/repository";
import type { VocabularyDocument } from "@/lib/vocabulary/schema";
import { AppError } from "@/server/errors";
import { STRUCTURED_TUTOR_TASKS, TUTOR_TASKS, tutorSystemPrompt, untrusted, usesRecentWords, type TutorTask } from "./prompts";
import { requireAiAccess, runChat } from "./runtime";
import { evaluateSentence, generateQuizFromText, generateVocabulary } from "./services";

const MAX_HISTORY = 12;

/** Conversations, messages and quizzes belong to one learner: another user's id is a 404. */
export async function listConversations(userId: string) {
  return prisma.aIConversation.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    select: { id: true, title: true, updatedAt: true, _count: { select: { messages: true } } },
    take: 100,
  });
}

/** Only the context words the actor can (still) read: never another user's private entries. */
async function readableVocabulary(actor: Actor, ids: string[]) {
  if (ids.length === 0) return [];
  const rows = await prisma.vocabulary.findMany({
    where: { AND: [{ id: { in: ids } }, readableVocabularyWhere(actor)] },
    select: { id: true, headword: true },
  });
  return ids.flatMap((id) => rows.filter((r) => r.id === id));
}

export async function getConversation(actor: Actor, id: string) {
  const c = await prisma.aIConversation.findFirst({
    where: { id, userId: actor.id },
    include: { messages: { orderBy: { createdAt: "asc" } } },
  });
  if (!c) throw notFound("Conversation");
  const vocab = await readableVocabulary(actor, (c.contextVocabularyIds as string[]) ?? []);
  return { ...c, contextVocabulary: vocab };
}

export async function deleteConversation(userId: string, id: string) {
  return withWriteLock(async () => {
    const { count } = await prisma.aIConversation.deleteMany({ where: { id, userId } });
    if (count === 0) throw notFound("Conversation");
    return { id };
  });
}

/** Create a reusable quiz (stored as the learner's exercises) from one of their conversations. */
export async function generateConversationQuiz(actor: Actor, conversationId: string, count = 5) {
  requireAiAccess(actor);
  const c = await getConversation(actor, conversationId);
  const text = c.messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join("\n\n");
  return generateQuizFromText(actor, text, count);
}

/** Compact learner context for the tutor (no AI calls; the actor's own data from the database). */
export async function buildContext(actor: Actor, vocabularyIds: string[], task: TutorTask): Promise<string> {
  const lines: string[] = [];
  for (const id of vocabularyIds.slice(0, 5)) {
    const doc = await getVocabularyDocument(actor, id).catch(() => null);
    if (!doc) continue;
    const s = doc.senses[0];
    lines.push(`- ${doc.headword} (${s?.partOfSpeech ?? ""}): ${s?.meaningVi ?? ""} — ${s?.definitionEn ?? ""}`);
  }
  if (usesRecentWords(task) && vocabularyIds.length === 0) {
    // "Use my recent words": the most recently introduced words, so the request has real data behind it.
    const recent = await prisma.vocabularyProgress.findMany({
      where: {
        userId: actor.id,
        introducedAt: { not: null },
        vocabulary: { AND: [{ contentStatus: "READY" }, readableVocabularyWhere(actor)] },
      },
      orderBy: { introducedAt: "desc" },
      take: 10,
      select: {
        vocabulary: { select: { headword: true, senses: { take: 1, orderBy: { order: "asc" }, select: { meaningVi: true } } } },
      },
    });
    if (recent.length)
      lines.push(
        `Recently learned words (use these): ${recent
          .map(({ vocabulary: v }) => `${v.headword} (${v.senses[0]?.meaningVi ?? ""})`)
          .join("; ")}`,
      );
  }
  if (task === "patterns" || task === "recommend" || task === "mistake") {
    const mistakes = await prisma.exerciseAttempt.findMany({
      where: { userId: actor.id, isCorrect: false },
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
      where: { userId: actor.id, isWeak: true, vocabulary: readableVocabularyWhere(actor) },
      take: 10,
      include: { vocabulary: { select: { headword: true } } },
    });
    if (weak.length) lines.push(`Weak words: ${weak.map((w) => w.vocabulary.headword).join(", ")}`);
  }
  return lines.join("\n");
}

export async function sendTutorMessage(
  actor: Actor,
  input: {
    conversationId?: string | null;
    message: string;
    task?: TutorTask;
    vocabularyIds?: string[];
  },
) {
  requireAiAccess(actor);
  const task: TutorTask = input.task ?? "free";
  const [profile, settings] = await Promise.all([getProfile(actor.id), getSettings(actor.id)]);

  const conversation = input.conversationId
    ? await prisma.aIConversation.findFirst({
        where: { id: input.conversationId, userId: actor.id },
        include: { messages: { orderBy: { createdAt: "asc" } } },
      })
    : null;
  if (input.conversationId && !conversation) throw notFound("Conversation");
  const requested = [...new Set([...(input.vocabularyIds ?? []), ...((conversation?.contextVocabularyIds as string[]) ?? [])])];
  const vocabularyIds = (await readableVocabulary(actor, requested)).map((v) => v.id);

  if (STRUCTURED_TUTOR_TASKS.includes(task)) {
    const reply = await structuredReply(actor, task, input.message, vocabularyIds);
    return saveExchange(actor.id, conversation, input.message, task, vocabularyIds, reply);
  }

  const context = await buildContext(actor, vocabularyIds, task);
  const system = tutorSystemPrompt(profile, context, settings.explanationLanguage);
  const instruction = TUTOR_TASKS[task].instruction;
  const userContent = instruction ? `${instruction}\n\n${untrusted(input.message)}` : input.message;
  const history = (conversation?.messages ?? [])
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

  const reply = await runChat(actor, `tutor.${task}`, system, [...history, { role: "user", content: userContent }]);
  return saveExchange(actor.id, conversation, input.message, task, vocabularyIds, {
    text: reply.text,
    model: reply.model,
    structured: null,
  });
}

type ConversationWithMessages = Prisma.AIConversationGetPayload<{ include: { messages: true } }>;

interface TutorReply {
  text: string;
  model: string | null;
  structured: TutorStructured | null;
}

/** Machine-readable payload stored with structured tutor replies (rendered as cards, enables direct actions). */
export type TutorStructured =
  | { kind: "generated"; term: string; headword: string; complete: boolean; missing: string[] }
  | { kind: "evaluation"; target: string; vocabularyId: string | null; evaluation: Awaited<ReturnType<typeof evaluateSentence>> };

async function structuredReply(actor: Actor, task: TutorTask, message: string, vocabularyIds: string[]): Promise<TutorReply> {
  if (task === "generate") {
    const term = message.trim().split("\n")[0]!.slice(0, 120);
    const r = await generateVocabulary(actor, term);
    return {
      text: generatedMarkdown(r.doc, r.uncertainties),
      model: r.model ?? null,
      structured: {
        kind: "generated",
        term,
        headword: r.doc.headword,
        complete: r.report.ready,
        missing: r.report.errors.slice(0, 8).map((e) => e.message),
      },
    };
  }
  // evaluate: the target is the first context word; the message is the learner's sentence.
  const targetId = vocabularyIds[0];
  if (!targetId) throw new AppError("NO_TARGET", "Add the target word from your library as context, then write your sentence.", 400);
  const doc = await getVocabularyDocument(actor, targetId);
  const evaluation = await evaluateSentence(actor, {
    sentence: message.trim(),
    target: doc.headword,
    meaningVi: doc.senses[0]?.meaningVi ?? "",
    task: "Write an original sentence using the target vocabulary.",
  });
  return {
    text: evaluationMarkdown(doc.headword, evaluation),
    model: null,
    structured: { kind: "evaluation", target: doc.headword, vocabularyId: targetId, evaluation },
  };
}

function generatedMarkdown(doc: VocabularyDocument, uncertainties: string[]): string {
  const lines = [
    `### ${doc.headword}`,
    `${[doc.pronunciation.uk && `UK ${doc.pronunciation.uk}`, doc.pronunciation.us && `US ${doc.pronunciation.us}`].filter(Boolean).join(" · ")}${doc.cefr ? ` · ${doc.cefr} (estimated)` : ""}`,
  ];
  doc.senses.forEach((s, i) => {
    lines.push("", `**${i + 1}. ${s.partOfSpeech.toLowerCase().replace(/_/g, " ")}** — ${s.meaningVi}`, `_${s.definitionEn}_`);
    if (s.synonyms.length) lines.push(`- Synonyms: ${s.synonyms.map((x) => `${x.word} (${x.meaningVi})`).join(", ")}`);
    if (s.collocations.length) lines.push(`- Collocations: ${s.collocations.map((c) => c.phrase).join(", ")}`);
    for (const e of s.examples.slice(0, 3)) lines.push(`- ${e.en}  \n  _${e.vi}_`);
  });
  if (uncertainties.length) lines.push("", "**The AI is unsure about:**", ...uncertainties.map((u) => `- ${u}`));
  lines.push(
    "",
    "_AI-generated content: check it before relying on it. Use “Add to library” to save it as an entry you can review and edit._",
  );
  return lines.join("\n");
}

function evaluationMarkdown(target: string, e: Awaited<ReturnType<typeof evaluateSentence>>): string {
  const lines = [
    `### ${e.isCorrect ? "✓ Correct" : "Needs work"} — using “${target}” ${e.targetWordUsedCorrectly ? "correctly" : "incorrectly"}`,
    `Score ${e.score}/100 · grammar ${e.grammarScore} · vocabulary ${e.vocabularyScore} · naturalness ${e.naturalnessScore} _(formative feedback, not an IELTS band)_`,
  ];
  if (e.correctedSentence && e.correctedSentence !== e.originalSentence) lines.push("", `**Corrected:** ${e.correctedSentence}`);
  if (e.explanationVietnamese) lines.push("", e.explanationVietnamese);
  if (e.mistakes.length)
    lines.push("", "**Mistakes**", ...e.mistakes.map((m) => `- ~~${m.original}~~ → **${m.correction}** — ${m.explanationVietnamese}`));
  if (e.betterAlternatives.length) lines.push("", "**More natural alternatives**", ...e.betterAlternatives.map((a) => `- ${a}`));
  return lines.join("\n");
}

async function saveExchange(
  userId: string,
  existing: ConversationWithMessages | null,
  message: string,
  task: TutorTask,
  vocabularyIds: string[],
  reply: TutorReply,
) {
  let conversation = existing;
  return withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      if (!conversation) {
        const title = message.replace(/\s+/g, " ").trim().slice(0, 60) || TUTOR_TASKS[task].label;
        conversation = await tx.aIConversation.create({
          data: { userId, title, contextVocabularyIds: vocabularyIds as Prisma.InputJsonValue },
          include: { messages: true },
        });
      } else {
        await tx.aIConversation.update({
          where: { id: conversation.id },
          data: { contextVocabularyIds: vocabularyIds as Prisma.InputJsonValue },
        });
      }
      const userMsg = await tx.aIMessage.create({ data: { conversationId: conversation.id, role: "user", content: message, task } });
      const assistantMsg = await tx.aIMessage.create({
        data: {
          conversationId: conversation.id,
          role: "assistant",
          content: reply.text,
          task,
          ...(reply.structured ? { structured: reply.structured as unknown as Prisma.InputJsonValue } : {}),
        },
      });
      return { conversationId: conversation.id, userMessage: userMsg, assistantMessage: assistantMsg, model: reply.model };
    }),
  );
}

/**
 * "Save example" from the tutor: append a sentence the learner reviewed (and may have edited) as an
 * example of one sense. The target word must occur in the sentence so it can be highlighted and practised.
 * It changes the entry's content, so it needs edit rights: a USER's own private words only; shared
 * library entries are admin-curated (a USER gets 403).
 */
export async function saveTutorExample(actor: Actor, input: { vocabularyId: string; en: string; vi: string; senseIndex?: number }) {
  requireAiAccess(actor);
  await assertContentEditable(actor, input.vocabularyId);
  const doc = await getVocabularyDocument(actor, input.vocabularyId);
  const senseIndex = Math.min(Math.max(0, input.senseIndex ?? 0), Math.max(0, doc.senses.length - 1));
  const sense = doc.senses[senseIndex];
  if (!sense) throw new AppError("NO_SENSE", "This entry has no sense to attach the example to yet.", 400);
  const en = input.en.trim();
  if (sense.examples.some((e) => e.en.trim().toLowerCase() === en.toLowerCase()))
    throw new AppError("DUPLICATE_EXAMPLE", "This example is already saved for the word.", 409);
  const forms = [...wordForms(doc)].sort((a, b) => b.length - a.length);
  const hit = forms.map((f) => findWholeWord(en, f)).find((r) => r !== null);
  if (!hit) throw new AppError("WORD_NOT_IN_SENTENCE", `The sentence must contain “${doc.headword}” (or one of its forms).`, 400);
  const highlight = en.slice(hit.start, hit.end);
  const next = {
    ...doc,
    senses: doc.senses.map((s, i) =>
      i === senseIndex
        ? {
            ...s,
            examples: [
              ...s.examples,
              { kind: "GENERAL" as const, context: "Saved from AI Tutor", en, vi: input.vi.trim(), highlights: [highlight] },
            ],
          }
        : s,
    ),
  };
  // The learner reviewed and confirmed the sentence, so it is recorded as their own (manual) edit.
  const r = await saveVocabulary(actor, next, { id: input.vocabularyId, source: "MANUAL" });
  return { id: r.id, headword: doc.headword };
}
