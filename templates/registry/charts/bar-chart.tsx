import { registrySource } from "../source";

// One bar chart for the bar family's encodings: vertical or horizontal bars, a ranking sorted by
// value, groups of bars side by side, stacked segments whose top is the total, and diverging bars
// that grow above or below zero in two colors.
export const writeBarChart = registrySource(`
import { Bar, BarChart as Rechart, Cell, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip } from "recharts";

import { formatShare, formatValue } from "../lib/format";
import { chartColor, DIVERGING, surfaceStroke } from "../lib/chart-theme";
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
  /** Sum each row and show the contributing series on hover. */
  composition?: boolean;
  /** A separate target value for each category, on the same scale as the bars. */
  target?: ChartSeries;
  /** Rank a series measured on a 0–100 scale. */
  percentages?: boolean;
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

export function CompositionTooltip({ row, series }: { row: ChartRow; series: ChartSeries[] }) {
  const values = series.map(s => Math.max(0, Number(row[s.key] ?? 0)));
  const sum = values.reduce((a, b) => a + b, 0);
  let cursor = 0;
  const stops = values.map((value, index) => {
    const start = cursor;
    cursor += sum ? value / sum * 100 : 0;
    return seriesColor(series[index], index) + " " + start + "% " + cursor + "%";
  });
  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-3 text-xs text-card-foreground shadow-lg">
      <strong>{row.label} · {formatValue(sum)}</strong>
      {sum > 0 ? <div className="mx-auto size-16 rounded-full" style={{ background: "conic-gradient(" + stops.join(",") + ")" }} /> : null}
      {series.map((s, i) => (
        <div key={s.key} className="flex items-center gap-2">
          <span className="size-2 rounded-full" style={{ background: seriesColor(s, i) }} />
          <span className="flex-1">{s.label}</span>
          {formatShare(values[i], sum)}
        </div>
      ))}
    </div>
  );
}

export function BarChart({
  data,
  series,
  orientation = "vertical",
  sort = "none",
  stacked = false,
  diverging = false,
  composition,
  target,
  percentages,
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
  if (percentages && first) {
    return (
      <figure className="m-0 grid h-full min-h-40 items-center gap-4 sm:grid-cols-2" aria-label={ariaLabel ?? "Percentage ranking"} style={{ height }}>
        <ol className="space-y-2">
          {rows.map((row, i) => (
            <li key={row.label} className="flex items-center gap-2 text-xs tabular-nums">
              {i + 1}
              <div className="flex-1 rounded bg-muted" title={row.label + " · " + row[first] + "%"}>
                <div className="h-5 rounded" style={{ width: Math.min(100, Math.max(0, Number(row[first] ?? 0))) + "%", background: chartColor(i) }} />
              </div>
            </li>
          ))}
        </ol>
        <dl className="grid grid-cols-2 gap-3">
          {rows.map((row, i) => (
            <div key={row.label} className="border-l-2 pl-2" style={{ borderColor: chartColor(i) }}>
              <dt className="truncate text-xs text-muted-foreground">{row.label}</dt>
              <dd className="text-sm font-semibold">{formatValue(row[first] ?? 0)}%</dd>
            </div>
          ))}
        </dl>
      </figure>
    );
  }
  const plotted = composition ? [{ key: "__total", label: "Total" }] : series;
  const legend = showLegend ?? (!!target || (plotted.length > 1 && !diverging));
  const Chart = target ? ComposedChart : Rechart;
  const targetColor = target ? seriesColor(target, plotted.length) : undefined;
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
          <ChartValues data={rows} series={target ? [...series, target] : series} />
          <ReferenceValues marks={marks} />
        </>
      }
    >
      <ResponsiveContainer width="100%" height="100%">
        <Chart
          data={composition ? rows.map(row => ({
            ...row, __total: series.reduce((sum, s) => sum + Math.max(0, Number(row[s.key] ?? 0)), 0),
          })) : rows}
          layout={layout}
          margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
          barCategoryGap="20%"
          barGap={2}
          stackOffset={diverging ? "sign" : undefined}
        >
          {cartesianAxes({
            showGrid, layout,
            tooltip: composition ? (
              <Tooltip key="composition" content={({ active, payload }) => active && payload?.[0]?.payload
                ? <CompositionTooltip row={payload[0].payload} series={series} />
                : null} />
            ) : undefined,
          })}
          {legend ? <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} /> : null}
          {diverging ? (
            <ReferenceLine {...(layout === "horizontal" ? { y: 0 } : { x: 0 })} stroke={DIVERGING.midpoint} strokeWidth={1} />
          ) : null}
          {referenceLines(marks, layout)}
          {plotted.map((s, index) => (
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
          {target ? (
            <Line dataKey={target.key} name={target.label} stroke={targetColor} strokeWidth={0}
              legendType="plainline" activeDot={false} isAnimationActive={false}
              dot={({ cx, cy, index }) => (
                <g key={index}>
                  {cx != null && cy != null ? (
                    <path d={orientation === "horizontal" ? "M" + cx + " " + (cy - 10) + "v20" : "M" + (cx - 10) + " " + cy + "h20"}
                      stroke={targetColor} strokeWidth={4} strokeLinecap="round" />
                  ) : null}
                </g>
              )}
            />
          ) : null}
        </Chart>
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
