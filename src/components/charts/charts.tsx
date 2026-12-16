"use client";

import { Table2 } from "lucide-react";
import { useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

export interface Series {
  key: string;
  label: string;
  /** CSS colour; defaults to categorical slots in fixed order. */
  color?: string;
}

const SLOTS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];
const colorOf = (s: Series, i: number) => s.color ?? SLOTS[i % SLOTS.length]!;

const axisProps = {
  tick: { fill: "var(--chart-axis)", fontSize: 11 },
  tickLine: false,
  axisLine: { stroke: "var(--chart-grid)" },
} as const;

function TooltipBox({
  active,
  payload,
  label,
  labelFormatter,
  valueFormatter,
}: {
  active?: boolean;
  payload?: { name?: string; value?: number | string; color?: string; dataKey?: string }[];
  label?: string | number;
  labelFormatter?: (l: string) => string;
  valueFormatter?: (v: number) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-popover rounded-lg border px-3 py-2 text-[12.5px] shadow-md">
      <div className="mb-1 font-medium">{labelFormatter ? labelFormatter(String(label)) : label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center gap-2">
          <span className="size-2.5 rounded-sm" style={{ background: p.color }} />
          <span className="text-muted-foreground">{p.name}</span>
          <span className="tabular ml-auto pl-3 font-medium">
            {typeof p.value === "number" && valueFormatter ? valueFormatter(p.value) : p.value}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Wrapper with a title and an accessible table view of the same data. */
export function ChartFrame<T extends Record<string, unknown>>({
  title,
  description,
  data,
  columns,
  children,
  empty,
  className,
  height = 220,
}: {
  title: string;
  description?: React.ReactNode;
  data: T[];
  columns: { key: keyof T & string; label: string; format?: (v: unknown) => string }[];
  children: React.ReactNode;
  empty?: React.ReactNode;
  className?: string;
  height?: number;
}) {
  const [table, setTable] = useState(false);
  return (
    <section className={cn("bg-card min-w-0 rounded-2xl border p-4 sm:p-5", className)}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
          {description && <p className="text-muted-foreground mt-0.5 text-[12.5px]">{description}</p>}
        </div>
        {!empty && data.length > 0 && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-pressed={table}
            aria-label={table ? "Show chart" : "Show data as table"}
            onClick={() => setTable((t) => !t)}
            title={table ? "Show chart" : "Show table"}
          >
            <Table2 />
          </Button>
        )}
      </div>
      {empty ? (
        <div
          className="text-muted-foreground flex items-center justify-center rounded-xl border border-dashed text-center text-[13px]"
          style={{ height }}
        >
          <div className="px-6">{empty}</div>
        </div>
      ) : table ? (
        <div className="overflow-auto rounded-lg border" style={{ maxHeight: height + 40 }}>
          <table className="w-full text-[12.5px]">
            <thead className="bg-muted sticky top-0">
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className="px-3 py-1.5 text-left font-medium">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((row, i) => (
                <tr key={i} className="border-t">
                  {columns.map((c) => (
                    <td key={c.key} className="tabular px-3 py-1.5">
                      {c.format ? c.format(row[c.key]) : String(row[c.key] ?? "—")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ height }} className="w-full">
          {children}
        </div>
      )}
    </section>
  );
}

export function BarSeriesChart<T extends Record<string, unknown>>({
  data,
  xKey,
  series,
  stacked = false,
  layout = "horizontal",
  xFormatter,
  valueFormatter,
  height = 220,
}: {
  data: T[];
  xKey: keyof T & string;
  series: Series[];
  stacked?: boolean;
  layout?: "horizontal" | "vertical";
  xFormatter?: (v: string) => string;
  valueFormatter?: (v: number) => string;
  height?: number;
}) {
  const vertical = layout === "vertical";
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart
        data={data}
        layout={vertical ? "vertical" : "horizontal"}
        barGap={2}
        barCategoryGap="22%"
        margin={{ top: 4, right: 8, left: vertical ? 8 : -18, bottom: 0 }}
      >
        <CartesianGrid stroke="var(--chart-grid)" vertical={vertical} horizontal={!vertical} />
        {vertical ? (
          <>
            <XAxis type="number" {...axisProps} allowDecimals={false} tickFormatter={valueFormatter} />
            <YAxis type="category" dataKey={xKey as never} {...axisProps} width={70} tickFormatter={xFormatter} />
          </>
        ) : (
          <>
            <XAxis dataKey={xKey as never} {...axisProps} tickFormatter={xFormatter} minTickGap={12} />
            <YAxis {...axisProps} allowDecimals={false} tickFormatter={valueFormatter} width={44} />
          </>
        )}
        <Tooltip
          cursor={{ fill: "var(--muted)", opacity: 0.6 }}
          content={<TooltipBox labelFormatter={xFormatter} valueFormatter={valueFormatter} />}
        />
        {series.length > 1 && <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 12, color: "var(--chart-axis)" }} />}
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            fill={colorOf(s, i)}
            stackId={stacked ? "a" : undefined}
            maxBarSize={vertical ? 16 : 22}
            radius={
              stacked ? (i === series.length - 1 ? (vertical ? [0, 4, 4, 0] : [4, 4, 0, 0]) : 0) : vertical ? [0, 4, 4, 0] : [4, 4, 0, 0]
            }
            stroke="var(--card)"
            strokeWidth={stacked ? 1 : 0}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function TrendChart<T extends Record<string, unknown>>({
  data,
  xKey,
  series,
  area = false,
  xFormatter,
  valueFormatter,
  domain,
  height = 220,
}: {
  data: T[];
  xKey: keyof T & string;
  series: Series[];
  area?: boolean;
  xFormatter?: (v: string) => string;
  valueFormatter?: (v: number) => string;
  domain?: [number, number];
  height?: number;
}) {
  const common = (
    <>
      <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
      <XAxis dataKey={xKey as never} {...axisProps} tickFormatter={xFormatter} minTickGap={24} />
      <YAxis {...axisProps} width={44} tickFormatter={valueFormatter} domain={domain} allowDecimals={false} />
      <Tooltip
        cursor={{ stroke: "var(--chart-axis)", strokeDasharray: "3 3" }}
        content={<TooltipBox labelFormatter={xFormatter} valueFormatter={valueFormatter} />}
      />
      {series.length > 1 && <Legend iconType="plainline" iconSize={12} wrapperStyle={{ fontSize: 12, color: "var(--chart-axis)" }} />}
    </>
  );
  return (
    <ResponsiveContainer width="100%" height={height}>
      {area ? (
        <AreaChart data={data} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
          <defs>
            {series.map((s, i) => (
              <linearGradient key={s.key} id={`grad-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={colorOf(s, i)} stopOpacity={0.22} />
                <stop offset="100%" stopColor={colorOf(s, i)} stopOpacity={0.02} />
              </linearGradient>
            ))}
          </defs>
          {common}
          {series.map((s, i) => (
            <Area
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={colorOf(s, i)}
              strokeWidth={2}
              fill={`url(#grad-${s.key})`}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
            />
          ))}
        </AreaChart>
      ) : (
        <LineChart data={data} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
          {common}
          {series.map((s, i) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={colorOf(s, i)}
              strokeWidth={2}
              dot={false}
              connectNulls
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
            />
          ))}
        </LineChart>
      )}
    </ResponsiveContainer>
  );
}

/** GitHub-style activity heatmap (weeks × weekdays), sequential single-hue ramp. */
export function ActivityHeatmap({ days, label = "activities" }: { days: { day: string; value: number }[]; label?: string }) {
  if (!days.length) return null;
  const max = Math.max(1, ...days.map((d) => d.value));
  const level = (v: number) => (v <= 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
  const first = new Date(`${days[0]!.day}T00:00:00Z`).getUTCDay();
  const pad = (first + 6) % 7; // weeks start on Monday
  const cells: ({ day: string; value: number } | null)[] = [...Array.from({ length: pad }, () => null), ...days];
  const weeks: (typeof cells)[] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  const fmt = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <div>
      <div className="scrollbar-none overflow-x-auto pb-1">
        <div className="flex w-max gap-[3px]" role="img" aria-label={`Learning activity over the last ${days.length} days`}>
          {weeks.map((w, wi) => (
            <div key={wi} className="flex flex-col gap-[3px]">
              {w.map((c, di) =>
                c ? (
                  <div
                    key={di}
                    title={`${fmt(c.day)}: ${c.value} ${label}`}
                    className="size-[11px] rounded-[3px] sm:size-3"
                    style={{ background: `var(--heat-${level(c.value)})` }}
                  />
                ) : (
                  <div key={di} className="size-[11px] sm:size-3" />
                ),
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="text-muted-foreground mt-2 flex items-center justify-end gap-1.5 text-[11px]">
        Less
        {[0, 1, 2, 3, 4].map((l) => (
          <span key={l} className="size-2.5 rounded-[2px]" style={{ background: `var(--heat-${l})` }} />
        ))}
        More
      </div>
    </div>
  );
}

export const shortDay = (k: string) =>
  new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** "Dec 2026" from a YYYY-MM or YYYY-MM-DD key. */
export const monthLabel = (k: string) =>
  new Date(`${k.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
export const weekday = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
export const pct = (v: unknown) => (typeof v === "number" ? `${Math.round(v * 100)}%` : "—");
