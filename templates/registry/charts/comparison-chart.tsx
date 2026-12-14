import { registrySource } from "../source";

// Side-by-side comparison: one small chart per measure over the same categories, each on its own
// scale. Use it instead of a second y axis when measures differ in unit or size (enrollments
// and attendance rate, for instance); the panels share their categories so they read together.
export const writeComparisonChart = registrySource(`
import { Area, ComposedChart, Line, ResponsiveContainer } from "recharts";

import { cn } from "@/lib/utils";
import { surfaceStroke } from "../lib/chart-theme";
import { formatValue } from "../lib/format";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { type ChartRow, type ChartSeries, ChartFrame, ChartValues, cartesianAxes, seriesColor } from "./cartesian";

export interface ComparisonChartProps {
  data: ChartRow[];
  /** One panel per series, in order. */
  series: ChartSeries[];
  /** "line" draws each measure as a line; "area" adds a light fill under it. */
  mark?: "line" | "area";
  /** Fixed height in pixels; fills the parent's height when omitted. */
  height?: number;
  showGrid?: boolean;
  /** Describes the chart to assistive technology. Defaults to the series names. */
  ariaLabel?: string;
  className?: string;
}

export function ComparisonChart({ data, series, mark = "line", height, showGrid = true, ariaLabel, className }: ComparisonChartProps) {
  return (
    <ChartFrame
      label={ariaLabel ?? "Side-by-side comparison of " + series.map((s) => s.label).join(" and ")}
      height={height}
      className={className}
      values={<ChartValues data={data} series={series} />}
    >
      <div className={cn("grid h-full min-h-0 gap-4", series.length > 1 && "sm:grid-cols-2", series.length > 2 && "lg:grid-cols-3")}>
        {series.map((s, index) => {
          const color = seriesColor(s, index);
          const latest = data.length > 0 ? data[data.length - 1][s.key] : undefined;
          return (
            <section key={s.key} className="flex min-h-32 min-w-0 flex-col gap-1">
              <header className="flex items-baseline justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <span aria-hidden="true" className="size-2 rounded-full" style={{ background: color }} />
                  {s.label}
                </span>
                {latest !== undefined ? <span className="tabular-nums text-muted-foreground">{formatValue(latest)}</span> : null}
              </header>
              <div className="min-h-0 flex-1">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                    {cartesianAxes({ showGrid })}
                    {mark === "area" ? (
                      <Area dataKey={s.key} name={s.label} type="monotone" stroke="none" fill={color} fillOpacity={0.15} isAnimationActive={false} />
                    ) : null}
                    <Line
                      dataKey={s.key}
                      name={s.label}
                      type="monotone"
                      stroke={color}
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 5, stroke: surfaceStroke, strokeWidth: 2 }}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </section>
          );
        })}
      </div>
    </ChartFrame>
  );
}

export interface ComparisonChartCardProps extends Omit<ComparisonChartProps, "height" | "className">, DashboardCardState {
  title: string;
  description?: string;
  className?: string;
}

export function ComparisonChartCard({
  title,
  description,
  className,
  loading,
  error,
  empty,
  emptyMessage,
  ...chart
}: ComparisonChartCardProps) {
  return (
    <DashboardCard
      title={title}
      description={description}
      className={className}
      loading={loading}
      error={error}
      empty={empty ?? chart.data.length === 0}
      emptyMessage={emptyMessage}
    >
      <ComparisonChart ariaLabel={title} {...chart} />
    </DashboardCard>
  );
}
`, { client: true });

export default writeComparisonChart;
