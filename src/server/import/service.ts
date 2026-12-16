import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { prisma, withWriteLock } from "@/server/db";
import { AppError, notFound } from "@/server/errors";
import { getAiConfig } from "@/server/ai/config";
import { AIError } from "@/server/ai/provider";
import { extractVocabulary, generateVocabulary } from "@/server/ai/services";
import { getVocabularyDocument, saveVocabulary } from "@/server/vocabulary/repository";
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

export async function createImportJob(input: z.input<typeof createImportSchema>) {
  const opts = createImportSchema.parse(input);
  const ai = await getAiConfig();
  if (opts.useAi) {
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
      const items = await extractVocabulary(opts.text, opts.maxItems);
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
  const existing = await prisma.vocabulary.findMany({
    where: { normalizedKey: { in: drafts.map((d) => normalizedKey(d.term)) } },
    select: { id: true, normalizedKey: true },
  });
  const existingMap = new Map(existing.map((e) => [e.normalizedKey, e.id]));

  return withWriteLock(() =>
    prisma.importJob.create({
      data: {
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

export async function getImportJob(id: string) {
  const job = await prisma.importJob.findUnique({ where: { id }, include: { items: { orderBy: { order: "asc" } } } });
  if (!job) throw notFound("Import job");
  return {
    ...job,
    items: job.items.map((i) => {
      const doc = i.payload ? safeParseVocabularyDocument(i.payload) : null;
      const report = doc?.success ? assessCompleteness(doc.data) : null;
      return { ...i, completeness: report ? { ready: report.ready, score: report.score, missing: report.errors.length } : null };
    }),
  };
}

export async function listImportJobs() {
  return prisma.importJob.findMany({ orderBy: { createdAt: "desc" }, take: 20 });
}

/** Process the next pending item (one per call, so progress persists and jobs resume after restarts). */
export async function processNextImportItem(jobId: string) {
  const job = await prisma.importJob.findUnique({ where: { id: jobId } });
  if (!job) throw notFound("Import job");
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
  let payload: VocabularyDocument | null = null;
  let error: string | null = null;
  try {
    if (useAi) {
      const generated = (await generateVocabulary(item.term, { context: item.sourceContext })).doc;
      payload = existingPayload ? fillMissing(existingPayload, generated).doc : generated;
    } else {
      payload = existingPayload ?? { ...draftDocument(item.term), sourceContext: item.sourceContext };
    }
  } catch (e) {
    error = e instanceof AIError || e instanceof AppError ? e.message : "Generation failed";
    if (e instanceof AIError && e.code === "AI_BUDGET_EXCEEDED") {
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

export async function setImportJobStatus(jobId: string, status: "PAUSED" | "PENDING" | "CANCELLED") {
  return withWriteLock(() => prisma.importJob.update({ where: { id: jobId }, data: { status } }));
}

export async function retryImportItem(jobId: string, itemId: string) {
  return withWriteLock(() =>
    prisma.$transaction(async (tx) => {
      const item = await tx.importJobItem.findUnique({ where: { id: itemId } });
      if (!item || item.jobId !== jobId) throw notFound("Import item");
      await tx.importJobItem.update({ where: { id: itemId }, data: { status: "PENDING", error: null } });
      await tx.importJob.update({
        where: { id: jobId },
        data: { status: "PENDING", processed: { decrement: 1 }, failed: { decrement: item.status === "FAILED" ? 1 : 0 } },
      });
    }),
  );
}

export async function updateImportItem(jobId: string, itemId: string, input: { doc?: unknown; reject?: boolean }) {
  const item = await prisma.importJobItem.findUnique({ where: { id: itemId } });
  if (!item || item.jobId !== jobId) throw notFound("Import item");
  const data: Prisma.ImportJobItemUpdateInput = {};
  if (input.reject !== undefined) data.status = input.reject ? "REJECTED" : item.payload ? "GENERATED" : "PENDING";
  if (input.doc !== undefined) data.payload = vocabularyDocumentSchema.parse(input.doc) as Prisma.InputJsonValue;
  return withWriteLock(() => prisma.importJobItem.update({ where: { id: itemId }, data }));
}

/**
 * Save selected items. New terms are created (READY when complete, otherwise
 * INCOMPLETE or DRAFT); existing terms are merged or skipped. Merging only fills
 * fields and sections that are empty in the existing entry: existing content is
 * never replaced, and an entry is not re-saved when nothing new was added.
 */
export async function saveImportItems(jobId: string, input: { itemIds: string[]; duplicates: "merge" | "skip"; keepAsDraft?: boolean }) {
  const job = await prisma.importJob.findUnique({ where: { id: jobId } });
  if (!job) throw notFound("Import job");
  const options = job.options as ImportJobOptions;
  const useAi = options.useAi === true;
  const aiItems = new Set(options.aiCompletedItems ?? []);
  const items = await prisma.importJobItem.findMany({ where: { jobId, id: { in: input.itemIds }, status: "GENERATED" } });
  const results: {
    itemId: string;
    term: string;
    outcome: "created" | "merged" | "skipped" | "failed";
    vocabularyId?: string;
    status?: string;
    /** Sections filled in an existing entry (merge only). */
    changedSections?: string[];
    error?: string;
  }[] = [];
  for (const item of items) {
    try {
      const doc = parseVocabularyDocument(item.payload);
      const existing = await prisma.vocabulary.findUnique({
        where: { normalizedKey: normalizedKey(doc.headword) },
        select: { id: true, fieldProvenance: true, contentStatus: true },
      });
      if (existing) {
        if (input.duplicates === "skip") {
          results.push({ itemId: item.id, term: item.term, outcome: "skipped", vocabularyId: existing.id });
          continue;
        }
        // Fill-only merge: existing content is never replaced, only empty fields and sections are filled.
        const current = await getVocabularyDocument(existing.id);
        const merged = fillMissing(current, doc, { provenance: (existing.fieldProvenance ?? {}) as ProvenanceMap });
        const tagsChanged = merged.doc.tags.join("|") !== current.tags.join("|");
        let status = existing.contentStatus;
        if (changedSections(current, merged.doc).length > 0 || tagsChanged) {
          const saved = await saveVocabulary({ id: existing.id, doc: merged.doc, source: aiItems.has(item.id) || useAi ? "AI" : "IMPORT" });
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
        const saved = await saveVocabulary({
          doc,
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
export async function completeImportItemsWithAi(jobId: string, input: z.input<typeof completeImportItemsSchema>) {
  const opts = completeImportItemsSchema.parse(input);
  const ai = await getAiConfig();
  if (!ai.enabled) throw new AppError("AI_DISABLED", ai.reason ?? "AI is not available.", 409);
  if (!opts.privacyConfirmed)
    throw new AppError("PRIVACY_CONFIRMATION_REQUIRED", "Please confirm that these terms may be sent to the AI provider.", 400);
  const job = await prisma.importJob.findUnique({ where: { id: jobId } });
  if (!job) throw notFound("Import job");
  const items = await prisma.importJobItem.findMany({
    where: { jobId, id: { in: opts.itemIds }, status: "GENERATED" },
    orderBy: { order: "asc" },
  });
  const results: { itemId: string; term: string; ok: boolean; score?: number; ready?: boolean; error?: string }[] = [];
  for (const item of items) {
    try {
      const current = parseVocabularyDocument(item.payload ?? { headword: item.term });
      const generated = (await generateVocabulary(item.term, { context: item.sourceContext ?? current.sourceContext })).doc;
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
      if (e instanceof AIError && (e.code === "AI_BUDGET_EXCEEDED" || e.code === "AI_DISABLED")) break;
    }
  }
  return { results };
}
