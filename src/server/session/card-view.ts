import { makeCloze } from "@/lib/vocabulary/highlight";
import type { VocabularyDocument } from "@/lib/vocabulary/schema";
import { acceptedBaseForms, wordForms } from "@/lib/practice/generators";
import { hashString } from "@/lib/practice/random";

/**
 * Flashcard prompt variants. Recognition shows English and asks for meaning;
 * production shows Vietnamese meaning + context and asks for the English item.
 * Production prompts never contain the headword (examples are shown as cloze).
 */
export const RECOGNITION_VARIANTS = ["EN_VI", "LISTEN", "CONTEXT"] as const;
export const PRODUCTION_VARIANTS = ["VI_EN", "DEFINITION", "CLOZE", "COLLOCATION"] as const;
export type CardVariant = (typeof RECOGNITION_VARIANTS)[number] | (typeof PRODUCTION_VARIANTS)[number];

export const VARIANT_LABELS: Record<CardVariant, string> = {
  EN_VI: "English → Vietnamese",
  LISTEN: "Listening recall",
  CONTEXT: "Context-based recall",
  VI_EN: "Vietnamese → English",
  DEFINITION: "Definition → vocabulary",
  CLOZE: "Cloze deletion",
  COLLOCATION: "Collocation completion",
};

export interface CardFront {
  variant: CardVariant;
  variantLabel: string;
  kind: "RECOGNITION" | "PRODUCTION";
  /** Recognition */
  headword?: string;
  ipa?: { uk: string | null; us: string | null };
  audioText?: string;
  sentence?: string;
  highlights?: string[];
  /** Production */
  meaningVi?: string;
  definitionEn?: string;
  cloze?: string;
  clozeVi?: string;
  partOfSpeech: string;
  hint: string;
}

export interface CardAnswer {
  headword: string;
  meaningVi: string;
  definitionEn: string;
  accepted: string[];
  otherForms: string[];
  /** Exact text that fills the cloze, when the prompt is a cloze. */
  clozeAnswer: string | null;
}

export function pickVariant(
  cardId: string,
  kind: "RECOGNITION" | "PRODUCTION",
  reps: number,
  doc: VocabularyDocument,
  senseIndex: number,
): CardVariant {
  const options: CardVariant[] = kind === "RECOGNITION" ? [...RECOGNITION_VARIANTS] : [...PRODUCTION_VARIANTS];
  const sense = doc.senses[senseIndex] ?? doc.senses[0]!;
  const supported = options.filter((v) => {
    if (v === "CONTEXT" || v === "CLOZE") return sense.examples.some((e) => e.highlights.length > 0);
    if (v === "COLLOCATION") return sense.collocations.length > 0;
    return true;
  });
  // First exposure uses the most direct variant; later reviews rotate.
  if (reps === 0) return kind === "RECOGNITION" ? "EN_VI" : "VI_EN";
  return supported[hashString(`${cardId}:${reps}`) % supported.length]!;
}

export function buildCardView(opts: {
  cardId: string;
  kind: "RECOGNITION" | "PRODUCTION";
  reps: number;
  doc: VocabularyDocument;
  senseIndex: number;
  variant?: CardVariant;
}): { front: CardFront; answer: CardAnswer } {
  const { doc } = opts;
  const sense = doc.senses[opts.senseIndex] ?? doc.senses[0]!;
  const variant = opts.variant ?? pickVariant(opts.cardId, opts.kind, opts.reps, doc, opts.senseIndex);
  const seed = hashString(`${opts.cardId}:${opts.reps}`);
  const examples = sense.examples.filter((e) => e.highlights.length > 0);
  const example = examples.length ? examples[seed % examples.length]! : null;
  const base = doc.lemma || doc.headword;
  const hint = base
    .split(" ")
    .map((w) => `${w[0]}${"·".repeat(Math.max(0, w.length - 1))}`)
    .join(" ");

  const front: CardFront = { variant, variantLabel: VARIANT_LABELS[variant], kind: opts.kind, partOfSpeech: sense.partOfSpeech, hint };
  let clozeAnswer: string | null = null;

  switch (variant) {
    case "EN_VI":
      front.headword = doc.headword;
      front.ipa = doc.pronunciation;
      front.audioText = doc.headword;
      break;
    case "LISTEN":
      front.audioText = doc.headword;
      front.ipa = doc.pronunciation;
      break;
    case "CONTEXT":
      front.headword = doc.headword;
      front.sentence = example?.en;
      front.highlights = example?.highlights;
      front.audioText = example?.en;
      break;
    case "VI_EN":
      front.meaningVi = sense.meaningVi;
      if (example) {
        const c = makeCloze(example.en, example.highlights);
        front.cloze = c?.cloze;
        front.clozeVi = example.vi;
        clozeAnswer = c?.answers.join(" … ") ?? null;
      }
      break;
    case "DEFINITION":
      front.definitionEn = sense.definitionEn;
      break;
    case "CLOZE": {
      const c = example ? makeCloze(example.en, example.highlights) : null;
      front.cloze = c?.cloze;
      front.clozeVi = example?.vi;
      clozeAnswer = c?.answers.join(" … ") ?? null;
      break;
    }
    case "COLLOCATION": {
      const col = sense.collocations[seed % Math.max(1, sense.collocations.length)];
      if (col) {
        const c = makeCloze(col.example, col.highlights);
        // Never fall back to the full example: it contains the answer. The Vietnamese meaning still prompts.
        front.cloze = c?.cloze;
        front.clozeVi = c ? col.exampleVi : undefined;
        front.meaningVi = col.meaningVi;
        clozeAnswer = c?.answers.join(" … ") ?? null;
      }
      break;
    }
  }

  return {
    front,
    answer: {
      headword: doc.headword,
      meaningVi: sense.meaningVi,
      definitionEn: sense.definitionEn,
      accepted: clozeAnswer ? [clozeAnswer, ...acceptedBaseForms(doc)] : acceptedBaseForms(doc),
      otherForms: wordForms(doc),
      clozeAnswer,
    },
  };
}
