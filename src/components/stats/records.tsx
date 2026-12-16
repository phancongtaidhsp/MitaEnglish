import { CalendarCheck, Check, Clock, Flame, Repeat, Sprout, Target, Trophy } from "lucide-react";
import { cn } from "cn";
import { EmptyState, Section } from "@/components/common/page";
import type { WeeklyGoalProgress } from "@/lib/gamification";
import type { PersonalRecordsData } from "@/server/stats/service";

/** Day keys are calendar dates in the learning timezone, so format them as plain UTC dates. */
const fmtDay = (k: string) =>
  new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const weekdayLetter = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "narrow", timeZone: "UTC" });
const weekdayLong = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });

function goalMessage(g: WeeklyGoalProgress): string {
  if (g.met) return g.activeDays > g.goalDays ? "Goal met — every extra day is a bonus." : "Weekly goal met. Nice consistency!";
  if (!g.reachable) return "The goal is out of reach this week — any study day still counts toward your streak.";
  return `${g.remaining} more study day${g.remaining === 1 ? "" : "s"} to reach your goal · ${g.daysLeft} day${g.daysLeft === 1 ? "" : "s"} left this week.`;
}

/** Days studied in the current learning week (Mon–Sun, learning timezone) against the weekly goal. */
export function WeeklyGoalCard({ goal, className }: { goal: WeeklyGoalProgress; className?: string }) {
  const pct = Math.min(1, goal.activeDays / goal.goalDays);
  return (
    <section className={cn("bg-card min-w-0 rounded-2xl border p-4 sm:p-5", className)} aria-labelledby="weekly-goal-title">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="weekly-goal-title" className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            <CalendarCheck className="text-primary size-4" /> Weekly goal
          </h2>
          <p className="text-muted-foreground mt-0.5 text-[12.5px]">
            {fmtDay(goal.weekStart)} – {fmtDay(goal.weekEnd)}
          </p>
        </div>
        <div className="tabular shrink-0 text-right">
          <span className="text-xl font-semibold">{goal.activeDays}</span>
          <span className="text-muted-foreground text-[13px]"> / {goal.goalDays} days</span>
        </div>
      </div>
      <div
        className="bg-muted mt-3 h-2 overflow-hidden rounded-full"
        role="progressbar"
        aria-label="Weekly goal progress"
        aria-valuemin={0}
        aria-valuemax={goal.goalDays}
        aria-valuenow={Math.min(goal.activeDays, goal.goalDays)}
      >
        <div
          className={cn("h-full rounded-full", goal.met ? "bg-success" : "bg-primary")}
          style={{ width: `${Math.max(2, pct * 100)}%` }}
        />
      </div>
      <ol className="mt-3 grid grid-cols-7 gap-1.5" aria-label="Study days this week">
        {goal.days.map((d) => (
          <li
            key={d.day}
            title={`${weekdayLong(d.day)}: ${d.isFuture ? "upcoming" : d.active ? "studied" : "no study"}`}
            className={cn(
              "flex aspect-square max-h-10 min-w-0 flex-col items-center justify-center rounded-lg border text-[11px]",
              d.active ? "border-primary bg-primary text-primary-foreground" : d.isFuture ? "border-dashed" : "bg-muted/60",
              d.isToday && !d.active && "border-primary",
            )}
          >
            <span className="sr-only">
              {weekdayLong(d.day)}: {d.isFuture ? "upcoming" : d.active ? "studied" : "no study"}
            </span>
            <span aria-hidden className={cn("font-medium", d.isToday && "underline underline-offset-2")}>
              {weekdayLetter(d.day)}
            </span>
            {d.active && <Check aria-hidden className="size-3" />}
          </li>
        ))}
      </ol>
      <p className={cn("mt-3 text-[12.5px]", goal.met ? "text-success" : "text-muted-foreground")}>{goalMessage(goal)}</p>
    </section>
  );
}

function RecordTile({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-xl border px-3.5 py-3">
      <div className="text-muted-foreground flex items-center gap-1.5 text-[12px]">
        <Icon className="text-primary size-3.5 shrink-0" />
        <span className="truncate">{label}</span>
      </div>
      <div className="tabular mt-1 text-[18px] font-semibold">{value}</div>
      {hint && <div className="text-muted-foreground truncate text-[11.5px]">{hint}</div>}
    </div>
  );
}

/** All-time personal records from persisted learning history. */
export function PersonalRecords({ records, className }: { records: PersonalRecordsData; className?: string }) {
  const r = records;
  const hasAny = r.bestReviewDay || r.mostNewWordsDay || r.longestStudyDay || r.longestStreak > 0;
  return (
    <Section title="Personal records" description="Your best days so far, across all time" className={className}>
      {!hasAny ? (
        <EmptyState
          icon={Trophy}
          title="No records yet"
          description="Finish your first session — your best days, streaks and accuracy records will appear here."
          className="py-8"
        />
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <RecordTile
            icon={Flame}
            label="Longest streak"
            value={`${r.longestStreak} day${r.longestStreak === 1 ? "" : "s"}`}
            hint={`current ${r.currentStreak} · ${r.activeDays} active days`}
          />
          <RecordTile
            icon={Repeat}
            label="Most reviews in a day"
            value={r.bestReviewDay ? r.bestReviewDay.reviews : "—"}
            hint={r.bestReviewDay ? fmtDay(r.bestReviewDay.day) : "no reviews yet"}
          />
          <RecordTile
            icon={Sprout}
            label="Most new words in a day"
            value={r.mostNewWordsDay ? r.mostNewWordsDay.newWords : "—"}
            hint={r.mostNewWordsDay ? fmtDay(r.mostNewWordsDay.day) : "no new words yet"}
          />
          <RecordTile
            icon={Target}
            label="Best day accuracy"
            value={r.bestAccuracyDay ? `${Math.round(r.bestAccuracyDay.accuracy * 100)}%` : "—"}
            hint={
              r.bestAccuracyDay
                ? `${fmtDay(r.bestAccuracyDay.day)} · ${r.bestAccuracyDay.reviews} reviews`
                : `needs a day with ≥${r.minAccuracySample} reviews`
            }
          />
          <RecordTile
            icon={Clock}
            label="Longest learning day"
            value={r.longestStudyDay ? `${r.longestStudyDay.minutes} min` : "—"}
            hint={r.longestStudyDay ? fmtDay(r.longestStudyDay.day) : "no study time yet"}
          />
          {r.totalXp !== null && <RecordTile icon={Trophy} label="Total XP" value={r.totalXp.toLocaleString("en-US")} hint="all time" />}
        </div>
      )}
    </Section>
  );
}
