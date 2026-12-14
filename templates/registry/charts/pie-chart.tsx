import { registrySource } from "../source";

// Part-to-whole chart: a full pie, or a donut with the total in its center. The legend lists every
// slice with its value and share, so values stay readable without hovering.
export const writePieChart = registrySource(`
import { Cell, Pie, PieChart as Rechart, ResponsiveContainer, Tooltip } from "recharts";

import { cn } from "@/lib/utils";
import { chartColor, tooltipStyle } from "../lib/chart-theme";
import { formatShare, formatValue } from "../lib/format";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";

export interface PieSlice {
  label: string;
  value: number;
  /** Any CSS color; defaults to the theme's chart colors in order. */
  color?: string;
}

export type PieChartVariant = "pie" | "donut";

export interface PieChartProps {
  data: PieSlice[];
  variant?: PieChartVariant;
  /** The caption under the donut's total, e.g. "Students". Only used by the donut. */
  totalLabel?: string;
  showLegend?: boolean;
  /** Fixed height in pixels; fills the parent's height when omitted. */
  height?: number;
  /** Describes the chart to assistive technology. */
  ariaLabel?: string;
  className?: string;
}

export function PieChart({
  data,
  variant = "pie",
  totalLabel = "Total",
  showLegend = true,
  height,
  ariaLabel = "Pie chart",
  className,
}: PieChartProps) {
  const total = data.reduce((sum, slice) => sum + slice.value, 0);
  const slices = data.map((slice, index) => ({ ...slice, color: slice.color ?? chartColor(index) }));
  return (
    <figure
      className={cn("m-0 flex w-full flex-col gap-4 sm:flex-row sm:items-center", height === undefined && "h-full min-h-40", className)}
      style={height === undefined ? undefined : { height }}
      aria-label={ariaLabel}
    >
      <div className="relative h-full min-h-40 w-full min-w-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <Rechart>
            <Tooltip
              contentStyle={tooltipStyle}
              formatter={(value) => (typeof value === "number" ? formatValue(value) + " (" + formatShare(value, total) + ")" : String(value))}
            />
            <Pie
              data={slices}
              dataKey="value"
              nameKey="label"
              innerRadius={variant === "donut" ? "62%" : 0}
              outerRadius="90%"
              paddingAngle={variant === "donut" ? 2 : 0}
              stroke="hsl(var(--card))"
              strokeWidth={2}
              isAnimationActive={false}
            >
              {slices.map((slice) => (
                <Cell key={slice.label} fill={slice.color} />
              ))}
            </Pie>
          </Rechart>
        </ResponsiveContainer>
        {variant === "donut" ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center" aria-hidden="true">
            <span className="text-2xl font-semibold tabular-nums">{formatValue(total)}</span>
            <span className="text-xs text-muted-foreground">{totalLabel}</span>
          </div>
        ) : null}
      </div>
      {showLegend ? (
        <figcaption className="min-w-0 sm:w-2/5">
          <ul className="space-y-1.5 text-sm">
            {slices.map((slice) => (
              <li key={slice.label} className="flex items-center gap-2">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: slice.color }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{slice.label}</span>
                <span className="tabular-nums text-muted-foreground">
                  {formatValue(slice.value)} · {formatShare(slice.value, total)}
                </span>
              </li>
            ))}
          </ul>
        </figcaption>
      ) : (
        <figcaption className="sr-only">
          {slices.map((slice) => slice.label + ": " + formatValue(slice.value)).join(", ")}
        </figcaption>
      )}
    </figure>
  );
}

export interface PieChartCardProps extends Omit<PieChartProps, "height" | "className">, DashboardCardState {
  title: string;
  description?: string;
  className?: string;
}

export function PieChartCard({
  title,
  description,
  className,
  loading,
  error,
  empty,
  emptyMessage,
  ...chart
}: PieChartCardProps) {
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
      <PieChart ariaLabel={title} {...chart} />
    </DashboardCard>
  );
}
`, { client: true });

export default writePieChart;
