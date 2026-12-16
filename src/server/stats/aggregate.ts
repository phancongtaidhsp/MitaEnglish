/**
 * Pure aggregation helpers for statistics, the monthly learning calendar and
 * personal records. No database access: callers pass persisted rows in, which
 * keeps these functions deterministic and unit-testable.
 *
 * Day keys (YYYY-MM-DD) are learning days in the configured timezone, so all
 * calendar arithmetic here is plain UTC date arithmetic on those keys.
 */

export interface DailyRow {
  dayKey: string;
  newWords: number;
  reviews: number;
  correctReviews: number;
  attempts: number;
  studyMs: number;
  sessionsCompleted: number;
}

const DAY_MS = 86_400_000;

const keyToUtc = (key: string) => {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};
export const shiftDayKey = (key: string, days: number) => new Date(keyToUtc(key) + days * DAY_MS).toISOString().slice(0, 10);

/** Same rule as `activeDayKeys()` in the progress service: what counts as a studied day. */
export function isActiveDay(row: Pick<DailyRow, "reviews" | "newWords" | "attempts" | "sessionsCompleted">): boolean {
  return row.reviews >= 1 || row.newWords >= 1 || row.attempts >= 3 || row.sessionsCompleted >= 1;
}

/** Inclusive day keys between two dates, without the ten-year cap of `dayKeyRange`. */
export function allDayKeys(from: string, to: string): string[] {
  const out: string[] = [];
  if (from > to) return out;
  const start = keyToUtc(from);
  const end = keyToUtc(to);
  for (let t = start; t <= end; t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

// ───────────────────────── Range bucketing ─────────────────────────

export type Granularity = "day" | "week" | "month";

/** Daily points for up to ~6 months, weekly up to ~3 years, monthly beyond. Keeps charts readable. */
export function chooseGranularity(dayCount: number): Granularity {
  if (dayCount <= 186) return "day";
  if (dayCount <= 1100) return "week";
  return "month";
}

/** Monday of the week containing `day`. */
export function weekKeyOf(day: string): string {
  const dow = (new Date(keyToUtc(day)).getUTCDay() + 6) % 7;
  return shiftDayKey(day, -dow);
}

/** Bucket key: the day itself, its week's Monday, or the first day of its month. */
export function bucketKeyOf(day: string, granularity: Granularity): string {
  if (granularity === "day") return day;
  if (granularity === "week") return weekKeyOf(day);
  return `${day.slice(0, 7)}-01`;
}

export type SeriesPoint = {
  /** Bucket start (YYYY-MM-DD). */
  day: string;
  reviews: number;
  newWords: number;
  attempts: number;
  minutes: number;
  /** Observed review accuracy in the bucket (recalled / reviewed), null without reviews. */
  accuracy: number | null;
};

/**
 * Collapse per-day values into chart points. `reviewOutcomes` holds per-day review
 * counts (total, recalled) from ReviewLog so accuracy is a true ratio per bucket.
 */
export function bucketDailySeries(
  keys: string[],
  daily: Map<string, Pick<DailyRow, "reviews" | "newWords" | "attempts" | "studyMs">>,
  reviewOutcomes: Map<string, { total: number; ok: number }>,
  granularity: Granularity,
): SeriesPoint[] {
  const buckets = new Map<string, { reviews: number; newWords: number; attempts: number; studyMs: number; total: number; ok: number }>();
  for (const k of keys) {
    const b = bucketKeyOf(k, granularity);
    const e = buckets.get(b) ?? { reviews: 0, newWords: 0, attempts: 0, studyMs: 0, total: 0, ok: 0 };
    const d = daily.get(k);
    const r = reviewOutcomes.get(k);
    e.reviews += d?.reviews ?? 0;
    e.newWords += d?.newWords ?? 0;
    e.attempts += d?.attempts ?? 0;
    e.studyMs += d?.studyMs ?? 0;
    e.total += r?.total ?? 0;
    e.ok += r?.ok ?? 0;
    buckets.set(b, e);
  }
  return [...buckets.entries()].map(([day, e]) => ({
    day,
    reviews: e.reviews,
    newWords: e.newWords,
    attempts: e.attempts,
    minutes: Math.round(e.studyMs / 60000),
    accuracy: e.total ? e.ok / e.total : null,
  }));
}

/**
 * Bucket a cumulative series: each bucket keeps the cumulative values at its last
 * day, while `sumKeys` (per-day counts) are added up across the bucket.
 */
export function bucketCumulative<T extends { day: string }>(points: T[], granularity: Granularity, sumKeys: (keyof T)[] = []): T[] {
  if (granularity === "day") return points;
  const out = new Map<string, T>();
  for (const p of points) {
    const key = bucketKeyOf(p.day, granularity);
    const prev = out.get(key);
    const next = { ...p, day: key } as T;
    if (prev) for (const k of sumKeys) (next[k] as unknown as number) = (prev[k] as unknown as number) + (p[k] as unknown as number);
    out.set(key, next);
  }
  return [...out.values()];
}

// ───────────────────────── Monthly calendar ─────────────────────────

export interface CalendarCell {
  day: string;
  dayOfMonth: number;
  reviews: number;
  newWords: number;
  attempts: number;
  minutes: number;
  /** Activity value used for intensity: reviews + exercises + new words. */
  value: number;
  active: boolean;
  /** Intensity 0–4 relative to the busiest day of the month. */
  level: number;
  isToday: boolean;
  isFuture: boolean;
}

export interface MonthCalendar {
  month: string;
  label: string;
  /** Monday-first weeks; `null` pads days outside the month. */
  weeks: (CalendarCell | null)[][];
  totals: { activeDays: number; reviews: number; newWords: number; minutes: number };
  prev: string | null;
  next: string | null;
}

export const isMonthKey = (v: string | null | undefined): v is string => !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

const daysInMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/**
 * Build a month grid from DailyProgress rows. `firstMonth` (earliest month with
 * activity) and `today` bound navigation so the learner never pages into empty
 * history or the future.
 */
export function buildMonthCalendar(month: string, rows: DailyRow[], today: string, firstMonth: string | null): MonthCalendar {
  const byDay = new Map(rows.filter((r) => r.dayKey.startsWith(month)).map((r) => [r.dayKey, r]));
  const count = daysInMonth(month);
  const cells: CalendarCell[] = Array.from({ length: count }, (_, i) => {
    const day = `${month}-${String(i + 1).padStart(2, "0")}`;
    const r = byDay.get(day);
    const value = r ? r.reviews + r.attempts + r.newWords : 0;
    return {
      day,
      dayOfMonth: i + 1,
      reviews: r?.reviews ?? 0,
      newWords: r?.newWords ?? 0,
      attempts: r?.attempts ?? 0,
      minutes: Math.round((r?.studyMs ?? 0) / 60000),
      value,
      active: r ? isActiveDay(r) : false,
      level: 0,
      isToday: day === today,
      isFuture: day > today,
    };
  });
  const max = Math.max(1, ...cells.map((c) => c.value));
  for (const c of cells) c.level = c.value <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((c.value / max) * 4)));

  const pad = (new Date(keyToUtc(`${month}-01`)).getUTCDay() + 6) % 7;
  const padded: (CalendarCell | null)[] = [...Array.from({ length: pad }, () => null), ...cells];
  while (padded.length % 7) padded.push(null);
  const weeks: (CalendarCell | null)[][] = [];
  for (let i = 0; i < padded.length; i += 7) weeks.push(padded.slice(i, i + 7));

  const todayMonth = today.slice(0, 7);
  const earliest = firstMonth && firstMonth < todayMonth ? firstMonth : todayMonth;
  return {
    month,
    label: new Date(keyToUtc(`${month}-01`)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }),
    weeks,
    totals: {
      activeDays: cells.filter((c) => c.active).length,
      reviews: cells.reduce((n, c) => n + c.reviews, 0),
      newWords: cells.reduce((n, c) => n + c.newWords, 0),
      minutes: Math.round(cells.reduce((n, c) => n + (byDay.get(c.day)?.studyMs ?? 0), 0) / 60000),
    },
    prev: month > earliest ? shiftMonth(month, -1) : null,
    next: month < todayMonth ? shiftMonth(month, 1) : null,
  };
}

// ───────────────────────── Personal records ─────────────────────────

export interface PersonalRecords {
  bestReviewDay: { day: string; reviews: number } | null;
  mostNewWordsDay: { day: string; newWords: number } | null;
  bestAccuracyDay: { day: string; accuracy: number; reviews: number } | null;
  longestStudyDay: { day: string; minutes: number } | null;
  longestStreak: number;
  activeDays: number;
  /** Minimum reviews on a day for its accuracy to qualify as a record. */
  minAccuracySample: number;
}

/** Earliest day wins ties, so a record shows when it was first achieved. */
function maxBy<T extends { dayKey: string }>(rows: T[], score: (r: T) => number): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const r of [...rows].sort((a, b) => a.dayKey.localeCompare(b.dayKey))) {
    const s = score(r);
    if (s > bestScore) {
      best = r;
      bestScore = s;
    }
  }
  return best;
}

export function computePersonalRecords(rows: DailyRow[], longestStreak: number, minAccuracySample = 10): PersonalRecords {
  const review = maxBy(rows, (r) => r.reviews);
  const newest = maxBy(rows, (r) => r.newWords);
  const study = maxBy(rows, (r) => r.studyMs);
  const qualified = rows.filter((r) => r.reviews >= minAccuracySample);
  // Accuracy ties prefer the larger sample, then the earlier day.
  const accuracy = [...qualified].sort(
    (a, b) => b.correctReviews / b.reviews - a.correctReviews / a.reviews || b.reviews - a.reviews || a.dayKey.localeCompare(b.dayKey),
  )[0];
  const studyMinutes = study ? Math.round(study.studyMs / 60000) : 0;
  return {
    bestReviewDay: review ? { day: review.dayKey, reviews: review.reviews } : null,
    mostNewWordsDay: newest ? { day: newest.dayKey, newWords: newest.newWords } : null,
    bestAccuracyDay: accuracy
      ? { day: accuracy.dayKey, accuracy: Math.min(1, accuracy.correctReviews / accuracy.reviews), reviews: accuracy.reviews }
      : null,
    longestStudyDay: study && studyMinutes > 0 ? { day: study.dayKey, minutes: studyMinutes } : null,
    longestStreak,
    activeDays: rows.filter(isActiveDay).length,
    minAccuracySample,
  };
}
