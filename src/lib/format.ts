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
