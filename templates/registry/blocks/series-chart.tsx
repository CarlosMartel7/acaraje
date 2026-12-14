import { registrySource } from "../source";

// The chart slot of the Overview blocks: the same rows and series drawn as a line, an area or
// bars. Swapping the kind keeps the block, its data and its labels as they are.
export const writeSeriesChart = registrySource(`
import { AreaChart } from "../charts/area-chart";
import { BarChart } from "../charts/bar-chart";
import type { ChartRow, ChartSeries } from "../charts/cartesian";
import { LineChart } from "../charts/line-chart";

export type SeriesChartKind = "line" | "area" | "bar";

export interface SeriesChartProps {
  kind?: SeriesChartKind;
  data: ChartRow[];
  series: ChartSeries[];
  /** Fixed height in pixels; fills the parent's height when omitted. */
  height?: number;
  /** Describes the chart to assistive technology. */
  ariaLabel?: string;
  className?: string;
}

export function SeriesChart({ kind = "line", ...chart }: SeriesChartProps) {
  if (kind === "area") return <AreaChart {...chart} />;
  if (kind === "bar") return <BarChart {...chart} />;
  return <LineChart {...chart} />;
}
`, { client: true });

export default writeSeriesChart;
