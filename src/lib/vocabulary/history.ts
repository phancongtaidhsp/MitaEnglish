/** Pure helpers for learning history and accuracy (shared by the library queries and the detail page). */

/** Overall accuracy: recognition and production accuracy weighted by their review counts. */
export function overallAccuracy(p: {
  recognitionAccuracy: number | null;
  productionAccuracy: number | null;
  recognitionReviews: number;
  productionReviews: number;
}): number | null {
  const parts: [number, number][] = [];
  if (p.recognitionAccuracy !== null) parts.push([p.recognitionAccuracy, Math.max(1, p.recognitionReviews)]);
  if (p.productionAccuracy !== null) parts.push([p.productionAccuracy, Math.max(1, p.productionReviews)]);
  const weight = parts.reduce((n, [, w]) => n + w, 0);
  return weight === 0 ? null : parts.reduce((n, [a, w]) => n + a * w, 0) / weight;
}

/**
 * Readable answer for mistake history. Older multiple-choice attempts stored the
 * option index; resolve it to the option text when the prompt still has the options.
 */
export function displayAnswer(answer: string | null, prompt: unknown): string | null {
  if (answer === null || !/^\d+$/.test(answer.trim())) return answer;
  const data = (prompt as { data?: { options?: unknown } } | null)?.data;
  const options = Array.isArray(data?.options) ? data.options : null;
  if (!options) return answer;
  const index = Number(answer.trim());
  const option = options[index];
  return typeof option === "string" ? option : `option ${index + 1}`;
}

export type TimelineEvent =
  | { kind: "milestone"; at: string; label: string; tone: "neutral" | "good" | "bad" }
  | { kind: "review"; at: string; label: string; tone: "neutral" | "good" | "bad"; id: string }
  | { kind: "attempt"; at: string; label: string; tone: "neutral" | "good" | "bad"; id: string; exerciseType: string };

const RATING_LABELS = ["", "Again", "Hard", "Good", "Easy"];

/** Chronological learning history (newest first): milestones, reviews and practice attempts. */
export function buildLearningTimeline(
  m: {
    createdAt: string | null;
    introducedAt: string | null;
    knownAt: string | null;
    weakSince: string | null;
    recoveredAt: string | null;
  },
  reviews: { id: string; kind: string; rating: number; reviewedAt: string }[],
  attempts: { id: string; type: string; isCorrect: boolean | null; createdAt: string }[],
  limit = 60,
): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  if (m.createdAt) events.push({ kind: "milestone", at: m.createdAt, label: "Added to the library", tone: "neutral" });
  if (m.introducedAt) events.push({ kind: "milestone", at: m.introducedAt, label: "Introduced (started learning)", tone: "neutral" });
  if (m.knownAt) events.push({ kind: "milestone", at: m.knownAt, label: "Marked as already known", tone: "good" });
  if (m.weakSince) events.push({ kind: "milestone", at: m.weakSince, label: "Became a weak word", tone: "bad" });
  if (m.recoveredAt) events.push({ kind: "milestone", at: m.recoveredAt, label: "Recovered from weak", tone: "good" });
  for (const r of reviews)
    events.push({
      kind: "review",
      id: r.id,
      at: r.reviewedAt,
      label: `Review · ${r.kind === "RECOGNITION" ? "recognition" : "production"} · ${RATING_LABELS[r.rating] ?? r.rating}`,
      tone: r.rating === 1 ? "bad" : r.rating >= 3 ? "good" : "neutral",
    });
  for (const a of attempts)
    events.push({
      kind: "attempt",
      id: a.id,
      exerciseType: a.type,
      at: a.createdAt,
      label: `Practice · ${a.type}`,
      tone: a.isCorrect === true ? "good" : a.isCorrect === false ? "bad" : "neutral",
    });
  return events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}
