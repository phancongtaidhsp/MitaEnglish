import fs from "node:fs";
import path from "node:path";
import { assessCompleteness, type CompletenessReport } from "@/lib/vocabulary/completeness";
import { normalizedKey, safeParseVocabularyDocument, type VocabularyDocument } from "@/lib/vocabulary/schema";

export const SEED_ROOT = path.join(process.cwd(), "content", "seed");
export const SEED_ENTRIES_DIR = path.join(SEED_ROOT, "entries");
export const SEED_REVIEW_FILE = path.join(SEED_ROOT, "linguistic-review.json");

export interface SeedEntryResult {
  file: string;
  doc: VocabularyDocument | null;
  structuralErrors: string[];
  completeness: CompletenessReport | null;
}

export interface LinguisticReviewRecord {
  status: "UNREVIEWED" | "AI_REVIEWED" | "HUMAN_VERIFIED";
  reviewer?: string;
  reviewedAt?: string;
  notes?: string;
}

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]))
    .filter((f) => f.endsWith(".json"))
    .sort();
}

export function listSeedFiles(root = SEED_ENTRIES_DIR): string[] {
  return walk(root);
}

export function loadSeedEntry(file: string): SeedEntryResult {
  const rel = path.relative(process.cwd(), file);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    return { file: rel, doc: null, structuralErrors: [`Invalid JSON: ${(error as Error).message}`], completeness: null };
  }
  const parsed = safeParseVocabularyDocument(raw);
  if (!parsed.success) {
    return {
      file: rel,
      doc: null,
      structuralErrors: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
      completeness: null,
    };
  }
  return { file: rel, doc: parsed.data, structuralErrors: [], completeness: assessCompleteness(parsed.data) };
}

export function loadSeedEntries(files = listSeedFiles()): SeedEntryResult[] {
  return files.map(loadSeedEntry);
}

export function loadLinguisticReview(): Record<string, LinguisticReviewRecord> {
  if (!fs.existsSync(SEED_REVIEW_FILE)) return {};
  return JSON.parse(fs.readFileSync(SEED_REVIEW_FILE, "utf8")) as Record<string, LinguisticReviewRecord>;
}

export interface SeedQualityReport {
  totalFiles: number;
  totalEntries: number;
  completeEntries: number;
  structurallyInvalid: { file: string; errors: string[] }[];
  incomplete: { file: string; headword: string; errors: string[] }[];
  duplicates: { key: string; files: string[] }[];
  duplicateSentences: { sentence: string; files: string[] }[];
  templatedSentences: { template: string; files: string[] }[];
  warnings: { file: string; warnings: string[] }[];
  reviewStatus: Record<string, number>;
  requiringLinguisticReview: string[];
  categoryDistribution: Record<string, number>;
  cefrDistribution: Record<string, number>;
  typeDistribution: Record<string, number>;
  senseCount: number;
  exampleCount: number;
  ok: boolean;
}

const countBy = <T>(items: T[], key: (t: T) => string) =>
  items.reduce<Record<string, number>>((acc, item) => {
    const k = key(item);
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});

/** Global checks across all entries: duplicates, repeated or templated sentences, distributions. */
export function buildSeedQualityReport(results: SeedEntryResult[]): SeedQualityReport {
  const valid = results.filter((r) => r.doc !== null) as (SeedEntryResult & { doc: VocabularyDocument })[];
  const review = loadLinguisticReview();

  const byKey = new Map<string, string[]>();
  for (const r of valid) {
    const k = normalizedKey(r.doc.headword);
    byKey.set(k, [...(byKey.get(k) ?? []), r.file]);
  }

  const bySentence = new Map<string, Set<string>>();
  const byTemplate = new Map<string, Set<string>>();
  for (const r of valid) {
    const sentences: { en: string; highlights: string[] }[] = r.doc.senses.flatMap((s) => [
      ...s.examples.map((e) => ({ en: e.en, highlights: e.highlights })),
      ...s.collocations.map((c) => ({ en: c.example, highlights: c.highlights })),
    ]);
    for (const s of sentences) {
      const norm = s.en.trim().toLowerCase();
      if (!norm) continue;
      bySentence.set(norm, (bySentence.get(norm) ?? new Set()).add(r.file));
      let template = norm;
      for (const h of s.highlights) template = template.replace(h.toLowerCase(), "<x>");
      if (template.includes("<x>")) byTemplate.set(template, (byTemplate.get(template) ?? new Set()).add(r.file));
    }
  }

  const reviewStatus: Record<string, number> = { UNREVIEWED: 0, AI_REVIEWED: 0, HUMAN_VERIFIED: 0 };
  const requiringLinguisticReview: string[] = [];
  for (const r of valid) {
    const status = review[normalizedKey(r.doc.headword)]?.status ?? "UNREVIEWED";
    reviewStatus[status] = (reviewStatus[status] ?? 0) + 1;
    if (status !== "HUMAN_VERIFIED") requiringLinguisticReview.push(r.doc.headword);
  }

  const incomplete = valid
    .filter((r) => !r.completeness!.ready)
    .map((r) => ({ file: r.file, headword: r.doc.headword, errors: r.completeness!.errors.map((e) => `${e.path}: ${e.message}`) }));
  const duplicates = [...byKey.entries()].filter(([, f]) => f.length > 1).map(([key, files]) => ({ key, files }));
  const duplicateSentences = [...bySentence.entries()].filter(([, f]) => f.size > 1).map(([sentence, f]) => ({ sentence, files: [...f] }));
  const templatedSentences = [...byTemplate.entries()].filter(([, f]) => f.size > 1).map(([template, f]) => ({ template, files: [...f] }));
  const structurallyInvalid = results
    .filter((r) => r.structuralErrors.length > 0)
    .map((r) => ({ file: r.file, errors: r.structuralErrors }));

  return {
    totalFiles: results.length,
    totalEntries: valid.length,
    completeEntries: valid.length - incomplete.length,
    structurallyInvalid,
    incomplete,
    duplicates,
    duplicateSentences,
    templatedSentences,
    warnings: valid
      .filter((r) => r.completeness!.warnings.length > 0)
      .map((r) => ({ file: r.file, warnings: r.completeness!.warnings.map((w) => `${w.path}: ${w.message}`) })),
    reviewStatus,
    requiringLinguisticReview,
    categoryDistribution: countBy(valid, (r) => r.doc.category ?? "UNCATEGORIZED"),
    cefrDistribution: countBy(valid, (r) => r.doc.cefr ?? "UNKNOWN"),
    typeDistribution: countBy(valid, (r) => r.doc.type),
    senseCount: valid.reduce((n, r) => n + r.doc.senses.length, 0),
    exampleCount: valid.reduce((n, r) => n + r.doc.senses.reduce((m, s) => m + s.examples.length, 0), 0),
    ok: structurallyInvalid.length === 0 && incomplete.length === 0 && duplicates.length === 0 && duplicateSentences.length === 0,
  };
}
