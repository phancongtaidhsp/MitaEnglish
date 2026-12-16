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

// ───────────────────────── Fill-only merge ─────────────────────────

const PER_SENSE_SECTIONS: readonly ContentSection[] = ["meaning", "synonyms", "collocations", "examples", "antonyms"];

const isBlank = (v: unknown): boolean =>
  v === null || v === undefined || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

/** Copy fields of `source` into `target` only where `target` is blank. Nested plain objects are filled recursively. */
function fillFields<T extends object>(target: T, source: T): T {
  const out = { ...target } as Record<string, unknown>;
  for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
    if (key === "id") continue;
    const current = out[key];
    if (isBlank(current)) {
      if (!isBlank(value)) out[key] = structuredClone(value);
    } else if (current && value && typeof current === "object" && typeof value === "object" && !Array.isArray(current)) {
      out[key] = fillFields(current as object, value as object);
    }
  }
  return out as T;
}

/**
 * Merge list items: items already present are kept as they are (blank fields filled from the
 * matching incoming item); new items are appended only when `append` is set, up to `max`.
 */
function mergeList<T>(
  current: T[],
  incoming: T[],
  keyOf: (item: T) => string,
  opts: { append: boolean; max: number; fill?: (current: T, incoming: T) => T },
): T[] {
  if (current.length === 0) return structuredClone(incoming.slice(0, opts.max));
  const byKey = new Map(incoming.map((item) => [keyOf(item), item]));
  const out = current.map((item) => {
    const match = byKey.get(keyOf(item));
    if (!match || typeof item !== "object" || item === null) return item;
    return opts.fill ? opts.fill(item, match) : (fillFields(item as object, match as object) as T);
  });
  if (opts.append) {
    const seen = new Set(out.map(keyOf));
    for (const item of incoming) {
      if (out.length >= opts.max) break;
      const key = keyOf(item);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(structuredClone(item));
    }
  }
  return out;
}

const textKey = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export interface FillMissingOptions {
  /** Sections that may be touched (default: all except basics' learner choices). */
  sections?: readonly ContentSection[];
  /**
   * Sections whose lists may receive *additional* items (e.g. sections that fail completeness).
   * Existing items are never removed or rewritten; without this only empty lists are filled.
   */
  appendTo?: readonly ContentSection[];
  /** Sections the learner edited by hand: never touched, even to append. */
  provenance?: ProvenanceMap;
}

/**
 * Fill-only merge used by import "merge existing" and bulk AI completion.
 *
 * Content already present in `existing` is never replaced or removed: only blank
 * scalar fields and empty lists are filled from `incoming`, plus optional appends
 * of new list items for the sections in `appendTo`. Senses are matched by
 * position; incoming senses are only added when the existing entry has none.
 * Manually edited (non-empty) sections are left alone entirely.
 */
export function fillMissing(
  existing: VocabularyDocument,
  incoming: VocabularyDocument,
  options: FillMissingOptions = {},
): { doc: VocabularyDocument; applied: ContentSection[]; preserved: ContentSection[] } {
  const doc: VocabularyDocument = structuredClone(existing);
  const allowed = new Set(options.sections ?? CONTENT_SECTIONS);
  const provenance = options.provenance ?? {};
  const locked = (s: ContentSection) => provenance[s]?.manual === true && !isSectionEmpty(existing, s);
  const can = (s: ContentSection) => allowed.has(s) && !locked(s);
  const append = (s: ContentSection) => (options.appendTo ?? []).includes(s) && can(s);

  if (can("basics")) {
    doc.cefr ??= incoming.cefr;
    doc.category ??= incoming.category;
    doc.topic ??= incoming.topic;
    doc.subtopic ??= incoming.subtopic;
  }
  if (can("pronunciation")) {
    doc.pronunciation = { uk: doc.pronunciation.uk ?? incoming.pronunciation.uk, us: doc.pronunciation.us ?? incoming.pronunciation.us };
  }
  if (can("register")) {
    doc.formality ??= incoming.formality;
    doc.registerNote ??= incoming.registerNote;
    doc.ukUsNote ??= incoming.ukUsNote;
  }
  if (can("mnemonic")) doc.mnemonic ??= incoming.mnemonic;
  doc.sourceContext ??= incoming.sourceContext;
  doc.tags = [...new Set([...doc.tags, ...incoming.tags])].sort().slice(0, 16);

  const listSection = <K extends "wordFamily" | "grammarPatterns" | "commonMistakes" | "confusedWith">(
    section: K & ContentSection,
    keyOf: (item: VocabularyDocument[K][number]) => string,
    max: number,
  ) => {
    if (!can(section)) return;
    (doc[section] as VocabularyDocument[K][number][]) = mergeList(
      doc[section] as VocabularyDocument[K][number][],
      incoming[section] as VocabularyDocument[K][number][],
      keyOf,
      { append: append(section), max },
    );
  };
  listSection("wordFamily", (w) => textKey(w.word), 12);
  listSection("grammarPatterns", (g) => textKey(g.pattern), 8);
  listSection("commonMistakes", (m) => textKey(m.incorrect), 8);
  listSection("confusedWith", (c) => textKey(c.word), 8);
  if (can("usageNotes"))
    doc.usageNotes = mergeList(doc.usageNotes, incoming.usageNotes, textKey, { append: append("usageNotes"), max: 10 });
  if (can("relatedWords"))
    doc.relatedWords = mergeList(doc.relatedWords, incoming.relatedWords, textKey, { append: append("relatedWords"), max: 16 });

  if (doc.senses.length === 0) {
    // Nothing to protect: take the incoming senses for the sections we may fill.
    if (PER_SENSE_SECTIONS.some((s) => can(s)) && incoming.senses.length > 0) {
      let withSenses: VocabularyDocument = doc;
      for (const s of PER_SENSE_SECTIONS) if (can(s)) withSenses = applySection(withSenses, incoming, s);
      doc.senses = withSenses.senses;
    }
  } else {
    doc.senses = doc.senses.map((sense, i) => {
      const src = incoming.senses[i];
      if (!src) return sense;
      let out = { ...sense };
      if (can("meaning")) {
        out.meaningVi = out.meaningVi.trim() ? out.meaningVi : src.meaningVi;
        out.definitionEn = out.definitionEn.trim() ? out.definitionEn : src.definitionEn;
        out.senseNoteVi ??= src.senseNoteVi;
        // Grammar details only make sense for the same part of speech.
        if (src.partOfSpeech === sense.partOfSpeech) out.grammar = fillFields(out.grammar, src.grammar);
      }
      if (can("synonyms")) {
        out.synonyms = mergeList(out.synonyms, src.synonyms, (s) => textKey(s.word), { append: append("synonyms"), max: 10 });
        out.synonymException ??= out.synonyms.length === 0 ? src.synonymException : null;
      }
      if (can("collocations")) {
        out.collocations = mergeList(out.collocations, src.collocations, (c) => textKey(c.phrase), {
          append: append("collocations"),
          max: Math.max(5, out.collocations.length),
          // The example translation and highlights belong to one example sentence: only take them
          // when the existing example is blank or the same sentence, never mix two sentences.
          fill: (cur, inc) => {
            const sameExample = !cur.example.trim() || textKey(cur.example) === textKey(inc.example);
            return sameExample ? fillFields(cur, inc) : { ...cur, meaningVi: cur.meaningVi.trim() ? cur.meaningVi : inc.meaningVi };
          },
        });
        out.collocationException ??= out.collocations.length === 0 ? src.collocationException : null;
      }
      if (can("examples"))
        out.examples = mergeList(out.examples, src.examples, (e) => textKey(e.en), { append: append("examples"), max: 20 });
      if (can("antonyms"))
        out.antonyms = mergeList(out.antonyms, src.antonyms, (a) => textKey(a.word), { append: append("antonyms"), max: 8 });
      out = { ...out, id: sense.id };
      return out;
    });
  }

  const applied = changedSections(existing, doc);
  const preserved = CONTENT_SECTIONS.filter((s) => !applied.includes(s) && !isSectionEmpty(incoming, s) && !isSectionEmpty(existing, s));
  return { doc, applied, preserved };
}
