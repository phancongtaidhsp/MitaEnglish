import { z } from "zod";
import { readJson, route } from "@/server/http";
import { requireAiAccess } from "@/server/ai/runtime";
import { generateVocabulary } from "@/server/ai/services";
import { findVocabularyByHeadword, saveVocabulary, setQueued } from "@/server/vocabulary/repository";
import { PROMPT_VERSIONS } from "@/server/ai/prompts";
import { parseVocabularyDocument } from "@/lib/vocabulary/schema";

const schema = z.object({
  headword: z.string().trim().min(1).max(120),
  meaningVi: z.string().trim().max(400).optional(),
  example: z.string().trim().max(500).optional(),
  exampleVi: z.string().trim().max(600).optional(),
  queue: z.boolean().default(false),
  useAi: z.boolean().default(false),
});

/**
 * Add a synonym / collocation / related word to the library (and optionally to
 * the learning queue). A word the user can already see is not duplicated (and costs
 * no AI call): their own entry is only queued when asked; a visible shared entry is
 * always queued for a USER, with the pasted example kept as their own context (spec §7.4).
 * With AI, a complete entry is generated; otherwise a draft is created and completeness
 * checks list what is missing. New entries are private for users, shared for admins.
 */
export const POST = route(async (req, _params, user) => {
  const body = await readJson(req, schema);
  if (body.useAi) requireAiAccess(user);
  const existing = await findVocabularyByHeadword(user, body.headword);
  if (existing) {
    const sharedForUser = existing.ownerId === null && user.role !== "ADMIN";
    const queue = body.queue || sharedForUser;
    if (queue) await setQueued(user.id, existing.id, true, sharedForUser ? { sourceContext: body.example ?? null } : {});
    return { id: existing.id, status: existing.contentStatus, existed: true, queued: queue };
  }
  if (body.useAi) {
    const gen = await generateVocabulary(user, body.headword, { context: body.example ?? null });
    const saved = await saveVocabulary(user, gen.doc, {
      source: "AI",
      aiModel: gen.model,
      promptVersion: PROMPT_VERSIONS.vocabularyGenerate,
      queue: body.queue,
    });
    return { id: saved.id, status: saved.status, existed: false, queued: body.queue };
  }
  const doc = parseVocabularyDocument({
    headword: body.headword,
    type: body.headword.includes(" ") ? "COLLOCATION" : "WORD",
    senses: body.meaningVi
      ? [
          {
            partOfSpeech: body.headword.includes(" ") ? "COLLOCATION" : "PHRASE",
            meaningVi: body.meaningVi,
            examples: body.example
              ? [{ kind: "GENERAL", context: "Saved from library", en: body.example, vi: body.exampleVi ?? "", highlights: [] }]
              : [],
          },
        ]
      : [],
  });
  const saved = await saveVocabulary(user, doc, { source: "MANUAL", queue: body.queue });
  return { id: saved.id, status: saved.status, existed: false, queued: body.queue };
});
