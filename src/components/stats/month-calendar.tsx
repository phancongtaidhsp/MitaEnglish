"use client";

import { CalendarDays, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/client/api";
import type { CalendarCell, MonthCalendar } from "@/server/stats/aggregate";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const dayLabel = (k: string) =>
  new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

function describe(c: CalendarCell): string {
  if (c.value === 0 && c.minutes === 0) return `${dayLabel(c.day)}: no activity`;
  const parts = [
    c.reviews ? `${c.reviews} review${c.reviews === 1 ? "" : "s"}` : null,
    c.newWords ? `${c.newWords} new word${c.newWords === 1 ? "" : "s"}` : null,
    c.attempts ? `${c.attempts} exercise${c.attempts === 1 ? "" : "s"}` : null,
    c.minutes ? `${c.minutes} min` : null,
  ].filter(Boolean);
  return `${dayLabel(c.day)}: ${parts.join(" · ")}`;
}

/**
 * Month-by-month learning calendar. Days are learning days in the configured
 * timezone; colour intensity is relative to the busiest day of the month.
 */
export function MonthCalendarView({ initial, className }: { initial: MonthCalendar; className?: string }) {
  const [cal, setCal] = useState(initial);
  const [loading, setLoading] = useState(false);

  const go = async (month: string | null) => {
    if (!month) return;
    setLoading(true);
    try {
      setCal(await api<MonthCalendar>(`/api/stats/calendar?month=${month}`));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const empty = cal.totals.activeDays === 0 && cal.totals.reviews === 0 && cal.totals.newWords === 0;

  return (
    <section className={cn("bg-card min-w-0 rounded-2xl border p-4 sm:p-5", className)} aria-labelledby="month-calendar-title">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="month-calendar-title" className="text-[15px] font-semibold tracking-tight">
            Learning calendar
          </h2>
          <p className="text-muted-foreground mt-0.5 text-[12.5px]">Daily activity by month</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous month"
            disabled={!cal.prev || loading}
            onClick={() => void go(cal.prev)}
          >
            <ChevronLeft />
          </Button>
          <span className="tabular min-w-[7.5rem] text-center text-[13px] font-medium" aria-live="polite">
            {loading ? <Loader2 className="mx-auto size-4 animate-spin" aria-label="Loading" /> : cal.label}
          </span>
          <Button variant="ghost" size="icon-sm" aria-label="Next month" disabled={!cal.next || loading} onClick={() => void go(cal.next)}>
            <ChevronRight />
          </Button>
        </div>
      </div>

      <table className="w-full table-fixed border-separate border-spacing-1" aria-label={`Learning activity in ${cal.label}`}>
        <thead>
          <tr>
            {WEEKDAYS.map((d) => (
              <th key={d} scope="col" className="text-muted-foreground pb-1 text-[11px] font-medium">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cal.weeks.map((week, wi) => (
            <tr key={wi}>
              {week.map((c, di) =>
                c ? (
                  <td key={c.day} className="p-0">
                    <div
                      title={describe(c)}
                      aria-label={describe(c)}
                      aria-current={c.isToday ? "date" : undefined}
                      className={cn(
                        "tabular flex aspect-square min-h-7 items-start justify-start rounded-md p-1 text-[11px] leading-none sm:text-[12px]",
                        c.level >= 3 ? "text-white dark:text-neutral-950" : "text-foreground",
                        c.isFuture && "text-muted-foreground/60 border border-dashed bg-transparent",
                        c.isToday && "ring-primary ring-2 ring-offset-1 ring-offset-[var(--card)]",
                      )}
                      style={c.isFuture ? undefined : { background: `var(--heat-${c.level})` }}
                    >
                      <span className={cn(c.isToday && "font-semibold")}>{c.dayOfMonth}</span>
                    </div>
                  </td>
                ) : (
                  <td key={`pad-${wi}-${di}`} className="p-0" aria-hidden />
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>

      {empty ? (
        <p className="text-muted-foreground mt-3 flex items-center gap-2 text-[12.5px]">
          <CalendarDays className="size-3.5 shrink-0" /> No learning activity recorded in {cal.label} yet.
        </p>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[12px]">
          <span className="text-muted-foreground">
            <b className="text-foreground tabular">{cal.totals.activeDays}</b> active day{cal.totals.activeDays === 1 ? "" : "s"} ·{" "}
            <span className="tabular">{cal.totals.reviews}</span> reviews · <span className="tabular">{cal.totals.newWords}</span> new words
            · <span className="tabular">{cal.totals.minutes}</span> min
          </span>
          <span className="text-muted-foreground flex items-center gap-1.5 text-[11px]">
            Less
            {[0, 1, 2, 3, 4].map((l) => (
              <span key={l} className="size-2.5 rounded-[2px]" style={{ background: `var(--heat-${l})` }} />
            ))}
            More
          </span>
        </div>
      )}
    </section>
  );
}
