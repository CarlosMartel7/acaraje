import { registrySource } from "../source";

// A reusable line chart: on its own (LineChart) inside any layout, or framed as a dashboard card
// (LineChartCard). Rows hold one label and one number per series key. Points can be highlighted,
// and reference lines mark targets or averages.
export const writeLineChart = registrySource(`
import { Legend, Line, LineChart as Rechart, ResponsiveContainer } from "recharts";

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

export type LineChartRow = ChartRow;
export type LineSeries = ChartSeries;

export interface LineChartProps {
  data: ChartRow[];
  series: ChartSeries[];
  /** Fixed height in pixels; fills the parent's height when omitted. */
  height?: number;
  showGrid?: boolean;
  /** A small trend line without axes, grid or legend. */
  sparkline?: boolean;
  comparePrevious?: boolean;
  /** Shown when there is more than one series unless set. */
  showLegend?: boolean;
  /** Smooth curves instead of straight segments. */
  curved?: boolean;
  /** Draw a marker on every point, not only the hovered one. */
  highlightPoints?: boolean;
  /** Dashed lines across the chart, such as a target. */
  referenceLines?: ReferenceMark[];
  /** Describes the chart to assistive technology. Defaults to the series names. */
  ariaLabel?: string;
  className?: string;
}

export function LineChart({
  data,
  series,
  height,
  showGrid = true,
  sparkline = false,
  comparePrevious,
  showLegend,
  curved = true,
  highlightPoints = false,
  referenceLines: marks,
  ariaLabel,
  className,
}: LineChartProps) {
  const legend = showLegend ?? series.length > 1;
  return (
    <ChartFrame
      label={ariaLabel ?? "Line chart of " + series.map((s) => s.label).join(", ")}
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
        <Rechart data={data} margin={sparkline ? { top: 4, right: 2, bottom: 4, left: 2 } : { top: 8, right: 12, bottom: 0, left: 0 }}>
          {sparkline ? null : cartesianAxes({ showGrid })}
          {!sparkline && legend ? <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} /> : null}
          {referenceLines(marks)}
          {series.map((s, index) => {
            const color = seriesColor(s, index);
            return (
              <Line
                key={s.key}
                dataKey={s.key}
                name={s.label}
                type={curved ? "monotone" : "linear"}
                stroke={color}
                strokeDasharray={comparePrevious && index > 0 ? "6 5" : undefined}
                strokeOpacity={comparePrevious && index > 0 ? 0.55 : 1}
                strokeWidth={2}
                dot={highlightPoints ? { r: 4, fill: color, stroke: surfaceStroke, strokeWidth: 2 } : false}
                activeDot={{ r: 5, stroke: surfaceStroke, strokeWidth: 2 }}
                isAnimationActive={false}
              />
            );
          })}
        </Rechart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface LineChartCardProps extends Omit<LineChartProps, "height" | "className">, DashboardCardState {
  title: string;
  description?: string;
  className?: string;
}

export function LineChartCard({
  title,
  description,
  className,
  loading,
  error,
  empty,
  emptyMessage,
  ...chart
}: LineChartCardProps) {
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
      <LineChart ariaLabel={title} {...chart} />
    </DashboardCard>
  );
}
`, { client: true });

export default writeLineChart;
