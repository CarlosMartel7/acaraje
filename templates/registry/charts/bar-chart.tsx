import { registrySource } from "../source";

// One bar chart for the bar family's encodings: vertical or horizontal bars, a ranking sorted by
// value, groups of bars side by side, stacked segments whose top is the total, and diverging bars
// that grow above or below zero in two colors.
export const writeBarChart = registrySource(`
import { Bar, BarChart as Rechart, Cell, Legend, ReferenceLine, ResponsiveContainer } from "recharts";

import { DIVERGING, surfaceStroke } from "../lib/chart-theme";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import {
  type ChartRow,
  type ChartSeries,
  ChartFrame,
  ChartValues,
  type ReferenceMark,
  ReferenceValues,
  cartesianAxes,
  referenceLines,
  seriesColor,
} from "./cartesian";

export interface BarChartProps {
  data: ChartRow[];
  series: ChartSeries[];
  /** "vertical": bars rise from the x axis; "horizontal": bars extend from the y axis. */
  orientation?: "vertical" | "horizontal";
  /** "descending" ranks the rows by the first series, largest first. */
  sort?: "none" | "descending";
  /** Stack the series in one bar per row instead of grouping them side by side. */
  stacked?: boolean;
  /** Color each bar by its sign around zero, with zero marked (one series). */
  diverging?: boolean;
  /** Dashed lines across the chart, such as a target. */
  referenceLines?: ReferenceMark[];
  /** Fixed height in pixels; fills the parent's height when omitted. */
  height?: number;
  showGrid?: boolean;
  /** Shown when there is more than one series unless set. */
  showLegend?: boolean;
  /** Describes the chart to assistive technology. Defaults to the series names. */
  ariaLabel?: string;
  className?: string;
}

const RADIUS = 4;

export function BarChart({
  data,
  series,
  orientation = "vertical",
  sort = "none",
  stacked = false,
  diverging = false,
  referenceLines: marks,
  height,
  showGrid = true,
  showLegend,
  ariaLabel,
  className,
}: BarChartProps) {
  const layout = orientation === "vertical" ? "horizontal" : "vertical";
  const first = series[0]?.key;
  const rows =
    sort === "descending" && first !== undefined
      ? [...data].sort((a, b) => Number(b[first] ?? 0) - Number(a[first] ?? 0))
      : data;
  const legend = showLegend ?? (series.length > 1 && !diverging);
  // Rounded at the data end only; in a stack, only the outermost segment.
  const radius = (index: number): [number, number, number, number] => {
    if (stacked && index !== series.length - 1) return [0, 0, 0, 0];
    return orientation === "vertical" ? [RADIUS, RADIUS, 0, 0] : [0, RADIUS, RADIUS, 0];
  };
  const kind = diverging ? "Diverging bar chart" : stacked ? "Stacked bar chart" : orientation === "horizontal" ? "Horizontal bar chart" : "Bar chart";
  return (
    <ChartFrame
      label={ariaLabel ?? kind + " of " + series.map((s) => s.label).join(", ")}
      height={height}
      className={className}
      values={
        <>
          <ChartValues data={rows} series={series} />
          <ReferenceValues marks={marks} />
        </>
      }
    >
      <ResponsiveContainer width="100%" height="100%">
        <Rechart
          data={rows}
          layout={layout}
          margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
          barCategoryGap="20%"
          barGap={2}
          stackOffset={diverging ? "sign" : undefined}
        >
          {cartesianAxes({ showGrid, layout })}
          {legend ? <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} /> : null}
          {diverging ? (
            <ReferenceLine {...(layout === "horizontal" ? { y: 0 } : { x: 0 })} stroke={DIVERGING.midpoint} strokeWidth={1} />
          ) : null}
          {referenceLines(marks, layout)}
          {series.map((s, index) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              stackId={stacked ? "total" : undefined}
              fill={diverging ? DIVERGING.positive : seriesColor(s, index)}
              radius={radius(index)}
              stroke={stacked ? surfaceStroke : undefined}
              strokeWidth={stacked ? 1 : undefined}
              maxBarSize={48}
              isAnimationActive={false}
            >
              {diverging
                ? rows.map((row) => (
                    <Cell key={row.label} fill={Number(row[s.key] ?? 0) < 0 ? DIVERGING.negative : DIVERGING.positive} />
                  ))
                : null}
            </Bar>
          ))}
        </Rechart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface BarChartCardProps extends Omit<BarChartProps, "height" | "className">, DashboardCardState {
  title: string;
  description?: string;
  className?: string;
}

export function BarChartCard({
  title,
  description,
  className,
  loading,
  error,
  empty,
  emptyMessage,
  ...chart
}: BarChartCardProps) {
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
      <BarChart ariaLabel={title} {...chart} />
    </DashboardCard>
  );
}
`, { client: true });

export default writeBarChart;
