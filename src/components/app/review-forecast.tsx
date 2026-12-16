"use client";

import { BarSeriesChart, ChartFrame, shortDay } from "@/components/charts/charts";

export function ReviewForecastChart({ data }: { data: { day: string; count: number }[] }) {
  const empty = data.every((d) => d.count === 0);
  return (
    <ChartFrame
      title=""
      data={data}
      columns={[
        { key: "day", label: "Day" },
        { key: "count", label: "Reviews" },
      ]}
      className="border-0 p-0 sm:p-0"
      empty={empty ? "Nothing scheduled yet." : undefined}
      height={200}
    >
      <BarSeriesChart data={data} xKey="day" xFormatter={shortDay} series={[{ key: "count", label: "Reviews" }]} height={200} />
    </ChartFrame>
  );
}
