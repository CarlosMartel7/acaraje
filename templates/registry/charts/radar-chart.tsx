import { registrySource } from "../source";

// A radar chart comparing series across the same categories, one axis per category.
export const writeRadarChart = registrySource(`
import { Legend, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart as Rechart, ResponsiveContainer, Tooltip } from "recharts";

import { axisTick, gridStroke, surfaceStroke, tooltipLabelStyle, tooltipStyle } from "../lib/chart-theme";
import { formatValue } from "../lib/format";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { type ChartRow, type ChartSeries, ChartFrame, ChartValues, seriesColor } from "./cartesian";

export interface RadarChartProps {
  /** One row per category (axis), with a value for each series key. */
  data: ChartRow[];
  series: ChartSeries[];
  /** Fixed height in pixels; fills the parent's height when omitted. */
  height?: number;
  /** Shown when there is more than one series unless set. */
  showLegend?: boolean;
  /** Describes the chart to assistive technology. */
  ariaLabel?: string;
  className?: string;
}

export function RadarChart({ data, series, height, showLegend, ariaLabel, className }: RadarChartProps) {
  const legend = showLegend ?? series.length > 1;
  return (
    <ChartFrame
      label={ariaLabel ?? "Radar chart of " + series.map((s) => s.label).join(", ")}
      height={height}
      className={className}
      values={<ChartValues data={data} series={series} />}
    >
      <ResponsiveContainer width="100%" height="100%">
        <Rechart data={data} outerRadius="72%" margin={{ top: 8, right: 16, bottom: 8, left: 16 }}>
          <PolarGrid stroke={gridStroke} />
          <PolarAngleAxis dataKey="label" tick={axisTick} />
          <PolarRadiusAxis tick={false} axisLine={false} />
          <Tooltip
            contentStyle={tooltipStyle}
            labelStyle={tooltipLabelStyle}
            formatter={(value) => (typeof value === "number" ? formatValue(value) : String(value))}
          />
          {legend ? <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} /> : null}
          {series.map((s, index) => {
            const color = seriesColor(s, index);
            return (
              <Radar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                stroke={color}
                strokeWidth={2}
                fill={color}
                fillOpacity={0.15}
                dot={{ r: 3, fill: color, stroke: surfaceStroke, strokeWidth: 1 }}
                isAnimationActive={false}
              />
            );
          })}
        </Rechart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface RadarChartCardProps extends Omit<RadarChartProps, "height" | "className">, DashboardCardState {
  title: string;
  description?: string;
  className?: string;
}

export function RadarChartCard({
  title,
  description,
  className,
  loading,
  error,
  empty,
  emptyMessage,
  ...chart
}: RadarChartCardProps) {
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
      <RadarChart ariaLabel={title} {...chart} />
    </DashboardCard>
  );
}
`, { client: true });

export default writeRadarChart;
