import { CONTENT_SECTIONS, type ContentSection, type ContentSourceKind } from "./constants";
import type { Sense, VocabularyDocument } from "./schema";

/**
 * Content sections and provenance.
 *
 * Each section of a document records where its content came from. Sections a
 * learner edited by hand are flagged `manual` and are never overwritten by AI
 * enrichment unless the learner explicitly accepts the change in a preview.
 */

export interface SectionProvenance {
  source: ContentSourceKind;
  manual: boolean;
  model?: string | null;
  updatedAt: string;
}

export type ProvenanceMap = Partial<Record<ContentSection, SectionProvenance>>;

export const SECTION_LABELS: Record<ContentSection, string> = {
  basics: "Word, type, CEFR & topic",
  pronunciation: "IPA pronunciation",
  meaning: "Part of speech, meaning & definition",
  synonyms: "Synonyms",
  collocations: "Collocations",
  examples: "Examples",
  antonyms: "Antonyms",
  wordFamily: "Word family",
  grammarPatterns: "Grammar patterns",
  commonMistakes: "Common mistakes",
  confusedWith: "Frequently confused",
  register: "Formality & UK/US usage",
  mnemonic: "Memory tip",
  usageNotes: "Usage notes",
  relatedWords: "Related vocabulary",
};

type SenseSlice = Pick<Sense, "partOfSpeech" | "grammar" | "meaningVi" | "definitionEn" | "senseNoteVi">;

export function sectionValue(doc: VocabularyDocument, section: ContentSection): unknown {
  switch (section) {
    case "basics":
      return {
        headword: doc.headword,
        lemma: doc.lemma,
        type: doc.type,
        cefr: doc.cefr,
        category: doc.category,
        topic: doc.topic,
        subtopic: doc.subtopic,
        priority: doc.priority,
      };
    case "pronunciation":
      return doc.pronunciation;
    case "meaning":
      return doc.senses.map((s): SenseSlice => ({
        partOfSpeech: s.partOfSpeech,
        grammar: s.grammar,
        meaningVi: s.meaningVi,
        definitionEn: s.definitionEn,
        senseNoteVi: s.senseNoteVi,
      }));
    case "synonyms":
      return doc.senses.map((s) => ({ synonyms: s.synonyms, synonymException: s.synonymException }));
    case "collocations":
      return doc.senses.map((s) => ({ collocations: s.collocations, collocationException: s.collocationException }));
    case "examples":
      return doc.senses.map((s) => s.examples);
    case "antonyms":
      return doc.senses.map((s) => s.antonyms);
    case "wordFamily":
      return doc.wordFamily;
    case "grammarPatterns":
      return doc.grammarPatterns;
    case "commonMistakes":
      return doc.commonMistakes;
    case "confusedWith":
      return doc.confusedWith;
    case "register":
      return { formality: doc.formality, registerNote: doc.registerNote, ukUsNote: doc.ukUsNote };
    case "mnemonic":
      return doc.mnemonic;
    case "usageNotes":
      return doc.usageNotes;
    case "relatedWords":
      return doc.relatedWords;
  }
}

/** Stable JSON for comparisons (ignores sense ids). */
function stable(value: unknown): string {
  return JSON.stringify(value, (key, v) => (key === "id" ? undefined : v));
}

export function changedSections(before: VocabularyDocument | null, after: VocabularyDocument): ContentSection[] {
  if (!before) return CONTENT_SECTIONS.filter((s) => !isSectionEmpty(after, s));
  return CONTENT_SECTIONS.filter((s) => stable(sectionValue(before, s)) !== stable(sectionValue(after, s)));
}

export function isSectionEmpty(doc: VocabularyDocument, section: ContentSection): boolean {
  const v = sectionValue(doc, section);
  if (v === null || v === undefined || v === "") return true;
  if (Array.isArray(v)) {
    if (v.length === 0) return true;
    return v.every((item) => {
      if (Array.isArray(item)) return item.length === 0;
      if (item && typeof item === "object") {
        return Object.values(item).every((x) => x === null || x === "" || (Array.isArray(x) && x.length === 0));
      }
      return false;
    });
  }
  if (typeof v === "object") return Object.values(v as object).every((x) => x === null || x === "");
  return false;
}

function ensureSenses(target: VocabularyDocument, count: number, from: VocabularyDocument) {
  while (target.senses.length < count) {
    const src = from.senses[target.senses.length]!;
    target.senses.push({ ...src, id: undefined, synonyms: [], collocations: [], examples: [], antonyms: [] });
  }
}

/** Copy one section from `source` into a clone of `target`. */
export function applySection(target: VocabularyDocument, source: VocabularyDocument, section: ContentSection): VocabularyDocument {
  const out: VocabularyDocument = structuredClone(target);
  const perSense = ["meaning", "synonyms", "collocations", "examples", "antonyms"].includes(section);
  if (perSense) ensureSenses(out, source.senses.length, source);
  switch (section) {
    case "basics":
      Object.assign(out, sectionValue(source, "basics") as object);
      break;
    case "pronunciation":
      out.pronunciation = { ...source.pronunciation };
      break;
    case "meaning":
      source.senses.forEach((s, i) => {
        Object.assign(out.senses[i]!, {
          partOfSpeech: s.partOfSpeech,
          grammar: s.grammar,
          meaningVi: s.meaningVi,
          definitionEn: s.definitionEn,
          senseNoteVi: s.senseNoteVi,
        });
      });
      break;
    case "synonyms":
      source.senses.forEach((s, i) => Object.assign(out.senses[i]!, { synonyms: s.synonyms, synonymException: s.synonymException }));
      break;
    case "collocations":
      source.senses.forEach((s, i) =>
        Object.assign(out.senses[i]!, { collocations: s.collocations, collocationException: s.collocationException }),
      );
      break;
    case "examples":
      source.senses.forEach((s, i) => (out.senses[i]!.examples = s.examples));
      break;
    case "antonyms":
      source.senses.forEach((s, i) => (out.senses[i]!.antonyms = s.antonyms));
      break;
    case "register":
      out.formality = source.formality;
      out.registerNote = source.registerNote;
      out.ukUsNote = source.ukUsNote;
      break;
    case "wordFamily":
    case "grammarPatterns":
    case "commonMistakes":
    case "confusedWith":
    case "usageNotes":
    case "relatedWords":
      (out as Record<string, unknown>)[section] = structuredClone(source[section]);
      break;
    case "mnemonic":
      out.mnemonic = source.mnemonic;
      break;
  }
  return out;
}

/**
 * Merge AI-generated content into an existing document.
 * Sections the learner edited manually are kept unless listed in `overwrite`.
 * Empty sections are always filled.
 */
export function mergeGenerated(
  existing: VocabularyDocument,
  generated: VocabularyDocument,
  provenance: ProvenanceMap,
  options: { sections?: readonly ContentSection[]; overwrite?: readonly ContentSection[] } = {},
): { doc: VocabularyDocument; applied: ContentSection[]; preserved: ContentSection[] } {
  let doc = structuredClone(existing);
  const applied: ContentSection[] = [];
  const preserved: ContentSection[] = [];
  const sections = options.sections ?? CONTENT_SECTIONS;
  for (const section of sections) {
    if (section === "basics") continue; // headword/type/category stay the learner's choice
    if (isSectionEmpty(generated, section)) continue;
    const manual = provenance[section]?.manual === true && !isSectionEmpty(existing, section);
    if (manual && !options.overwrite?.includes(section)) {
      preserved.push(section);
      continue;
    }
    doc = applySection(doc, generated, section);
    applied.push(section);
  }
  // Fill basic metadata that is still missing without touching learner choices.
  doc.cefr ??= generated.cefr;
  doc.topic ??= generated.topic;
  doc.subtopic ??= generated.subtopic;
  doc.category ??= generated.category;
  return { doc, applied, preserved };
}

export function updateProvenance(
  current: ProvenanceMap,
  sections: readonly ContentSection[],
  source: ContentSourceKind,
  model?: string | null,
): ProvenanceMap {
  const now = new Date().toISOString();
  const next: ProvenanceMap = { ...current };
  for (const s of sections) next[s] = { source, manual: source === "MANUAL", model: model ?? null, updatedAt: now };
  return next;
}
