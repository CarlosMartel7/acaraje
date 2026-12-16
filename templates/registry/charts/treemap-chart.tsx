import { registrySource } from "../source";

// A treemap: each item's area is its share of the total. Tiles are separated by the card surface
// and labelled where they are large enough; every value is in the accessible list.
export const writeTreemapChart = registrySource(`
import { ResponsiveContainer, Treemap } from "recharts";

import { chartColor, surfaceStroke } from "../lib/chart-theme";
import { formatShare, formatValue } from "../lib/format";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { ChartFrame } from "./cartesian";

export interface TreemapItem {
  label: string;
  value: number;
  /** Any CSS color; defaults to the theme's chart colors in order. */
  color?: string;
}

export interface TreemapChartProps {
  data: TreemapItem[];
  /** Fixed height in pixels; fills the parent's height when omitted. */
  height?: number;
  intensity?: boolean;
  /** Describes the chart to assistive technology. */
  ariaLabel?: string;
  className?: string;
}

/** The tile Recharts draws for each item, with the props it passes. */
export interface TreemapTileProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  intensity?: boolean;
  name?: string;
  value?: number;
  fill?: string;
  share?: string;
}

// Labels need room for two lines of text.
const LABEL_MIN_WIDTH = 64;
const LABEL_MIN_HEIGHT = 40;

export function TreemapTile({ x = 0, y = 0, width = 0, height = 0, name, value, fill, share }: TreemapTileProps) {
  const labelled = width >= LABEL_MIN_WIDTH && height >= LABEL_MIN_HEIGHT;
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} rx={4} fill={fill} stroke={surfaceStroke} strokeWidth={2} />
      {labelled ? (
        <>
          <text x={x + 8} y={y + 18} fill="hsl(var(--background))" fontSize={12} fontWeight={500}>
            {name}
          </text>
          <text x={x + 8} y={y + 34} fill="hsl(var(--background))" fontSize={11} opacity={0.85}>
            {(value === undefined ? "" : formatValue(value)) + (share ? " · " + share : "")}
          </text>
        </>
      ) : null}
    </g>
  );
}

export function TreemapChart({ data, intensity, height, ariaLabel, className }: TreemapChartProps) {
  const total = data.reduce((sum, item) => sum + item.value, 0);
  const maximum = Math.max(1, ...data.map(item => item.value));
  const tiles = data.map((item, index) => ({
    name: item.label,
    size: item.value,
    fill: item.color ?? (intensity
      ? "color-mix(in srgb, " + chartColor(0) + " " + (38 + 62 * item.value / maximum) + "%, hsl(var(--foreground)))"
      : chartColor(index)),
    share: formatShare(item.value, total),
  }));
  return (
    <ChartFrame
      label={ariaLabel ?? "Treemap of " + data.map((item) => item.label).join(", ")}
      height={height}
      className={className}
      values={
        <ul>
          {data.map((item) => (
            <li key={item.label}>
              {item.label}: {formatValue(item.value)} ({formatShare(item.value, total)})
            </li>
          ))}
        </ul>
      }
    >
      <ResponsiveContainer width="100%" height="100%">
        <Treemap data={tiles} dataKey="size" nameKey="name" aspectRatio={4 / 3} isAnimationActive={false} content={<TreemapTile />} />
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface TreemapChartCardProps extends Omit<TreemapChartProps, "height" | "className">, DashboardCardState {
  title: string;
  description?: string;
  className?: string;
}

export function TreemapChartCard({
  title,
  description,
  className,
  loading,
  error,
  empty,
  emptyMessage,
  ...chart
}: TreemapChartCardProps) {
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
      <TreemapChart ariaLabel={title} {...chart} />
    </DashboardCard>
  );
}
`, { client: true });

export default writeTreemapChart;
