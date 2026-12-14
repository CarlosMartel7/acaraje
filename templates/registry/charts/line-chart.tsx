import { registrySource } from "../source";

// A reusable line chart: on its own (LineChart) inside any layout, or framed as a dashboard card
// (LineChartCard). Rows hold one label and one number per series key.
export const writeLineChart = registrySource(`
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart as Rechart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "@/lib/utils";
import { axisTick, chartColor, gridStroke, tooltipLabelStyle, tooltipStyle } from "../lib/chart-theme";
import { formatCompact, formatValue } from "../lib/format";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";

/** One point on the x axis: its label and a value for each series key. */
export type LineChartRow = { label: string } & Record<string, string | number>;

export interface LineSeries {
  /** The row property holding this series' values. */
  key: string;
  /** The name shown in the legend and tooltip. */
  label: string;
  /** Any CSS color; defaults to the theme's chart colors in order. */
  color?: string;
}

export interface LineChartProps {
  data: LineChartRow[];
  series: LineSeries[];
  /** Fixed height in pixels; fills the parent's height when omitted. */
  height?: number;
  showGrid?: boolean;
  /** Shown when there is more than one series unless set. */
  showLegend?: boolean;
  /** Smooth curves instead of straight segments. */
  curved?: boolean;
  /** Describes the chart to assistive technology. Defaults to the series names. */
  ariaLabel?: string;
  className?: string;
}

export function LineChart({
  data,
  series,
  height,
  showGrid = true,
  showLegend,
  curved = true,
  ariaLabel,
  className,
}: LineChartProps) {
  const legend = showLegend ?? series.length > 1;
  const label = ariaLabel ?? "Line chart of " + series.map((s) => s.label).join(", ");
  return (
    <figure
      className={cn("m-0 w-full", height === undefined && "h-full min-h-40", className)}
      style={height === undefined ? undefined : { height }}
      aria-label={label}
    >
      <ResponsiveContainer width="100%" height="100%">
        <Rechart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          {showGrid ? <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} /> : null}
          <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={false} minTickGap={16} />
          <YAxis tick={axisTick} tickLine={false} axisLine={false} width={40} tickFormatter={formatCompact} />
          <Tooltip
            contentStyle={tooltipStyle}
            labelStyle={tooltipLabelStyle}
            formatter={(value) => (typeof value === "number" ? formatValue(value) : String(value))}
          />
          {legend ? <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} /> : null}
          {series.map((s, index) => (
            <Line
              key={s.key}
              dataKey={s.key}
              name={s.label}
              type={curved ? "monotone" : "linear"}
              stroke={s.color ?? chartColor(index)}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          ))}
        </Rechart>
      </ResponsiveContainer>
      <figcaption className="sr-only">
        <ChartValues data={data} series={series} />
      </figcaption>
    </figure>
  );
}

/** The plotted values as a list, for screen readers. */
function ChartValues({ data, series }: Pick<LineChartProps, "data" | "series">) {
  return (
    <ul>
      {data.map((row) => (
        <li key={row.label}>
          {row.label}:{" "}
          {series.map((s) => s.label + " " + formatValue(row[s.key] ?? "no value")).join(", ")}
        </li>
      ))}
    </ul>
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
      <LineChart {...chart} />
    </DashboardCard>
  );
}
`, { client: true });

export default writeLineChart;
