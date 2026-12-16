/**
 * Deterministic answer grading for objective exercises.
 *
 * Normalisation: Unicode NFC, case-insensitive, curly → straight quotes,
 * hyphens/dashes → spaces, surrounding punctuation removed, whitespace collapsed.
 * Typo tolerance uses Damerau–Levenshtein distance with a length-based allowance.
 */

export type TypoTolerance = "OFF" | "LENIENT" | "STRICT";
export type GradingMethod = "EXACT" | "NORMALIZED" | "ALTERNATIVE" | "TYPO" | "INCORRECT";

export interface GradeResult {
  correct: boolean;
  method: GradingMethod;
  /** The accepted answer that matched (or the primary expected answer). */
  matched: string;
  distance: number;
  typo: boolean;
  /** The answer is another form of the target word (e.g. "mitigates" for "mitigated"). */
  wrongForm: boolean;
}

export function normalizeAnswer(text: string, opts: { keepPunctuation?: boolean } = {}): string {
  let s = text.normalize("NFC").toLowerCase();
  s = s.replace(/[‘’ʼ`´]/g, "'").replace(/[“”«»]/g, '"');
  s = s.replace(/[‐‑‒–—―-]/g, " ");
  if (!opts.keepPunctuation) {
    s = s.replace(/[.,!?;:"()[\]{}…/\\]/g, " ");
    s = s.replace(/(^|\s)'+|'+(\s|$)/g, "$1$2");
  }
  return s.replace(/\s+/g, " ").trim();
}

/** Optimal-string-alignment Damerau–Levenshtein distance. */
export function damerauLevenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => {
    const row = new Array<number>(b.length + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[a.length]![b.length]!;
}

/** Maximum edit distance accepted as a typo for an expected answer of this length. */
export function typoAllowance(length: number, tolerance: TypoTolerance): number {
  if (tolerance === "OFF") return 0;
  if (tolerance === "STRICT") return length >= 8 ? 1 : 0;
  if (length <= 3) return 0;
  if (length <= 7) return 1;
  return 2;
}

export interface GradeOptions {
  tolerance: TypoTolerance;
  /** Other forms of the word that are *not* correct here but show partial knowledge. */
  otherForms?: readonly string[];
}

/**
 * Grade a typed answer against the primary expected answer and accepted alternatives.
 * The first entry of `accepted` is the primary answer.
 */
export function gradeTextAnswer(answer: string, accepted: readonly string[], opts: GradeOptions): GradeResult {
  const primary = accepted[0] ?? "";
  const raw = answer.trim();
  if (!raw) return { correct: false, method: "INCORRECT", matched: primary, distance: Infinity, typo: false, wrongForm: false };

  const exactIndex = accepted.findIndex((a) => a.trim() === raw);
  if (exactIndex === 0) return { correct: true, method: "EXACT", matched: raw, distance: 0, typo: false, wrongForm: false };
  if (exactIndex > 0) return { correct: true, method: "ALTERNATIVE", matched: raw, distance: 0, typo: false, wrongForm: false };
  const n = normalizeAnswer(raw);
  const normalized = accepted.map((a) => normalizeAnswer(a));
  if (normalized[0] === n) return { correct: true, method: "NORMALIZED", matched: primary, distance: 0, typo: false, wrongForm: false };
  const altIndex = normalized.indexOf(n);
  if (altIndex > 0) {
    return { correct: true, method: "ALTERNATIVE", matched: accepted[altIndex]!, distance: 0, typo: false, wrongForm: false };
  }

  const otherForms = (opts.otherForms ?? []).map((f) => normalizeAnswer(f));
  if (otherForms.includes(n)) {
    return { correct: false, method: "INCORRECT", matched: primary, distance: 0, typo: false, wrongForm: true };
  }

  let best = { index: 0, distance: Infinity };
  normalized.forEach((a, i) => {
    const dist = damerauLevenshtein(n, a);
    if (dist < best.distance) best = { index: i, distance: dist };
  });
  const target = normalized[best.index] ?? "";
  // Never accept a typo that turns the answer into another form of the word.
  const closerToOtherForm = otherForms.some((f) => damerauLevenshtein(n, f) < best.distance);
  if (!closerToOtherForm && best.distance <= typoAllowance(target.replace(/\s/g, "").length, opts.tolerance)) {
    return { correct: true, method: "TYPO", matched: accepted[best.index]!, distance: best.distance, typo: true, wrongForm: false };
  }
  return { correct: false, method: "INCORRECT", matched: primary, distance: best.distance, typo: false, wrongForm: false };
}

/** Sentence comparison for error correction / dictation: tolerant of punctuation and small typos. */
export function gradeSentence(answer: string, accepted: readonly string[], tolerance: TypoTolerance): GradeResult {
  const n = normalizeAnswer(answer);
  let best = { i: 0, d: Infinity };
  accepted.forEach((a, i) => {
    const d = damerauLevenshtein(n, normalizeAnswer(a));
    if (d < best.d) best = { i, d };
  });
  const target = normalizeAnswer(accepted[best.i] ?? "");
  const allowance = tolerance === "OFF" ? 0 : Math.max(1, Math.floor(target.length / (tolerance === "STRICT" ? 40 : 20)));
  const correct = best.d <= allowance;
  return {
    correct,
    method: !correct ? "INCORRECT" : best.d === 0 ? "NORMALIZED" : "TYPO",
    matched: accepted[best.i] ?? "",
    distance: best.d,
    typo: correct && best.d > 0,
    wrongForm: false,
  };
}

export interface WordDiff {
  expected: string[];
  recognized: string[];
  missing: string[];
  extra: string[];
  /** Alignment of expected words: true when the word was recognised in order. */
  matchedFlags: boolean[];
  accuracy: number;
}

/** Word-level diff between an expected sentence and a transcript (LCS alignment). */
export function diffWords(expectedText: string, recognizedText: string): WordDiff {
  const expected = normalizeAnswer(expectedText).split(" ").filter(Boolean);
  const recognized = normalizeAnswer(recognizedText).split(" ").filter(Boolean);
  const m = expected.length;
  const n = recognized.length;
  const lcs: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      lcs[i]![j] = expected[i] === recognized[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const matchedFlags = new Array<boolean>(m).fill(false);
  const usedRecognized = new Array<boolean>(n).fill(false);
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (expected[i] === recognized[j]) {
      matchedFlags[i] = true;
      usedRecognized[j] = true;
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i++;
    else j++;
  }
  return {
    expected,
    recognized,
    missing: expected.filter((_, k) => !matchedFlags[k]),
    extra: recognized.filter((_, k) => !usedRecognized[k]),
    matchedFlags,
    accuracy: m === 0 ? 0 : matchedFlags.filter(Boolean).length / m,
  };
}

/**
 * British spelling variants of American -ize/-yze forms (prioritize → prioritise,
 * analyze → analyse) to accept as alternatives. Only the US → UK direction is
 * generated: many -ise words (promise, exercise) have no -ize form.
 */
export function spellingVariants(word: string): string[] {
  const out = new Set<string>();
  const pairs: [RegExp, string][] = [
    [/(\p{L}{3,})iz(e|es|ed|ing|ation|ations)\b/gu, "$1is$2"],
    [/(\p{L}{3,})yz(e|es|ed|ing)\b/gu, "$1ys$2"],
  ];
  for (const [re, rep] of pairs) {
    const v = word.replace(re, rep);
    if (v !== word) out.add(v);
  }
  return [...out];
}
