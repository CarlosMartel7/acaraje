import { registrySource } from "../source";

// An area chart for one or more series: overlapping areas, or stacked so the top edge is the
// total. Fills fade from the line down to the baseline; reference lines mark targets.
export const writeAreaChart = registrySource(`
import { Area, AreaChart as Rechart, Legend, ResponsiveContainer } from "recharts";

import { surfaceStroke } from "../lib/chart-theme";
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

export interface AreaChartProps {
  data: ChartRow[];
  series: ChartSeries[];
  /** Stack the series so the top edge shows their total. */
  stacked?: boolean;
  /** Fade each fill toward the baseline instead of a flat tint. */
  gradient?: boolean;
  /** Dashed lines across the chart, such as a target. */
  referenceLines?: ReferenceMark[];
  /** Fixed height in pixels; fills the parent's height when omitted. */
  height?: number;
  showGrid?: boolean;
  /** Shown when there is more than one series unless set. */
  showLegend?: boolean;
  curved?: boolean;
  /** Describes the chart to assistive technology. Defaults to the series names. */
  ariaLabel?: string;
  className?: string;
}

/** A gradient's id, derived from its color: the same color always means the same gradient. */
const gradientId = (color: string) => "acaraje-area-" + color.replace(/[^a-zA-Z0-9]+/g, "-");

export function AreaChart({
  data,
  series,
  stacked = false,
  gradient = true,
  referenceLines: marks,
  height,
  showGrid = true,
  showLegend,
  curved = true,
  ariaLabel,
  className,
}: AreaChartProps) {
  const legend = showLegend ?? series.length > 1;
  const colors = series.map((s, index) => seriesColor(s, index));
  return (
    <ChartFrame
      label={ariaLabel ?? (stacked ? "Stacked area chart of " : "Area chart of ") + series.map((s) => s.label).join(", ")}
      height={height}
      className={className}
      values={
        <>
          <ChartValues data={data} series={series} />
          <ReferenceValues marks={marks} />
        </>
      }
    >
      <ResponsiveContainer width="100%" height="100%">
        <Rechart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          {gradient ? (
            <defs>
              {[...new Set(colors)].map((color) => (
                <linearGradient key={color} id={gradientId(color)} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.35} />
                  <stop offset="100%" stopColor={color} stopOpacity={0.02} />
                </linearGradient>
              ))}
            </defs>
          ) : null}
          {cartesianAxes({ showGrid })}
          {legend ? <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} /> : null}
          {referenceLines(marks)}
          {series.map((s, index) => (
            <Area
              key={s.key}
              dataKey={s.key}
              name={s.label}
              type={curved ? "monotone" : "linear"}
              stackId={stacked ? "total" : undefined}
              stroke={colors[index]}
              strokeWidth={2}
              fill={gradient ? "url(#" + gradientId(colors[index]) + ")" : colors[index]}
              fillOpacity={gradient ? 1 : stacked ? 0.6 : 0.2}
              activeDot={{ r: 5, stroke: surfaceStroke, strokeWidth: 2 }}
              isAnimationActive={false}
            />
          ))}
        </Rechart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface AreaChartCardProps extends Omit<AreaChartProps, "height" | "className">, DashboardCardState {
  title: string;
  description?: string;
  className?: string;
}

export function AreaChartCard({
  title,
  description,
  className,
  loading,
  error,
  empty,
  emptyMessage,
  ...chart
}: AreaChartCardProps) {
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
      <AreaChart ariaLabel={title} {...chart} />
    </DashboardCard>
  );
}
`, { client: true });

export default writeAreaChart;
