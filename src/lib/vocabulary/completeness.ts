import { VERB_LIKE_POS } from "./constants";
import { missingHighlights } from "./highlight";
import type { ExampleSentence, Sense, VocabularyDocument } from "./schema";

/**
 * Content completeness rules (product requirement §6 / §8).
 *
 * `errors` block READY status. `warnings` are quality hints that never block.
 * Structural validity (types, lengths) is handled by the Zod schema; this module
 * checks that the *learning content* is complete.
 */

export interface CompletenessIssue {
  path: string;
  message: string;
  section: string;
}

export interface CompletenessReport {
  ready: boolean;
  /** 0–100, share of mandatory checks that pass. */
  score: number;
  errors: CompletenessIssue[];
  warnings: CompletenessIssue[];
}

export const MIN_SYNONYMS = 3;
export const MIN_COLLOCATIONS = 3;
export const MAX_RECOMMENDED_COLLOCATIONS = 5;
export const MIN_WORKPLACE_EXAMPLES_PER_SENSE = 2;

/** IPA transcription in slashes, e.g. /ˈmɪt.ɪ.ɡeɪt/ */
const IPA_PATTERN = /^\/[^/]+\/$/;
const IPA_SYMBOLS = /[ˈˌəɪʊɛæɑɒɔʌʃʒθðŋɜːɡɹɚɝ]/u;

class Checker {
  errors: CompletenessIssue[] = [];
  warnings: CompletenessIssue[] = [];
  total = 0;
  passed = 0;

  require(condition: boolean, path: string, section: string, message: string) {
    this.total += 1;
    if (condition) this.passed += 1;
    else this.errors.push({ path, section, message });
    return condition;
  }

  warn(condition: boolean, path: string, section: string, message: string) {
    if (!condition) this.warnings.push({ path, section, message });
  }
}

const filled = (value: string | null | undefined) => typeof value === "string" && value.trim().length > 0;

function containsPhrase(text: string, phrase: string): boolean {
  const t = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, " ")} `;
  const p = phrase
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .trim();
  return p.length > 0 && t.includes(` ${p} `);
}

function checkExample(c: Checker, ex: ExampleSentence, path: string) {
  c.require(filled(ex.en), `${path}.en`, "examples", "English sentence is missing");
  c.require(filled(ex.vi), `${path}.vi`, "examples", "Vietnamese translation is missing");
  c.require(ex.highlights.length > 0, `${path}.highlights`, "examples", "Target vocabulary highlight is missing");
  if (filled(ex.en) && ex.highlights.length > 0) {
    const missing = missingHighlights(ex.en, ex.highlights);
    c.require(missing.length === 0, `${path}.highlights`, "examples", `Highlight not found in sentence: ${missing.join(", ")}`);
  }
  c.require(filled(ex.context), `${path}.context`, "examples", "Context or IELTS topic is missing");
}

function checkSense(c: Checker, doc: VocabularyDocument, sense: Sense, i: number) {
  const p = `senses[${i}]`;
  c.require(filled(sense.meaningVi), `${p}.meaningVi`, "meaning", "Vietnamese meaning is missing");
  c.require(filled(sense.definitionEn), `${p}.definitionEn`, "meaning", "English definition is missing");
  if (filled(sense.definitionEn) && doc.headword.trim().includes(" ")) {
    c.require(
      !containsPhrase(sense.definitionEn, doc.headword),
      `${p}.definitionEn`,
      "meaning",
      "Definition is circular (it repeats the headword)",
    );
  } else if (filled(sense.definitionEn)) {
    c.require(
      !containsPhrase(sense.definitionEn, doc.lemma || doc.headword),
      `${p}.definitionEn`,
      "meaning",
      "Definition is circular (it repeats the headword)",
    );
  }

  // Grammar information that applies to this part of speech.
  if (VERB_LIKE_POS.includes(sense.partOfSpeech)) {
    c.require(sense.grammar.transitivity !== null, `${p}.grammar.transitivity`, "meaning", "Transitivity is missing for a verb");
    const vf = sense.grammar.verbForms;
    c.require(
      vf !== null && filled(vf.thirdPerson) && filled(vf.pastSimple) && filled(vf.pastParticiple) && filled(vf.presentParticiple),
      `${p}.grammar.verbForms`,
      "meaning",
      "Verb conjugations are incomplete",
    );
  }
  if (sense.partOfSpeech === "NOUN") {
    c.require(sense.grammar.countability !== null, `${p}.grammar.countability`, "meaning", "Countability is missing for a noun");
  }

  // Synonyms: at least three, or a reviewed exception.
  const completeSynonyms = sense.synonyms.filter((s) => filled(s.word) && filled(s.meaningVi) && filled(s.note) && filled(s.example));
  const synonymOk = completeSynonyms.length >= MIN_SYNONYMS || filled(sense.synonymException);
  c.require(
    synonymOk,
    `${p}.synonyms`,
    "synonyms",
    `Needs ${MIN_SYNONYMS} complete synonyms (word, Vietnamese meaning, usage note, example) or a justified exception`,
  );
  sense.synonyms.forEach((s, j) => {
    c.require(
      filled(s.word) && filled(s.meaningVi) && filled(s.note) && filled(s.example),
      `${p}.synonyms[${j}]`,
      "synonyms",
      `Synonym "${s.word || "?"}" is incomplete`,
    );
    c.warn(s.word.toLowerCase() !== doc.headword.toLowerCase(), `${p}.synonyms[${j}]`, "synonyms", "Synonym repeats the headword");
  });

  // Collocations: three to five, or a reviewed exception.
  const collocationOk = sense.collocations.length >= MIN_COLLOCATIONS || filled(sense.collocationException);
  c.require(
    collocationOk,
    `${p}.collocations`,
    "collocations",
    `Needs ${MIN_COLLOCATIONS}–${MAX_RECOMMENDED_COLLOCATIONS} collocations or a justified exception`,
  );
  c.warn(
    sense.collocations.length <= MAX_RECOMMENDED_COLLOCATIONS,
    `${p}.collocations`,
    "collocations",
    `More than ${MAX_RECOMMENDED_COLLOCATIONS} collocations; consider trimming`,
  );
  sense.collocations.forEach((col, j) => {
    const cp = `${p}.collocations[${j}]`;
    c.require(
      filled(col.phrase) && filled(col.meaningVi) && filled(col.example) && filled(col.exampleVi),
      cp,
      "collocations",
      `Collocation "${col.phrase || "?"}" needs a Vietnamese meaning, example and example translation`,
    );
    if (filled(col.example)) {
      const missing = col.highlights.length === 0 ? ["(none)"] : missingHighlights(col.example, col.highlights);
      c.require(missing.length === 0, `${cp}.highlights`, "collocations", `Collocation highlight not found: ${missing.join(", ")}`);
    }
  });

  // Workplace examples: at least two per sense.
  const workplace = sense.examples.filter((e) => e.kind === "WORKPLACE");
  c.require(
    workplace.length >= MIN_WORKPLACE_EXAMPLES_PER_SENSE,
    `${p}.examples`,
    "examples",
    `Needs at least ${MIN_WORKPLACE_EXAMPLES_PER_SENSE} workplace examples for this sense`,
  );
  sense.examples.forEach((ex, j) => checkExample(c, ex, `${p}.examples[${j}]`));
}

export function assessCompleteness(doc: VocabularyDocument): CompletenessReport {
  const c = new Checker();

  c.require(filled(doc.headword), "headword", "basics", "Headword is missing");
  c.require(doc.cefr !== null, "cefr", "basics", "CEFR level is missing");
  c.require(filled(doc.topic), "topic", "basics", "Topic is missing");

  for (const accent of ["uk", "us"] as const) {
    const ipa = doc.pronunciation[accent];
    const label = accent === "uk" ? "British" : "American";
    if (c.require(filled(ipa), `pronunciation.${accent}`, "pronunciation", `${label} IPA is missing`)) {
      c.require(
        IPA_PATTERN.test(ipa!) && IPA_SYMBOLS.test(ipa!),
        `pronunciation.${accent}`,
        "pronunciation",
        `${label} IPA must be a slash-delimited transcription using IPA symbols`,
      );
      c.warn(!/g/.test(ipa!), `pronunciation.${accent}`, "pronunciation", "Use the IPA ɡ (U+0261) instead of the letter g");
    }
  }

  c.require(doc.senses.length > 0, "senses", "meaning", "At least one sense is required");
  doc.senses.forEach((sense, i) => checkSense(c, doc, sense, i));

  const allExamples = doc.senses.flatMap((s) => s.examples);
  c.require(
    allExamples.some((e) => e.kind === "IELTS_SPEAKING"),
    "examples",
    "examples",
    "Needs at least one IELTS Speaking example",
  );
  c.require(
    allExamples.some((e) => e.kind === "IELTS_WRITING"),
    "examples",
    "examples",
    "Needs at least one IELTS Writing Task 2 example",
  );

  // Additional information: encouraged, never blocking.
  c.warn(doc.commonMistakes.length > 0, "commonMistakes", "commonMistakes", "No common mistakes documented");
  c.warn(filled(doc.mnemonic), "mnemonic", "mnemonic", "No memory tip");
  c.warn(doc.formality !== null, "formality", "register", "Formality/register not set");
  c.warn(doc.type !== "WORD" || doc.wordFamily.length > 0, "wordFamily", "wordFamily", "No word family listed");
  doc.commonMistakes.forEach((m, i) =>
    c.warn(
      filled(m.incorrect) && filled(m.correct) && filled(m.explanationVi),
      `commonMistakes[${i}]`,
      "commonMistakes",
      "Common mistake is incomplete",
    ),
  );
  const sentences = allExamples.map((e) => e.en.trim().toLowerCase()).filter(Boolean);
  c.warn(new Set(sentences).size === sentences.length, "examples", "examples", "Duplicate example sentences");

  const score = c.total === 0 ? 0 : Math.round((c.passed / c.total) * 100);
  return { ready: c.errors.length === 0, score, errors: c.errors, warnings: c.warnings };
}

/** Group issue messages by section for compact display. */
export function summarizeMissing(report: CompletenessReport): { section: string; count: number }[] {
  const map = new Map<string, number>();
  for (const e of report.errors) map.set(e.section, (map.get(e.section) ?? 0) + 1);
  return [...map.entries()].map(([section, count]) => ({ section, count }));
}
