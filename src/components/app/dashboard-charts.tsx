"use client";

import { ActivityHeatmap, BarSeriesChart, ChartFrame, shortDay, TrendChart, weekday } from "@/components/charts/charts";
import type { DashboardData } from "@/server/stats/service";

export function DashboardCharts({ data }: { data: DashboardData }) {
  const hasActivity = data.weekly.some((w) => w.reviews || w.newWords);
  const hasGrowth = data.growth.some((g) => g.total > 0);
  const hasForecast = data.forecast.some((f) => f.count > 0);
  return (
    <>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <ChartFrame
          title="Weekly activity"
          description="Reviews and new words over the last 7 days"
          data={data.weekly}
          columns={[
            { key: "day", label: "Day" },
            { key: "reviews", label: "Reviews" },
            { key: "newWords", label: "New words" },
            { key: "minutes", label: "Minutes" },
          ]}
          empty={hasActivity ? undefined : "No activity this week yet. Your first session will show up here."}
        >
          <BarSeriesChart
            data={data.weekly}
            xKey="day"
            xFormatter={weekday}
            series={[
              { key: "reviews", label: "Reviews" },
              { key: "newWords", label: "New words" },
            ]}
          />
        </ChartFrame>
        <ChartFrame
          title="Vocabulary growth"
          description="Words introduced, cumulative (60 days)"
          data={data.growth}
          columns={[
            { key: "day", label: "Day" },
            { key: "total", label: "Learned" },
          ]}
          empty={hasGrowth ? undefined : "Your vocabulary growth curve starts with your first learned word."}
        >
          <TrendChart area data={data.growth} xKey="day" xFormatter={shortDay} series={[{ key: "total", label: "Learned words" }]} />
        </ChartFrame>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <section className="bg-card min-w-0 rounded-2xl border p-4 sm:p-5">
          <h2 className="text-[15px] font-semibold tracking-tight">Learning activity</h2>
          <p className="text-muted-foreground mt-0.5 mb-3 text-[12.5px]">Reviews, exercises and new words per day · last 26 weeks</p>
          <ActivityHeatmap days={data.heatmap} />
        </section>
        <ChartFrame
          title="Learned vocabulary by CEFR"
          description="Estimated levels"
          data={data.cefr}
          columns={[
            { key: "level", label: "CEFR" },
            { key: "count", label: "Words" },
          ]}
          height={180}
          empty={data.cefr.length ? undefined : "No learned words yet."}
        >
          <BarSeriesChart data={data.cefr} xKey="level" layout="vertical" series={[{ key: "count", label: "Words" }]} height={180} />
        </ChartFrame>
      </div>

      <ChartFrame
        className="mt-4"
        title="Upcoming review workload"
        description="Cards due per day, next 14 days (overdue counted today)"
        data={data.forecast}
        columns={[
          { key: "day", label: "Day" },
          { key: "count", label: "Reviews" },
        ]}
        height={180}
        empty={hasForecast ? undefined : "No reviews scheduled yet. Cards appear here after you learn words."}
      >
        <BarSeriesChart data={data.forecast} xKey="day" xFormatter={shortDay} series={[{ key: "count", label: "Reviews" }]} height={180} />
      </ChartFrame>
    </>
  );
}
