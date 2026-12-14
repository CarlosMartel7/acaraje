import { registrySource } from "../source";

// A scatter chart of two measures per point: one group or several (each in its own color, with a
// legend), and as bubbles whose area encodes a third measure.
export const writeScatterChart = registrySource(`
import { Legend, ResponsiveContainer, Scatter, ScatterChart as Rechart, CartesianGrid, Tooltip, XAxis, YAxis, ZAxis } from "recharts";

import { axisTick, chartColor, gridStroke, surfaceStroke, tooltipLabelStyle, tooltipStyle } from "../lib/chart-theme";
import { formatCompact, formatValue } from "../lib/format";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { ChartFrame } from "./cartesian";

export interface ScatterPoint {
  x: number;
  y: number;
  /** The third measure of a bubble chart. */
  size?: number;
  /** Names the point in the tooltip and the value list. */
  label?: string;
}

export interface ScatterGroup {
  label: string;
  points: ScatterPoint[];
  /** Any CSS color; defaults to the theme's chart colors in order. */
  color?: string;
}

export interface ScatterChartProps {
  groups: ScatterGroup[];
  xLabel: string;
  yLabel: string;
  /** Size each point by its \`size\`. */
  bubble?: boolean;
  /** Names the bubble size in the tooltip and the value list. */
  sizeLabel?: string;
  /** Fixed height in pixels; fills the parent's height when omitted. */
  height?: number;
  showGrid?: boolean;
  /** Shown when there is more than one group unless set. */
  showLegend?: boolean;
  /** Describes the chart to assistive technology. */
  ariaLabel?: string;
  className?: string;
}

// Marker areas in square pixels: an 8px dot, and bubbles from 8px to about 28px across.
const DOT_AREA: [number, number] = [64, 64];
const BUBBLE_AREA: [number, number] = [64, 640];

export function ScatterChart({
  groups,
  xLabel,
  yLabel,
  bubble = false,
  sizeLabel = "Size",
  height,
  showGrid = true,
  showLegend,
  ariaLabel,
  className,
}: ScatterChartProps) {
  const legend = showLegend ?? groups.length > 1;
  return (
    <ChartFrame
      label={ariaLabel ?? (bubble ? "Bubble chart of " : "Scatter chart of ") + yLabel + " against " + xLabel}
      height={height}
      className={className}
      values={<ScatterValues groups={groups} xLabel={xLabel} yLabel={yLabel} sizeLabel={bubble ? sizeLabel : undefined} />}
    >
      <ResponsiveContainer width="100%" height="100%">
        <Rechart margin={{ top: 8, right: 12, bottom: 16, left: 0 }}>
          {showGrid ? <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" /> : null}
          <XAxis
            type="number"
            dataKey="x"
            name={xLabel}
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            tickFormatter={formatCompact}
            label={{ value: xLabel, position: "insideBottom", offset: -8, fill: axisTick.fill, fontSize: 12 }}
          />
          <YAxis
            type="number"
            dataKey="y"
            name={yLabel}
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            width={48}
            tickFormatter={formatCompact}
            label={{ value: yLabel, angle: -90, position: "insideLeft", fill: axisTick.fill, fontSize: 12 }}
          />
          <ZAxis type="number" dataKey="size" name={sizeLabel} range={bubble ? BUBBLE_AREA : DOT_AREA} />
          <Tooltip
            contentStyle={tooltipStyle}
            labelStyle={tooltipLabelStyle}
            cursor={{ strokeDasharray: "3 3", stroke: gridStroke }}
            formatter={(value) => (typeof value === "number" ? formatValue(value) : String(value))}
          />
          {legend ? <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} verticalAlign="top" /> : null}
          {groups.map((group, index) => (
            <Scatter
              key={group.label}
              name={group.label}
              data={group.points}
              fill={group.color ?? chartColor(index)}
              fillOpacity={bubble ? 0.7 : 1}
              stroke={surfaceStroke}
              strokeWidth={1}
              isAnimationActive={false}
            />
          ))}
        </Rechart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

/** Every point in words, by group, for screen readers. */
function ScatterValues({ groups, xLabel, yLabel, sizeLabel }: { groups: ScatterGroup[]; xLabel: string; yLabel: string; sizeLabel?: string }) {
  return (
    <ul>
      {groups.map((group) => (
        <li key={group.label}>
          {group.label}:{" "}
          {group.points
            .map((point) =>
              (point.label ? point.label + " " : "") +
              "(" +
              [
                xLabel + " " + formatValue(point.x),
                yLabel + " " + formatValue(point.y),
                ...(sizeLabel && point.size !== undefined ? [sizeLabel + " " + formatValue(point.size)] : []),
              ].join(", ") +
              ")",
            )
            .join("; ")}
        </li>
      ))}
    </ul>
  );
}

export interface ScatterChartCardProps extends Omit<ScatterChartProps, "height" | "className">, DashboardCardState {
  title: string;
  description?: string;
  className?: string;
}

export function ScatterChartCard({
  title,
  description,
  className,
  loading,
  error,
  empty,
  emptyMessage,
  ...chart
}: ScatterChartCardProps) {
  return (
    <DashboardCard
      title={title}
      description={description}
      className={className}
      loading={loading}
      error={error}
      empty={empty ?? chart.groups.every((group) => group.points.length === 0)}
      emptyMessage={emptyMessage}
    >
      <ScatterChart ariaLabel={title} {...chart} />
    </DashboardCard>
  );
}
`, { client: true });

export default writeScatterChart;
