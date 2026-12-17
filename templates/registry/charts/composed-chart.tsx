import { registrySource } from "../source";

export const writeComposedChart = registrySource(`
import { Bar, ComposedChart as Rechart, Legend, Line, ResponsiveContainer, YAxis } from "recharts";
import { axisTick, surfaceStroke } from "../lib/chart-theme";
import { formatCompact } from "../lib/format";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { ChartFrame, ChartValues, cartesianAxes, seriesColor, type ChartRow, type ChartSeries } from "./cartesian";

export interface ComposedChartProps {
  data: ChartRow[];
  bars: ChartSeries[];
  line: ChartSeries;
  /** Give the line its own scale when it measures a different unit. */
  secondaryAxis?: boolean;
  lineUnit?: string;
  height?: number;
  ariaLabel?: string;
  className?: string;
}

export function ComposedChart({ data, bars, line, secondaryAxis, lineUnit = "", height, ariaLabel, className }: ComposedChartProps) {
  const color = seriesColor(line, bars.length);
  return (
    <ChartFrame
      label={ariaLabel ?? "Bar and line comparison"}
      height={height}
      className={className}
      values={<ChartValues data={data} series={[...bars, line]} />}
    >
      <ResponsiveContainer width="100%" height="100%">
        <Rechart data={data} margin={{ top: 10, right: 12, bottom: 0, left: 0 }}>
          {cartesianAxes({})}
          {secondaryAxis ? (
            <YAxis yAxisId="line" orientation="right" width={50} tick={{ ...axisTick, fill: color }}
              axisLine={false} tickLine={false} tickFormatter={value => formatCompact(value) + lineUnit} />
          ) : null}
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {bars.map((bar, i) => (
            <Bar key={bar.key} dataKey={bar.key} name={bar.label} fill={seriesColor(bar, i)}
              radius={[4, 4, 0, 0]} maxBarSize={48} isAnimationActive={false} />
          ))}
          <Line yAxisId={secondaryAxis ? "line" : 0} dataKey={line.key} name={line.label} unit={lineUnit}
            stroke={color} strokeWidth={3} type="monotone" dot={{ r: 4, fill: color, stroke: surfaceStroke, strokeWidth: 2 }}
            isAnimationActive={false} />
        </Rechart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface ComposedChartCardProps extends Omit<ComposedChartProps, "height" | "ariaLabel">, DashboardCardState {
  title: string;
  description?: string;
}

export function ComposedChartCard({ data, bars, line, secondaryAxis, lineUnit, loading, ...card }: ComposedChartCardProps) {
  return (
    <DashboardCard {...card} loading={loading} empty={card.empty ?? !data.length}>
      <ComposedChart ariaLabel={card.title} {...{ data, bars, line, secondaryAxis, lineUnit }} />
    </DashboardCard>
  );
}
`, { client: true });

export default writeComposedChart;
