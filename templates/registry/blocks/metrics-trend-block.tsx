import { registrySource } from "../source";

// Metrics and Trend: a row of headline metrics above the trend they come from.
export const writeMetricsTrendBlock = registrySource(`
import type { ChartRow, ChartSeries } from "../charts/cartesian";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { MetricStrip, type OverviewMetric } from "./metric-strip";
import { SeriesChart, type SeriesChartKind } from "./series-chart";

export interface MetricsTrendBlockProps extends DashboardCardState {
  title: string;
  description?: string;
  metrics: OverviewMetric[];
  data: ChartRow[];
  series: ChartSeries[];
  /** How the trend is drawn. */
  chart?: SeriesChartKind;
  className?: string;
}

export function MetricsTrendBlock({ title, description, metrics, data, series, chart = "area", className, empty, ...state }: MetricsTrendBlockProps) {
  return (
    <DashboardCard
      title={title}
      description={description}
      className={className}
      contentClassName="gap-4"
      empty={empty ?? (metrics.length === 0 && data.length === 0)}
      {...state}
    >
      <MetricStrip metrics={metrics} />
      <div className="min-h-32 flex-1">
        <SeriesChart kind={chart} data={data} series={series} ariaLabel={title + " trend"} />
      </div>
    </DashboardCard>
  );
}
`);

export default writeMetricsTrendBlock;
