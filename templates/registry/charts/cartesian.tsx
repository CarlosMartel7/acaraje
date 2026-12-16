import { registrySource } from "../source";

// What the cartesian charts (line, area, bar, comparison) share: the row and series shapes, the
// figure that sizes a chart and carries its values for screen readers, and the axes, grid,
// tooltip and reference lines. Axes and reference lines are returned as element lists so they
// sit directly inside the Recharts chart, where Recharts looks for them.
export const writeCartesian = registrySource(`
import type { ReactNode } from "react";
import { CartesianGrid, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";

import { cn } from "@/lib/utils";
import { axisTick, chartColor, gridStroke, referenceStroke, tooltipLabelStyle, tooltipStyle } from "../lib/chart-theme";
import { formatCompact, formatValue } from "../lib/format";

/** One category or period: its label and a value for each series key. */
export type ChartRow = { label: string } & Record<string, string | number>;

export interface ChartSeries {
  /** The row property holding this series' values. */
  key: string;
  /** The name shown in the legend, tooltip and value list. */
  label: string;
  /** Any CSS color; defaults to the theme's chart colors in order. */
  color?: string;
}

/** A labelled value marked across the plot, such as a target or an average. */
export interface ReferenceMark {
  value: number;
  label: string;
}

export function seriesColor(series: ChartSeries, index: number): string {
  return series.color ?? chartColor(index);
}

export interface ChartFrameProps {
  /** Describes the chart to assistive technology. */
  label: string;
  /** Fixed height in pixels; fills the parent's height when omitted. */
  height?: number;
  className?: string;
  /** The plotted values, read by screen readers instead of the drawing. */
  values: ReactNode;
  children: ReactNode;
}

export function ChartFrame({ label, height, className, values, children }: ChartFrameProps) {
  return (
    <figure
      className={cn("m-0 w-full", height === undefined && "h-full min-h-40", className)}
      style={height === undefined ? undefined : { height }}
      aria-label={label}
    >
      {children}
      <figcaption className="sr-only">{values}</figcaption>
    </figure>
  );
}

/** The plotted values as a list: one item per row, each series' value in it. */
export function ChartValues({ data, series }: { data: ChartRow[]; series: ChartSeries[] }) {
  return (
    <ul>
      {data.map((row) => (
        <li key={row.label}>
          {row.label}: {series.map((s) => s.label + " " + formatValue(row[s.key] ?? "no value")).join(", ")}
        </li>
      ))}
    </ul>
  );
}

export interface AxesOptions {
  showGrid?: boolean;
  /** "horizontal": categories along the x axis (the default); "vertical": along the y axis. */
  layout?: "horizontal" | "vertical";
  /** Width reserved for category labels on a vertical layout. */
  categoryWidth?: number;
  tooltip?: ReactNode;
}

/** Grid, axes and tooltip for a chart of ChartRows. */
export function cartesianAxes({ tooltip, showGrid = true, layout = "horizontal", categoryWidth = 88 }: AxesOptions = {}): ReactNode[] {
  const valueAxis = { tick: axisTick, tickLine: false, axisLine: false, tickFormatter: formatCompact } as const;
  const categoryAxis = { dataKey: "label", tick: axisTick, tickLine: false, axisLine: false } as const;
  return [
    showGrid ? (
      <CartesianGrid key="grid" stroke={gridStroke} strokeDasharray="3 3" vertical={layout === "vertical"} horizontal={layout === "horizontal"} />
    ) : null,
    layout === "horizontal" ? (
      <XAxis key="x" {...categoryAxis} minTickGap={16} />
    ) : (
      <XAxis key="x" type="number" {...valueAxis} />
    ),
    layout === "horizontal" ? (
      <YAxis key="y" {...valueAxis} width={40} />
    ) : (
      <YAxis key="y" type="category" {...categoryAxis} width={categoryWidth} />
    ),
    tooltip ?? <Tooltip
      key="tooltip"
      contentStyle={tooltipStyle}
      labelStyle={tooltipLabelStyle}
      cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
      formatter={(value) => (typeof value === "number" ? formatValue(value) : String(value))}
    />,
  ];
}

/** A dashed line with its label for each mark, across the value axis. */
export function referenceLines(marks: ReferenceMark[] = [], layout: "horizontal" | "vertical" = "horizontal"): ReactNode[] {
  return marks.map((mark) => (
    <ReferenceLine
      key={"reference-" + mark.label}
      {...(layout === "horizontal" ? { y: mark.value } : { x: mark.value })}
      stroke={referenceStroke}
      strokeDasharray="4 4"
      label={{ value: mark.label, position: layout === "horizontal" ? "insideTopRight" : "insideTopLeft", fill: axisTick.fill, fontSize: 11 }}
      ifOverflow="extendDomain"
    />
  ));
}

/** The reference marks in words, for the value list. */
export function ReferenceValues({ marks }: { marks?: ReferenceMark[] }) {
  if (!marks?.length) return null;
  return <p>{marks.map((mark) => mark.label + ": " + formatValue(mark.value)).join("; ")}</p>;
}
`, { client: true });

export default writeCartesian;
