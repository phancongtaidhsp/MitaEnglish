import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import type { Actor } from "@/server/auth/types";
import { prisma, withWriteLock } from "@/server/db";
import { AppError, badRequest, notFound } from "@/server/errors";
import { getAiConfig } from "@/server/ai/config";
import { AIError } from "@/server/ai/provider";
import { requireAiAccess } from "@/server/ai/runtime";
import { extractVocabulary, generateVocabulary } from "@/server/ai/services";
import { actorById, SHARED_SCOPE } from "@/server/vocabulary/access";
import {
  existingHeadwords,
  findVocabularyByHeadword,
  getVocabularyDocument,
  saveVocabulary,
  setQueued,
} from "@/server/vocabulary/repository";
import { csvToObjects } from "@/lib/csv";
import { assessCompleteness } from "@/lib/vocabulary/completeness";
import { CEFR_LEVELS, PARTS_OF_SPEECH, ROADMAP_CATEGORIES, VOCAB_TYPES } from "@/lib/vocabulary/constants";
import {
  draftDocument,
  normalizedKey,
  parseVocabularyDocument,
  safeParseVocabularyDocument,
  vocabularyDocumentSchema,
  type VocabularyDocument,
} from "@/lib/vocabulary/schema";
import { changedSections, fillMissing, type ProvenanceMap } from "@/lib/vocabulary/sections";

export const IMPORT_KINDS = ["LIST", "TEXT", "CSV", "JSON"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

/** Stored in ImportJob.options. */
interface ImportJobOptions {
  useAi?: boolean;
  note?: string | null;
  /** CSV/JSON items the learner completed with AI from the preview (saved with AI provenance). */
  aiCompletedItems?: string[];
}

export const createImportSchema = z.object({
  kind: z.enum(IMPORT_KINDS),
  text: z.string().max(200_000),
  title: z.string().trim().max(120).optional(),
  /** Generate complete entries with AI (requires a configured provider). */
  useAi: z.boolean().default(false),
  /** Learner confirmed that this text may be sent to the external AI provider. */
  privacyConfirmed: z.boolean().default(false),
  maxItems: z.number().int().min(1).max(100).default(30),
});

/** Split a pasted list into terms (lines, commas, semicolons; bullets and numbering removed). */
export function parseTermList(text: string): string[] {
  const terms = text
    .split(/[\n;,]+/)
    .map((t) =>
      t
        .replace(/^\s*(?:[-*•–]|\d+[.)])\s*/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((t) => t.length > 0 && t.length <= 80 && /[a-z]/i.test(t));
  const seen = new Set<string>();
  return terms.filter((t) => {
    const k = normalizedKey(t);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const STOPWORDS = new Set(
  "about above across after again against along already also although always among another anyone anything around because become before behind being below between beyond both cannot could during either enough every everyone everything further however indeed itself might mostly much never nothing often other others otherwise perhaps rather really should since something sometimes still their themselves there therefore these thing things those though through together toward towards under until upon usually various whatever where whether which while within without would yourself people really should because before after their there these those which would could being other through using including".split(
    " ",
  ),
);

/** Deterministic fallback extraction when AI is unavailable: frequent, longer, non-trivial words. */
export function heuristicExtract(text: string, max: number): { term: string; sourceSentence: string }[] {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const counts = new Map<string, { n: number; sentence: string }>();
  for (const sentence of sentences) {
    for (const raw of sentence.match(/[A-Za-z][A-Za-z'-]{5,}/g) ?? []) {
      const w = raw.toLowerCase().replace(/'s$/, "");
      if (STOPWORDS.has(w) || (/^[A-Z]/.test(raw) && sentence.indexOf(raw) > 0)) continue;
      const prev = counts.get(w);
      counts.set(w, { n: (prev?.n ?? 0) + 1, sentence: prev?.sentence ?? sentence.trim().slice(0, 300) });
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1].n - a[1].n || b[0].length - a[0].length)
    .slice(0, max)
    .map(([term, v]) => ({ term, sourceSentence: v.sentence }));
}

/** Flat CSV row → draft document (columns documented in docs/VOCABULARY_SCHEMA.md). */
export function csvRowToDocument(row: Record<string, string>): VocabularyDocument | null {
  const headword = row.headword || row.word || row.term;
  if (!headword) return null;
  const pick = <T extends readonly string[]>(values: T, v: string | undefined): T[number] | null => {
    const up = (v ?? "").trim().toUpperCase().replace(/\s+/g, "_");
    return (values as readonly string[]).includes(up) ? (up as T[number]) : null;
  };
  const pos = pick(PARTS_OF_SPEECH, row.part_of_speech || row.pos) ?? "PHRASE";
  const example = row.example || row.workplace_example;
  return parseVocabularyDocument({
    headword,
    lemma: row.lemma || headword,
    type: pick(VOCAB_TYPES, row.type) ?? (headword.includes(" ") ? "PHRASE" : "WORD"),
    cefr: pick(CEFR_LEVELS, row.cefr),
    category: pick(ROADMAP_CATEGORIES, row.category),
    topic: row.topic || null,
    pronunciation: { uk: row.ipa_uk || null, us: row.ipa_us || null },
    senses: [
      {
        partOfSpeech: pos,
        meaningVi: row.meaning_vi || row.vietnamese || "",
        definitionEn: row.definition_en || row.definition || "",
        examples: example
          ? [
              {
                kind: "WORKPLACE",
                context: row.example_context || "Imported",
                en: example,
                vi: row.example_vi || "",
                highlights: example.toLowerCase().includes(headword.toLowerCase()) ? [headword] : [],
              },
            ]
          : [],
      },
    ],
    tags: (row.tags || "")
      .split(/[|;]/)
      .map((t) => t.trim())
      .filter(Boolean),
    mnemonic: row.mnemonic || null,
  });
}

/** JSON import accepts an array of documents, `{ entries: [...] }`, or a VocabFlow export. */
export function jsonToDocuments(text: string): { docs: VocabularyDocument[]; errors: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AppError("INVALID_JSON", "The file is not valid JSON.", 422);
  }
  const list = Array.isArray(raw) ? raw : ((raw as { entries?: unknown[] }).entries ?? []);
  const docs: VocabularyDocument[] = [];
  const errors: string[] = [];
  list.forEach((item, i) => {
    const r = safeParseVocabularyDocument(item);
    if (r.success) docs.push(r.data);
    else errors.push(`Entry ${i + 1}: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}`);
  });
  return { docs, errors };
}

/**
 * Which entry an imported headword already is, for this actor. An ADMIN imports into the shared
 * library, so only the shared entry counts; a USER has their own entry, else a visible shared one
 * (spec §7.4: a shared entry the USER cannot see does not count, and becomes a private entry).
 */
async function existingForActor(actor: Actor, terms: string[]): Promise<Map<string, string>> {
  if (actor.role === "ADMIN") {
    const keys = [...new Set(terms.map(normalizedKey))];
    const rows = await prisma.vocabulary.findMany({
      where: { ownerScope: SHARED_SCOPE, normalizedKey: { in: keys } },
      select: { id: true, normalizedKey: true },
    });
    return new Map(rows.map((r) => [r.normalizedKey, r.id]));
  }
  const found = await existingHeadwords(actor, terms);
  return new Map([...found].map(([key, v]) => [key, v.id]));
}

/** The entry an import of `headword` lands on for this actor (same rule as `existingForActor`). */
async function importTarget(actor: Actor, headword: string) {
  const select = { id: true, ownerId: true, contentStatus: true, fieldProvenance: true } as const;
  if (actor.role === "ADMIN") {
    return prisma.vocabulary.findUnique({
      where: { ownerScope_normalizedKey: { ownerScope: SHARED_SCOPE, normalizedKey: normalizedKey(headword) } },
      select,
    });
  }
  const found = await findVocabularyByHeadword(actor, headword);
  return found ? prisma.vocabulary.findUniqueOrThrow({ where: { id: found.id }, select }) : null;
}

/** Same rule as `saveVocabulary`: a USER may only use existing topics. Checked before paying for AI. */
async function assertTopicUsable(actor: Actor, topic: string | null | undefined) {
  if (!topic || actor.role === "ADMIN") return;
  const found = await prisma.topic.findUnique({ where: { name: topic }, select: { id: true } });
  if (!found) throw badRequest(`The topic "${topic}" does not exist. Choose one of the existing topics.`);
}

/** A USER's word they can already see needs no AI: it is queued (shared) or merged (own) on save. */
async function knownToUser(actor: Actor, headword: string): Promise<boolean> {
  return actor.role !== "ADMIN" && (await findVocabularyByHeadword(actor, headword)) !== null;
}

async function ownJob(userId: string, jobId: string) {
  const job = await prisma.importJob.findFirst({ where: { id: jobId, userId } });
  if (!job) throw notFound("Import job");
  return job;
}

export async function createImportJob(actor: Actor, input: z.input<typeof createImportSchema>) {
  const opts = createImportSchema.parse(input);
  if (opts.useAi) {
    requireAiAccess(actor);
    const ai = await getAiConfig(actor);
    if (!ai.enabled) throw new AppError("AI_DISABLED", ai.reason ?? "AI is not available.", 409);
    if (!opts.privacyConfirmed)
      throw new AppError("PRIVACY_CONFIRMATION_REQUIRED", "Please confirm that this text may be sent to the AI provider.", 400);
  }

  type Draft = {
    term: string;
    sourceContext: string | null;
    payload: VocabularyDocument | null;
    status: "PENDING" | "GENERATED" | "FAILED";
    error?: string;
  };
  let drafts: Draft[] = [];
  let note: string | null = null;

  if (opts.kind === "LIST") {
    drafts = parseTermList(opts.text)
      .slice(0, opts.maxItems)
      .map((term) => ({ term, sourceContext: null, payload: null, status: "PENDING" }));
  } else if (opts.kind === "TEXT") {
    if (opts.useAi) {
      const items = await extractVocabulary(actor, opts.text, opts.maxItems);
      drafts = items
        .sort((a, b) => b.relevance - a.relevance)
        .map((i) => ({ term: i.term, sourceContext: i.sourceSentence || null, payload: null, status: "PENDING" as const }));
    } else {
      note = "Extracted with a simple frequency heuristic (AI unavailable or not selected).";
      drafts = heuristicExtract(opts.text, opts.maxItems).map((i) => ({
        term: i.term,
        sourceContext: i.sourceSentence,
        payload: null,
        status: "PENDING",
      }));
    }
  } else if (opts.kind === "CSV") {
    drafts = csvToObjects(opts.text)
      .slice(0, 500)
      .map((row): Draft | null => {
        const doc = csvRowToDocument(row);
        return doc ? { term: doc.headword, sourceContext: null, payload: doc, status: "GENERATED" } : null;
      })
      .filter((d): d is Draft => d !== null);
  } else {
    const { docs, errors } = jsonToDocuments(opts.text);
    drafts = docs
      .slice(0, 500)
      .map((doc) => ({ term: doc.headword, sourceContext: doc.sourceContext, payload: doc, status: "GENERATED" as const }));
    if (errors.length) note = `${errors.length} entries were invalid and skipped. ${errors.slice(0, 3).join("; ")}`;
  }

  // Deduplicate within the job and detect existing entries.
  const seen = new Set<string>();
  drafts = drafts.filter((d) => {
    const k = normalizedKey(d.term);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (drafts.length === 0) throw new AppError("NOTHING_TO_IMPORT", note ?? "No vocabulary found in the input.", 422);
  const existingMap = await existingForActor(
    actor,
    drafts.map((d) => d.term),
  );

  return withWriteLock(() =>
    prisma.importJob.create({
      data: {
        userId: actor.id,
        kind: opts.kind,
        title: opts.title || `${opts.kind === "TEXT" ? "Text" : opts.kind} import · ${drafts.length} items`,
        sourceText: opts.kind === "TEXT" ? opts.text.slice(0, 20_000) : null,
        options: { useAi: opts.useAi, note } as Prisma.InputJsonValue,
        status: drafts.some((d) => d.status === "PENDING") ? "PENDING" : "COMPLETED",
        total: drafts.length,
        processed: drafts.filter((d) => d.status !== "PENDING").length,
        items: {
          create: drafts.map((d, order) => ({
            order,
            term: d.term,
            sourceContext: d.sourceContext,
            status: d.status,
            payload: (d.payload ?? undefined) as Prisma.InputJsonValue | undefined,
            existingVocabularyId: existingMap.get(normalizedKey(d.term)) ?? null,
          })),
        },
      },
      include: { items: { orderBy: { order: "asc" } } },
    }),
  );
}

export async function getImportJob(userId: string, id: string) {
  const job = await prisma.importJob.findFirst({ where: { id, userId }, include: { items: { orderBy: { order: "asc" } } } });
  if (!job) throw notFound("Import job");
  const existingIds = [...new Set(job.items.flatMap((i) => (i.existingVocabularyId ? [i.existingVocabularyId] : [])))];
  const shared = new Set(
    existingIds.length
      ? (await prisma.vocabulary.findMany({ where: { id: { in: existingIds }, ownerScope: SHARED_SCOPE }, select: { id: true } })).map(
          (r) => r.id,
        )
      : [],
  );
  return {
    ...job,
    items: job.items.map((i) => {
      const doc = i.payload ? safeParseVocabularyDocument(i.payload) : null;
      const report = doc?.success ? assessCompleteness(doc.data) : null;
      return {
        ...i,
        /** The headword is already in the shared library (spec §7.4: saving queues it instead of copying it). */
        existingInSharedLibrary: i.existingVocabularyId !== null && shared.has(i.existingVocabularyId),
        completeness: report ? { ready: report.ready, score: report.score, missing: report.errors.length } : null,
      };
    }),
  };
}

export async function listImportJobs(userId: string) {
  return prisma.importJob.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 20 });
}

/** Process the next pending item (one per call, so progress persists and jobs resume after restarts). */
export async function processNextImportItem(userId: string, jobId: string) {
  const job = await ownJob(userId, jobId);
  if (job.status === "CANCELLED" || job.status === "PAUSED") return { done: true, job };
  const item = await prisma.importJobItem.findFirst({
    where: { jobId, status: { in: ["PENDING", "PROCESSING"] } },
    orderBy: { order: "asc" },
  });
  if (!item) {
    const finished = await withWriteLock(() => prisma.importJob.update({ where: { id: jobId }, data: { status: "COMPLETED" } }));
    return { done: true, job: finished };
  }
  await withWriteLock(() =>
    prisma.$transaction([
      prisma.importJob.update({ where: { id: jobId }, data: { status: "RUNNING" } }),
      prisma.importJobItem.update({ where: { id: item.id }, data: { status: "PROCESSING" } }),
    ]),
  );
  const useAi = (job.options as { useAi?: boolean }).useAi === true;
  // CSV/JSON rows (and earlier edits) already carry a parsed payload: a retry must never replace it with an empty draft.
  const parsedExisting = item.payload ? safeParseVocabularyDocument(item.payload) : null;
  const existingPayload = parsedExisting?.success ? parsedExisting.data : null;
  const draft = () => existingPayload ?? { ...draftDocument(item.term), sourceContext: item.sourceContext };
  let payload: VocabularyDocument | null = null;
  let error: string | null = null;
  try {
    if (useAi) {
      const actor = await actorById(userId);
      // Cheap failure cases first: no AI call for a word the user already has, nor for a topic their save would reject.
      if (await knownToUser(actor, item.term)) {
        payload = draft();
      } else {
        await assertTopicUsable(actor, existingPayload?.topic);
        const generated = (await generateVocabulary(actor, item.term, { context: item.sourceContext })).doc;
        payload = existingPayload ? fillMissing(existingPayload, generated).doc : generated;
      }
    } else {
      payload = draft();
    }
  } catch (e) {
    error = e instanceof AIError || e instanceof AppError ? e.message : "Generation failed";
    // Stop the batch when no further item can succeed either (budget used up, AI access removed or turned off).
    if (e instanceof AIError && (e.code === "AI_BUDGET_EXCEEDED" || e.code === "AI_NOT_ALLOWED" || e.code === "AI_DISABLED")) {
      await withWriteLock(() => prisma.importJob.update({ where: { id: jobId }, data: { status: "PAUSED" } }));
    }
  }
  const updated = await withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      await tx.importJobItem.update({
        where: { id: item.id },
        data: { status: payload ? "GENERATED" : "FAILED", payload: (payload ?? undefined) as Prisma.InputJsonValue | undefined, error },
      });
      return tx.importJob.update({
        where: { id: jobId },
        data: { processed: { increment: 1 }, failed: { increment: payload ? 0 : 1 } },
      });
    }),
  );
  return { done: false, job: updated, itemId: item.id, error };
}

export async function setImportJobStatus(userId: string, jobId: string, status: "PAUSED" | "PENDING" | "CANCELLED") {
  return withWriteLock(async () => {
    await ownJob(userId, jobId);
    return prisma.importJob.update({ where: { id: jobId }, data: { status } });
  });
}

export async function retryImportItem(userId: string, jobId: string, itemId: string) {
  return withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      const item = await tx.importJobItem.findFirst({ where: { id: itemId, jobId, job: { userId } } });
      if (!item) throw notFound("Import item");
      await tx.importJobItem.update({ where: { id: itemId }, data: { status: "PENDING", error: null } });
      await tx.importJob.update({
        where: { id: jobId },
        data: { status: "PENDING", processed: { decrement: 1 }, failed: { decrement: item.status === "FAILED" ? 1 : 0 } },
      });
    }),
  );
}

export async function updateImportItem(userId: string, jobId: string, itemId: string, input: { doc?: unknown; reject?: boolean }) {
  const item = await prisma.importJobItem.findFirst({ where: { id: itemId, jobId, job: { userId } } });
  if (!item) throw notFound("Import item");
  const data: Prisma.ImportJobItemUpdateInput = {};
  if (input.reject !== undefined) data.status = input.reject ? "REJECTED" : item.payload ? "GENERATED" : "PENDING";
  if (input.doc !== undefined) data.payload = vocabularyDocumentSchema.parse(input.doc) as Prisma.InputJsonValue;
  return withWriteLock(() => prisma.importJobItem.update({ where: { id: itemId }, data }));
}

/**
 * Save selected items. New terms are created (READY when complete, otherwise INCOMPLETE or DRAFT):
 * in the shared library for an ADMIN, as private entries for a USER. Existing terms are merged or
 * skipped. Merging only fills fields and sections that are empty in the existing entry: existing
 * content is never replaced, and an entry is not re-saved when nothing new was added.
 *
 * Spec §7.4: when a USER imports a word that is a visible shared entry, no private copy is made
 * and the shared content is left alone: the word joins their learning queue, the pasted context
 * becomes their own `sourceContext`, and the item is marked EXISTS_SHARED.
 */
export async function saveImportItems(
  actor: Actor,
  jobId: string,
  input: { itemIds: string[]; duplicates: "merge" | "skip"; keepAsDraft?: boolean },
) {
  const job = await ownJob(actor.id, jobId);
  const options = job.options as ImportJobOptions;
  const useAi = options.useAi === true;
  const aiItems = new Set(options.aiCompletedItems ?? []);
  const items = await prisma.importJobItem.findMany({ where: { jobId, id: { in: input.itemIds }, status: "GENERATED" } });
  const results: {
    itemId: string;
    term: string;
    outcome: "created" | "merged" | "skipped" | "queued" | "failed";
    vocabularyId?: string;
    status?: string;
    /** Sections filled in an existing entry (merge only). */
    changedSections?: string[];
    error?: string;
  }[] = [];
  for (const item of items) {
    try {
      const doc = parseVocabularyDocument(item.payload);
      const existing = await importTarget(actor, doc.headword);
      if (existing && existing.ownerId === null && actor.role !== "ADMIN") {
        await setQueued(actor.id, existing.id, true, { sourceContext: item.sourceContext ?? doc.sourceContext });
        await withWriteLock(() =>
          prisma.importJobItem.update({ where: { id: item.id }, data: { status: "EXISTS_SHARED", savedVocabularyId: existing.id } }),
        );
        results.push({ itemId: item.id, term: item.term, outcome: "queued", vocabularyId: existing.id, status: existing.contentStatus });
        continue;
      }
      if (existing) {
        if (input.duplicates === "skip") {
          results.push({ itemId: item.id, term: item.term, outcome: "skipped", vocabularyId: existing.id });
          continue;
        }
        // Fill-only merge: existing content is never replaced, only empty fields and sections are filled.
        const current = await getVocabularyDocument(actor, existing.id);
        const merged = fillMissing(current, doc, { provenance: (existing.fieldProvenance ?? {}) as ProvenanceMap });
        const tagsChanged = merged.doc.tags.join("|") !== current.tags.join("|");
        let status = existing.contentStatus;
        if (changedSections(current, merged.doc).length > 0 || tagsChanged) {
          const saved = await saveVocabulary(actor, merged.doc, {
            id: existing.id,
            source: aiItems.has(item.id) || useAi ? "AI" : "IMPORT",
          });
          status = saved.status;
        }
        await withWriteLock(() =>
          prisma.importJobItem.update({ where: { id: item.id }, data: { status: "SAVED", savedVocabularyId: existing.id } }),
        );
        results.push({
          itemId: item.id,
          term: item.term,
          outcome: "merged",
          vocabularyId: existing.id,
          status,
          changedSections: merged.applied,
        });
      } else {
        const saved = await saveVocabulary(actor, doc, {
          source: aiItems.has(item.id) || useAi ? "AI" : "IMPORT",
          keepAsDraft: input.keepAsDraft,
        });
        await withWriteLock(() =>
          prisma.importJobItem.update({ where: { id: item.id }, data: { status: "SAVED", savedVocabularyId: saved.id } }),
        );
        results.push({ itemId: item.id, term: item.term, outcome: "created", vocabularyId: saved.id, status: saved.status });
      }
    } catch (e) {
      results.push({ itemId: item.id, term: item.term, outcome: "failed", error: e instanceof Error ? e.message : "Failed" });
    }
  }
  return results;
}

export const completeImportItemsSchema = z.object({
  itemIds: z.array(z.string()).min(1).max(50),
  /** Learner confirmed that these terms (and their source sentences) may be sent to the AI provider. */
  privacyConfirmed: z.boolean().default(false),
});

/**
 * Complete CSV/JSON draft items with AI from the import preview.
 * Only the headword and its source sentence are sent; the generated entry fills
 * blanks in the imported payload and never replaces imported content.
 */
export async function completeImportItemsWithAi(actor: Actor, jobId: string, input: z.input<typeof completeImportItemsSchema>) {
  const opts = completeImportItemsSchema.parse(input);
  requireAiAccess(actor);
  const ai = await getAiConfig(actor);
  if (!ai.enabled) throw new AppError("AI_DISABLED", ai.reason ?? "AI is not available.", 409);
  if (!opts.privacyConfirmed)
    throw new AppError("PRIVACY_CONFIRMATION_REQUIRED", "Please confirm that these terms may be sent to the AI provider.", 400);
  await ownJob(actor.id, jobId);
  const items = await prisma.importJobItem.findMany({
    where: { jobId, id: { in: opts.itemIds }, status: "GENERATED" },
    orderBy: { order: "asc" },
  });
  const results: { itemId: string; term: string; ok: boolean; score?: number; ready?: boolean; error?: string }[] = [];
  for (const item of items) {
    try {
      const current = parseVocabularyDocument(item.payload ?? { headword: item.term });
      // Cheap failure cases first, so nothing is paid for content that cannot be saved.
      if (await knownToUser(actor, current.headword)) {
        throw new AppError("ALREADY_IN_LIBRARY", `"${current.headword}" is already in your library or the shared library.`, 409);
      }
      await assertTopicUsable(actor, current.topic);
      const generated = (await generateVocabulary(actor, item.term, { context: item.sourceContext ?? current.sourceContext })).doc;
      const merged = fillMissing(current, generated).doc;
      const report = assessCompleteness(merged);
      await withWriteLock(() =>
        prisma.$transaction(async (tx) => {
          const fresh = await tx.importJob.findUniqueOrThrow({ where: { id: jobId }, select: { options: true } });
          const o = fresh.options as ImportJobOptions;
          const aiCompletedItems = [...new Set([...(o.aiCompletedItems ?? []), item.id])];
          await tx.importJobItem.update({ where: { id: item.id }, data: { payload: merged as Prisma.InputJsonValue, error: null } });
          await tx.importJob.update({ where: { id: jobId }, data: { options: { ...o, aiCompletedItems } as Prisma.InputJsonValue } });
        }),
      );
      results.push({ itemId: item.id, term: item.term, ok: true, score: report.score, ready: report.ready });
    } catch (e) {
      const message = e instanceof AIError || e instanceof AppError ? e.message : "Generation failed";
      results.push({ itemId: item.id, term: item.term, ok: false, error: message });
      if (e instanceof AIError && (e.code === "AI_BUDGET_EXCEEDED" || e.code === "AI_DISABLED" || e.code === "AI_NOT_ALLOWED")) break;
    }
  }
  return { results };
}
