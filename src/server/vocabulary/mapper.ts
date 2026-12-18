import type { Prisma } from "@/generated/prisma/client";
import type { ContentSourceKind } from "@/lib/vocabulary/constants";
import { parseVocabularyDocument, type VocabularyDocument } from "@/lib/vocabulary/schema";

/** Prisma include that loads everything needed to rebuild a VocabularyDocument. */
export const documentInclude = {
  pronunciations: true,
  topic: true,
  senses: {
    orderBy: { order: "asc" },
    include: {
      examples: { orderBy: { order: "asc" } },
      synonyms: { orderBy: { order: "asc" } },
      antonyms: { orderBy: { order: "asc" } },
      collocations: { orderBy: { order: "asc" } },
    },
  },
  wordFamily: { orderBy: { order: "asc" } },
  usageNotes: { orderBy: [{ kind: "asc" }, { order: "asc" }] },
  tags: { include: { tag: true } },
} satisfies Prisma.VocabularyInclude;

export type VocabularyWithDocument = Prisma.VocabularyGetPayload<{ include: typeof documentInclude }>;

const asStrings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

/**
 * Rebuild the canonical document from normalized rows. `sourceContext` is per learner
 * (VocabularyProgress), so callers pass the reader's own value; without it the field is null.
 */
export function rowToDocument(v: VocabularyWithDocument, personal: { sourceContext: string | null } | null = null): VocabularyDocument {
  const notes = (kind: string) => v.usageNotes.filter((n) => n.kind === kind);
  return parseVocabularyDocument({
    headword: v.headword,
    lemma: v.lemma,
    type: v.type,
    cefr: v.cefr,
    cefrSource: v.cefrEstimated ? "ESTIMATED" : "REFERENCE",
    category: v.categoryKey,
    topic: v.topic?.name ?? null,
    subtopic: v.subtopic,
    priority: v.priority,
    pronunciation: {
      uk: v.pronunciations.find((p) => p.accent === "UK")?.ipa ?? null,
      us: v.pronunciations.find((p) => p.accent === "US")?.ipa ?? null,
    },
    senses: v.senses.map((s) => ({
      id: s.id,
      partOfSpeech: s.partOfSpeech,
      grammar: s.grammar,
      meaningVi: s.meaningVi,
      definitionEn: s.definitionEn,
      senseNoteVi: s.senseNoteVi,
      synonymException: s.synonymException,
      collocationException: s.collocationException,
      synonyms: s.synonyms.map((x) => ({
        word: x.word,
        meaningVi: x.meaningVi,
        partOfSpeech: x.partOfSpeech,
        note: x.note,
        example: x.example,
      })),
      antonyms: s.antonyms.map((x) => ({ word: x.word, meaningVi: x.meaningVi, note: x.note })),
      collocations: s.collocations.map((x) => ({
        phrase: x.phrase,
        meaningVi: x.meaningVi,
        example: x.example,
        exampleVi: x.exampleVi,
        highlights: asStrings(x.highlights),
      })),
      examples: s.examples.map((x) => ({
        kind: x.kind,
        context: x.context,
        en: x.en,
        vi: x.vi,
        highlights: asStrings(x.highlights),
      })),
    })),
    wordFamily: v.wordFamily.map((w) => ({ word: w.word, partOfSpeech: w.partOfSpeech, meaningVi: w.meaningVi })),
    grammarPatterns: notes("GRAMMAR_PATTERN").map((n) => ({ pattern: n.label, example: n.value ?? "", exampleVi: n.explanation })),
    commonMistakes: notes("COMMON_MISTAKE").map((n) => ({
      incorrect: n.label,
      correct: n.value ?? "",
      explanationVi: n.explanation ?? "",
    })),
    confusedWith: notes("CONFUSED_WITH").map((n) => ({ word: n.label, explanationVi: n.explanation ?? "", example: n.value })),
    formality: v.formality,
    registerNote: v.registerNote,
    ukUsNote: v.ukUsNote,
    mnemonic: v.mnemonic,
    usageNotes: notes("USAGE_NOTE").map((n) => n.label),
    relatedWords: notes("RELATED_WORD").map((n) => n.label),
    // Alphabetical, so the order is the same on SQLite and PostgreSQL.
    tags: v.tags.map((t) => t.tag.name).sort((a, b) => a.localeCompare(b)),
    sourceContext: personal?.sourceContext ?? null,
  });
}

/** Child rows of one sense (everything except the sense row itself). */
export function senseChildrenData(
  sense: VocabularyDocument["senses"][number],
  sources: { synonyms: ContentSourceKind; collocations: ContentSourceKind; examples: ContentSourceKind },
) {
  return {
    examples: sense.examples.map((e, order) => ({
      order,
      kind: e.kind,
      context: e.context,
      en: e.en,
      vi: e.vi,
      highlights: e.highlights,
      source: sources.examples,
    })),
    synonyms: sense.synonyms.map((s, order) => ({
      order,
      word: s.word,
      meaningVi: s.meaningVi,
      partOfSpeech: s.partOfSpeech,
      note: s.note,
      example: s.example,
      source: sources.synonyms,
    })),
    antonyms: sense.antonyms.map((a, order) => ({ order, word: a.word, meaningVi: a.meaningVi, note: a.note })),
    collocations: sense.collocations.map((c, order) => ({
      order,
      phrase: c.phrase,
      meaningVi: c.meaningVi,
      example: c.example,
      exampleVi: c.exampleVi,
      highlights: c.highlights,
      source: sources.collocations,
    })),
  };
}

export function usageNoteRows(doc: VocabularyDocument) {
  return [
    ...doc.grammarPatterns.map((g, order) => ({
      kind: "GRAMMAR_PATTERN" as const,
      order,
      label: g.pattern,
      value: g.example,
      explanation: g.exampleVi,
    })),
    ...doc.commonMistakes.map((m, order) => ({
      kind: "COMMON_MISTAKE" as const,
      order,
      label: m.incorrect,
      value: m.correct,
      explanation: m.explanationVi,
    })),
    ...doc.confusedWith.map((c, order) => ({
      kind: "CONFUSED_WITH" as const,
      order,
      label: c.word,
      value: c.example,
      explanation: c.explanationVi,
    })),
    ...doc.usageNotes.map((n, order) => ({ kind: "USAGE_NOTE" as const, order, label: n, value: null, explanation: null })),
    ...doc.relatedWords.map((w, order) => ({ kind: "RELATED_WORD" as const, order, label: w, value: null, explanation: null })),
  ];
}
