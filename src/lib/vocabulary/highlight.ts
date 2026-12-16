/**
 * Locating highlighted target vocabulary inside example sentences.
 *
 * Highlights are stored explicitly (the exact substring used in the sentence,
 * e.g. "mitigated" or ["figure", "out"]) instead of being guessed, so that
 * inflections and separable phrasal verbs are marked precisely.
 */

export interface TextRange {
  start: number;
  end: number;
}

const LETTER = /[\p{L}\p{N}]/u;

function isBoundary(text: string, index: number): boolean {
  if (index < 0 || index >= text.length) return true;
  return !LETTER.test(text[index]!);
}

/** Find a case-insensitive, whole-word occurrence of `needle` starting at `from`. */
export function findWholeWord(text: string, needle: string, from = 0): TextRange | null {
  const haystack = text.toLowerCase();
  const target = needle.toLowerCase().trim();
  if (!target) return null;
  let index = haystack.indexOf(target, from);
  while (index !== -1) {
    const end = index + target.length;
    if (isBoundary(text, index - 1) && isBoundary(text, end)) {
      return { start: index, end };
    }
    index = haystack.indexOf(target, index + 1);
  }
  return null;
}

/**
 * Resolve every highlight to a range. Highlights are matched left-to-right so a
 * separable phrasal verb ("figure ... out") is found in order.
 * Returns null for any highlight that cannot be found.
 */
export function resolveHighlights(text: string, highlights: readonly string[]): (TextRange | null)[] {
  let cursor = 0;
  return highlights.map((h) => {
    const range = findWholeWord(text, h, cursor) ?? findWholeWord(text, h, 0);
    if (range) cursor = range.end;
    return range;
  });
}

/** Missing highlights (not present as whole words in the text). */
export function missingHighlights(text: string, highlights: readonly string[]): string[] {
  const ranges = resolveHighlights(text, highlights);
  return highlights.filter((_, i) => ranges[i] === null);
}

export interface Segment {
  text: string;
  highlighted: boolean;
}

/** Split text into plain and highlighted segments for rendering. */
export function segmentText(text: string, highlights: readonly string[]): Segment[] {
  const ranges = resolveHighlights(text, highlights)
    .filter((r): r is TextRange => r !== null)
    .sort((a, b) => a.start - b.start);
  const merged: TextRange[] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  const segments: Segment[] = [];
  let pos = 0;
  for (const r of merged) {
    if (r.start > pos) segments.push({ text: text.slice(pos, r.start), highlighted: false });
    segments.push({ text: text.slice(r.start, r.end), highlighted: true });
    pos = r.end;
  }
  if (pos < text.length) segments.push({ text: text.slice(pos), highlighted: false });
  return segments;
}

/** Replace highlighted parts with blanks, returning the cloze text and the answers. */
export function makeCloze(text: string, highlights: readonly string[], blank = "_____"): { cloze: string; answers: string[] } | null {
  const ranges = resolveHighlights(text, highlights);
  if (ranges.length === 0 || ranges.some((r) => r === null)) return null;
  const sorted = (ranges as TextRange[]).slice().sort((a, b) => a.start - b.start);
  let out = "";
  let pos = 0;
  const answers: string[] = [];
  for (const r of sorted) {
    if (r.start < pos) continue;
    out += text.slice(pos, r.start) + blank;
    answers.push(text.slice(r.start, r.end));
    pos = r.end;
  }
  out += text.slice(pos);
  return { cloze: out, answers };
}
