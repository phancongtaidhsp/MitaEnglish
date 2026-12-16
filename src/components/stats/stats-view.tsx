"use client";

import { Brain, CalendarCheck, Clock, Layers, Sparkles, Target } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Section, StatTile } from "@/components/common/page";
import { BarSeriesChart, ChartFrame, monthLabel, pct, shortDay, TrendChart } from "@/components/charts/charts";
import { EXERCISE_META, type ExerciseType } from "@/lib/practice/types";
import { ROADMAP_CATEGORY_DEFAULTS, type RoadmapCategoryKey } from "@/lib/vocabulary/constants";
import type { StatisticsData } from "@/server/stats/service";

const PRESETS = [
  { key: "today", label: "Today" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "all", label: "All time" },
];

function Accuracy({ value, sample, min }: { value: number | null; sample: number; min: number }) {
  if (value === null || sample < min) return <span className="text-muted-foreground">—</span>;
  return <>{Math.round(value * 100)}%</>;
}

function GroupTable({
  rows,
  label,
  min,
  format,
}: {
  rows: { key: string; accuracy: number | null; sample: number }[];
  label: string;
  min: number;
  format?: (k: string) => string;
}) {
  if (rows.length === 0) return <p className="text-muted-foreground text-[13px]">No data in this range.</p>;
  return (
    <table className="w-full text-[13.5px]">
      <thead className="text-muted-foreground text-left text-[12px]">
        <tr>
          <th className="pb-1.5 font-medium">{label}</th>
          <th className="pb-1.5 text-right font-medium">Answers</th>
          <th className="pb-1.5 text-right font-medium">Accuracy</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-t">
            <td className="py-1.5">{format ? format(r.key) : r.key}</td>
            <td className="tabular text-muted-foreground py-1.5 text-right">{r.sample}</td>
            <td className="tabular py-1.5 text-right">
              {r.sample < min ? (
                <span className="text-muted-foreground text-[12px]">too few</span>
              ) : (
                <span className="inline-flex items-center gap-2">
                  <span className="bg-muted h-1.5 w-14 overflow-hidden rounded-full">
                    <span className="bg-primary block h-full rounded-full" style={{ width: `${(r.accuracy ?? 0) * 100}%` }} />
                  </span>
                  {Math.round((r.accuracy ?? 0) * 100)}%
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const GRANULARITY_LABEL = { day: "day", week: "week", month: "month" } as const;

export function StatsView({ stats, preset, children }: { stats: StatisticsData; preset: string; children?: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [from, setFrom] = useState(stats.range.from);
  const [to, setTo] = useState(stats.range.to);
  const min = stats.minSample;
  const hasDaily = stats.daily.some((d) => d.reviews || d.newWords || d.attempts);
  const o = stats.observed;
  const catName = (k: string) => ROADMAP_CATEGORY_DEFAULTS[k as RoadmapCategoryKey]?.name ?? k;
  const unit = GRANULARITY_LABEL[stats.granularity];
  const perUnit = `per ${unit}`;
  const bucketLabel = stats.granularity === "day" ? "Day" : stats.granularity === "week" ? "Week of" : "Month";
  const bucketFormat = stats.granularity === "month" ? monthLabel : shortDay;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            onClick={() => router.push(`${pathname}?range=${p.key}`)}
            className={cn(
              "rounded-full border px-3 py-1 text-[13px]",
              preset === p.key ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            {p.label}
          </button>
        ))}
        <div className="flex w-full items-center gap-1.5 sm:w-auto">
          <Input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="h-8 min-w-0 flex-1 sm:w-[150px] sm:flex-none"
            aria-label="From date"
          />
          <span className="text-muted-foreground">–</span>
          <Input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="h-8 min-w-0 flex-1 sm:w-[150px] sm:flex-none"
            aria-label="To date"
          />
          <Button
            size="sm"
            variant={preset === "custom" ? "default" : "outline"}
            disabled={!from || !to || from > to}
            onClick={() => router.push(`${pathname}?range=custom&from=${from}&to=${to}`)}
          >
            Apply
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatTile
          icon={Target}
          tone="primary"
          label="Review accuracy (observed)"
          value={<Accuracy value={o.review.accuracy} sample={o.review.sample} min={min} />}
          hint={`${o.review.sample} reviews`}
        />
        <StatTile
          icon={Layers}
          label="Recognition (observed)"
          value={<Accuracy value={o.recognition.accuracy} sample={o.recognition.sample} min={min} />}
          hint={`${o.recognition.sample} reviews`}
        />
        <StatTile
          icon={Sparkles}
          label="Production (observed)"
          value={<Accuracy value={o.production.accuracy} sample={o.production.sample} min={min} />}
          hint={`${o.production.sample} reviews`}
        />
        <StatTile
          icon={Brain}
          tone="primary"
          label="Estimated retention (FSRS model)"
          value={
            stats.estimatedRetention.value !== null && stats.estimatedRetention.sample >= min
              ? `${Math.round(stats.estimatedRetention.value * 100)}%`
              : "—"
          }
          hint={`${stats.estimatedRetention.sample} review cards · a prediction, not a measurement`}
        />
        <StatTile icon={Clock} label="Learning time" value={`${stats.totals.minutes} min`} hint={`${stats.totals.newWords} new words`} />
        <StatTile
          icon={CalendarCheck}
          tone="success"
          label="Consistency"
          value={`${stats.consistency.activeDays}/${stats.consistency.totalDays}`}
          hint={`active days · streak ${stats.consistency.current} (best ${stats.consistency.longest})`}
        />
      </div>
      <p className="text-muted-foreground text-[12px]">
        Values marked “—” need at least {min} answers. Observed accuracy counts Hard/Good/Easy as recalled; estimated retention is
        FSRS&apos;s predicted recall probability for review cards today.
        {stats.granularity !== "day" &&
          ` This range spans ${stats.consistency.totalDays} days (from ${shortDay(stats.range.from)}), so charts are grouped ${perUnit}.`}
      </p>

      {children}

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartFrame
          title="Vocabulary growth"
          description="Learned words, cumulative"
          data={stats.growth}
          columns={[
            { key: "day", label: bucketLabel },
            { key: "total", label: "Learned" },
            { key: "newWords", label: `New that ${unit}` },
          ]}
          empty={stats.growth.some((g) => g.total) ? undefined : "No learned words yet."}
        >
          <TrendChart area data={stats.growth} xKey="day" xFormatter={bucketFormat} series={[{ key: "total", label: "Learned words" }]} />
        </ChartFrame>
        <ChartFrame
          title={stats.granularity === "day" ? "Daily activity" : `Activity ${perUnit}`}
          description={`Reviews and new words ${perUnit}`}
          data={stats.daily}
          columns={[
            { key: "day", label: bucketLabel },
            { key: "reviews", label: "Reviews" },
            { key: "newWords", label: "New words" },
            { key: "attempts", label: "Exercises" },
            { key: "minutes", label: "Minutes" },
          ]}
          empty={hasDaily ? undefined : "No activity in this range."}
        >
          <BarSeriesChart
            data={stats.daily}
            xKey="day"
            xFormatter={bucketFormat}
            stacked
            series={[
              { key: "reviews", label: "Reviews" },
              { key: "newWords", label: "New words" },
            ]}
          />
        </ChartFrame>
        <ChartFrame
          title={`Review accuracy ${perUnit}`}
          description="Observed share of recalled reviews"
          data={stats.daily}
          columns={[
            { key: "day", label: bucketLabel },
            { key: "accuracy", label: "Accuracy", format: pct },
          ]}
          empty={stats.daily.some((d) => d.accuracy !== null) ? undefined : "No reviews in this range."}
        >
          <TrendChart
            data={stats.daily.map((d) => ({ ...d, accuracy: d.accuracy === null ? null : Math.round(d.accuracy * 100) }))}
            xKey="day"
            xFormatter={bucketFormat}
            valueFormatter={(v) => `${v}%`}
            domain={[0, 100]}
            series={[{ key: "accuracy", label: "Accuracy" }]}
          />
        </ChartFrame>
        <ChartFrame
          title="Learning duration"
          description={`Minutes studied ${perUnit}`}
          data={stats.daily}
          columns={[
            { key: "day", label: bucketLabel },
            { key: "minutes", label: "Minutes" },
          ]}
          empty={stats.daily.some((d) => d.minutes) ? undefined : "No study time recorded in this range."}
        >
          <BarSeriesChart data={stats.daily} xKey="day" xFormatter={bucketFormat} series={[{ key: "minutes", label: "Minutes" }]} />
        </ChartFrame>
        <ChartFrame
          title="Weekly activity"
          data={stats.weekly}
          columns={[
            { key: "week", label: "Week of" },
            { key: "reviews", label: "Reviews" },
            { key: "newWords", label: "New words" },
            { key: "minutes", label: "Minutes" },
          ]}
          empty={stats.weekly.some((w) => w.reviews || w.newWords) ? undefined : "No activity."}
        >
          <BarSeriesChart
            data={stats.weekly}
            xKey="week"
            xFormatter={shortDay}
            series={[
              { key: "reviews", label: "Reviews" },
              { key: "newWords", label: "New words" },
            ]}
          />
        </ChartFrame>
        <ChartFrame
          title="Monthly activity"
          data={stats.monthly}
          columns={[
            { key: "month", label: "Month" },
            { key: "reviews", label: "Reviews" },
            { key: "newWords", label: "New words" },
            { key: "minutes", label: "Minutes" },
          ]}
          empty={stats.monthly.some((w) => w.reviews || w.newWords) ? undefined : "No activity."}
        >
          <BarSeriesChart
            data={stats.monthly}
            xKey="month"
            series={[
              { key: "reviews", label: "Reviews" },
              { key: "newWords", label: "New words" },
            ]}
          />
        </ChartFrame>
        <ChartFrame
          title="Upcoming review forecast"
          description="Next 30 days"
          data={stats.forecast}
          columns={[
            { key: "day", label: "Day" },
            { key: "count", label: "Reviews" },
          ]}
          empty={stats.forecast.some((f) => f.count) ? undefined : "Nothing scheduled."}
        >
          <BarSeriesChart data={stats.forecast} xKey="day" xFormatter={shortDay} series={[{ key: "count", label: "Reviews" }]} />
        </ChartFrame>
        <ChartFrame
          title="Passive vs active vocabulary"
          description="Familiar = passive (recognition); Active/Mastered = productive"
          data={[stats.passiveActive]}
          columns={[
            { key: "learning", label: "Learning" },
            { key: "passive", label: "Familiar (passive)" },
            { key: "active", label: "Active" },
            { key: "mastered", label: "Mastered" },
          ]}
          height={180}
        >
          <BarSeriesChart
            data={[
              { label: "Learning", count: stats.passiveActive.learning },
              { label: "Passive", count: stats.passiveActive.passive },
              { label: "Active", count: stats.passiveActive.active },
              { label: "Mastered", count: stats.passiveActive.mastered },
            ]}
            xKey="label"
            layout="vertical"
            series={[{ key: "count", label: "Words" }]}
            height={180}
          />
        </ChartFrame>
        <ChartFrame
          title="Review interval distribution"
          description="Current interval of review cards"
          data={stats.intervals}
          columns={[
            { key: "label", label: "Interval" },
            { key: "count", label: "Cards" },
          ]}
          empty={stats.intervals.length ? undefined : "No cards in long-term review yet."}
          height={200}
        >
          <BarSeriesChart data={stats.intervals} xKey="label" series={[{ key: "count", label: "Cards" }]} height={200} />
        </ChartFrame>
        <ChartFrame
          title="FSRS difficulty distribution"
          description="1 = easy … 10 = hard"
          data={stats.difficulty}
          columns={[
            { key: "label", label: "Difficulty" },
            { key: "count", label: "Cards" },
          ]}
          empty={stats.difficulty.some((d) => d.count) ? undefined : "No review cards yet."}
          height={200}
        >
          <BarSeriesChart data={stats.difficulty} xKey="label" series={[{ key: "count", label: "Cards" }]} height={200} />
        </ChartFrame>
        <ChartFrame
          title="FSRS stability distribution"
          description="Days until recall probability drops to 90%"
          data={stats.stability}
          columns={[
            { key: "label", label: "Stability" },
            { key: "count", label: "Cards" },
          ]}
          empty={stats.stability.length ? undefined : "No review cards yet."}
          height={200}
        >
          <BarSeriesChart data={stats.stability} xKey="label" series={[{ key: "count", label: "Cards" }]} height={200} />
        </ChartFrame>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="By category">
          <GroupTable rows={stats.byCategory} label="Category" min={min} format={catName} />
        </Section>
        <Section title="By CEFR level">
          <GroupTable rows={stats.byCefr} label="CEFR" min={min} />
        </Section>
        <Section title="By exercise type">
          <GroupTable rows={stats.byExerciseType} label="Exercise" min={min} format={(k) => EXERCISE_META[k as ExerciseType]?.label ?? k} />
        </Section>
        <Section title="By topic">
          <GroupTable rows={stats.byTopic} label="Topic" min={min} />
        </Section>
        <Section title="Most difficult vocabulary">
          {stats.difficult.length === 0 ? (
            <p className="text-muted-foreground text-[13px]">No struggling words yet.</p>
          ) : (
            <ul className="space-y-2 text-[13.5px]">
              {stats.difficult.map((d) => (
                <li key={d.id}>
                  <Link className="font-medium hover:underline" href={`/library/${d.id}`}>
                    {d.headword}
                  </Link>{" "}
                  <span className="text-muted-foreground">
                    · score {Math.round(d.weakScore)} · {d.lapses} lapses
                  </span>
                  {d.reasons.length > 0 && <div className="text-muted-foreground text-[12px]">{d.reasons.join("; ")}</div>}
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Frequently confused">
          {stats.confused.length === 0 ? (
            <p className="text-muted-foreground text-[13px]">No confusions recorded in this range.</p>
          ) : (
            <ul className="space-y-1.5 text-[13.5px]">
              {stats.confused.map((c) => (
                <li key={`${c.a}-${c.b}`}>
                  <b>{c.a}</b> ↔ <b>{c.b}</b> <span className="text-muted-foreground">· {c.count}×</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Common grammatical mistakes" className="lg:col-span-2">
          {stats.grammarMistakes.length === 0 && stats.aiMistakes.length === 0 ? (
            <p className="text-muted-foreground text-[13px]">
              No grammar-related mistakes recorded (wrong word forms, error correction, word family, AI feedback).
            </p>
          ) : (
            <ul className="space-y-1.5 text-[13.5px]">
              {stats.grammarMistakes.map((m, i) => (
                <li key={i}>
                  <span className="text-muted-foreground">
                    {EXERCISE_META[m.type as ExerciseType]?.label ?? m.type} · {m.word}:
                  </span>{" "}
                  “{m.answer}” → <b>{m.expected}</b>
                </li>
              ))}
              {stats.aiMistakes.map((m, i) => (
                <li key={`ai-${i}`}>
                  <span className="text-muted-foreground">AI feedback:</span> “{m.original}” → <b>{m.correction}</b>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="AI usage & estimated cost">
          <dl className="grid grid-cols-2 gap-2 text-[13px]">
            <div>
              <dt className="text-muted-foreground">Requests</dt>
              <dd className="tabular font-semibold">{stats.ai.requests}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Cache hits</dt>
              <dd className="tabular font-semibold">{stats.ai.cached}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Tokens in / out</dt>
              <dd className="tabular font-semibold">
                {stats.ai.inputTokens.toLocaleString("en-US")} / {stats.ai.outputTokens.toLocaleString("en-US")}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Estimated cost</dt>
              <dd className="tabular font-semibold">
                {stats.ai.costKnown ? `$${stats.ai.cost.toFixed(4)}` : "unknown — set token prices"}
              </dd>
            </div>
          </dl>
          {stats.ai.byTask.length > 0 && (
            <ul className="text-muted-foreground mt-3 space-y-1 border-t pt-2 text-[12.5px]">
              {stats.ai.byTask.map((t) => (
                <li key={t.task} className="flex justify-between">
                  <span>{t.task}</span>
                  <span className="tabular">
                    {t.requests} req · {t.cached} cached{t.failed ? ` · ${t.failed} failed` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}
