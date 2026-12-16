/**
 * Timezone-aware learning-day utilities.
 *
 * All timestamps are stored in UTC. A "learning day" is the calendar day in the
 * learner's timezone (default Asia/Ho_Chi_Minh). Day keys are YYYY-MM-DD strings.
 */

export const DEFAULT_TIMEZONE = "Asia/Ho_Chi_Minh";
export const DAY_MS = 86_400_000;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

function zonedParts(date: Date, timeZone: string) {
  const parts = Object.fromEntries(
    partsFormatter(timeZone)
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

export function isValidTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Offset of `timeZone` from UTC at `date`, in milliseconds. */
export function timezoneOffsetMs(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** YYYY-MM-DD of `date` in `timeZone`. */
export function dayKey(date: Date, timeZone = DEFAULT_TIMEZONE): string {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** UTC instant at which the learning day `key` starts in `timeZone`. */
export function startOfDayKey(key: string, timeZone = DEFAULT_TIMEZONE): Date {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  const guess = new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  // Two passes handle offsets that differ across midnight.
  let result = new Date(guess.getTime() - timezoneOffsetMs(guess, timeZone));
  result = new Date(guess.getTime() - timezoneOffsetMs(result, timeZone));
  // Where DST starts at midnight, 00:00 does not exist and the day starts later (e.g. 01:00):
  // move forward until the instant belongs to `key`, then back while the previous hour still does.
  for (let i = 0; i < 4 && dayKey(result, timeZone) < key; i++) result = new Date(result.getTime() + 3_600_000);
  for (let i = 0; i < 4 && dayKey(new Date(result.getTime() - 3_600_000), timeZone) === key; i++) {
    result = new Date(result.getTime() - 3_600_000);
  }
  return result;
}

export function startOfLearningDay(date: Date, timeZone = DEFAULT_TIMEZONE): Date {
  return startOfDayKey(dayKey(date, timeZone), timeZone);
}

/** First instant of the next learning day: cards due before this are "due today". */
export function endOfLearningDay(date: Date, timeZone = DEFAULT_TIMEZONE): Date {
  return startOfDayKey(addDaysToKey(dayKey(date, timeZone), 1), timeZone);
}

export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

/** Inclusive list of day keys from `from` to `to`. */
export function dayKeyRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let k = from; k <= to; k = addDaysToKey(k, 1)) {
    out.push(k);
    if (out.length > 3700) break;
  }
  return out;
}

export function diffDayKeys(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number) as [number, number, number];
  const [by, bm, bd] = b.split("-").map(Number) as [number, number, number];
  return Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / DAY_MS);
}

/** Hour of day (0–23) in the timezone; used for greetings. */
export function hourInTimezone(date: Date, timeZone = DEFAULT_TIMEZONE): number {
  return zonedParts(date, timeZone).hour;
}

/** Human-friendly interval label: "1m", "10m", "1h", "3d", "2mo", "1.2y". */
export function formatInterval(ms: number): string {
  const minutes = ms / 60_000;
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.round(hours)}h`;
  const days = hours / 24;
  if (days < 30) return `${Math.round(days)}d`;
  const months = days / 30.44;
  if (months < 12) return `${Math.round(months)}mo`;
  return `${(days / 365.25).toFixed(1)}y`;
}

export function formatDuration(ms: number): string {
  const totalMinutes = Math.round(ms / 60_000);
  if (totalMinutes < 1) return ms > 0 ? "<1 min" : "0 min";
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
