import { registrySource } from "../source";

// Chart and Activity: a trend beside the recent events behind it. The feed scrolls on its own.
export const writeChartActivityBlock = registrySource(`
import { ActivityFeed, type ActivityItem } from "../cards/activity-feed";
import type { ChartRow, ChartSeries } from "../charts/cartesian";
import { MetricStrip, type OverviewMetric } from "./metric-strip";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { SeriesChart, type SeriesChartKind } from "./series-chart";

export interface ChartActivityBlockProps extends DashboardCardState {
  title: string;
  description?: string;
  metrics?: OverviewMetric[];
  data: ChartRow[];
  series: ChartSeries[];
  chart?: SeriesChartKind;
  items: ActivityItem[];
  /** Heads the feed, e.g. "Recent Activity". */
  activityTitle?: string;
  className?: string;
}

export function ChartActivityBlock({
  title,
  description,
  metrics,
  data,
  series,
  chart = "line",
  items,
  activityTitle = "Recent Activity",
  className,
  empty,
  ...state
}: ChartActivityBlockProps) {
  return (
    <DashboardCard
      title={title}
      description={description}
      className={className}
      contentClassName="gap-4"
      empty={empty ?? (data.length === 0 && items.length === 0 && !metrics?.length)}
      {...state}
    >
      {metrics?.length ? <MetricStrip metrics={metrics} /> : null}
      <div className="grid min-h-40 flex-1 gap-4 sm:grid-cols-5">
        <div className="min-h-40 sm:col-span-3">
          <SeriesChart kind={chart} data={data} series={series} ariaLabel={title} />
        </div>
        <section className="flex min-h-0 flex-col gap-2 sm:col-span-2" aria-label={activityTitle}>
          <h3 className="text-xs font-medium text-muted-foreground">{activityTitle}</h3>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {items.length > 0 ? (
              <ActivityFeed items={items} ariaLabel={activityTitle} />
            ) : (
              <p className="text-sm text-muted-foreground">No activity yet.</p>
            )}
          </div>
        </section>
      </div>
    </DashboardCard>
  );
}
`);

export default writeChartActivityBlock;
