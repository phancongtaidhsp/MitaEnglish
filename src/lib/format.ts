/**
 * Timezone-explicit date formatting. Formatting with the learner's configured
 * timezone gives identical output on the server and in the browser, so
 * server-rendered client components never produce hydration mismatches.
 */
export function formatDate(
  value: string | Date | null | undefined,
  timeZone: string,
  opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone }).format(d);
}

export function formatDateTime(value: string | Date | null | undefined, timeZone: string): string {
  return formatDate(value, timeZone, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** A day key (YYYY-MM-DD, already in the learner's timezone) as "Mon, 21 Dec" (add `year` for "Mon, 21 Dec 2026"). */
export function formatDayKey(key: string, opts: { year?: boolean; long?: boolean } = {}): string {
  return formatDate(`${key}T12:00:00Z`, "UTC", {
    weekday: opts.long ? "long" : "short",
    day: "numeric",
    month: opts.long ? "long" : "short",
    ...(opts.year ? { year: "numeric" } : {}),
  });
}
