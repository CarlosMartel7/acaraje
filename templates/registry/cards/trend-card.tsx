import { registrySource } from "../source";

// A total with its change over the period, above the line chart of how it got there.
export const writeTrendCard = registrySource(`
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { type DisplayValue, formatValue } from "../lib/format";
import { LineChart, type LineChartRow, type LineSeries } from "../charts/line-chart";
import { ChangeIndicator } from "../shared/change-indicator";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";

export interface TrendCardProps extends DashboardCardState {
  title: string;
  description?: string;
  total: DisplayValue;
  compact?: boolean;
  /** Relative change in percent over the period: 4.2 means +4.2%. */
  change?: number;
  changeLabel?: string;
  data: LineChartRow[];
  series: LineSeries[];
  className?: string;
}

export function TrendCard({
  title,
  description,
  total,
  compact = false,
  change,
  changeLabel,
  data,
  series,
  className,
  loading,
  error,
  empty,
  emptyMessage,
}: TrendCardProps) {
  if (compact && !loading && !error && !(empty ?? data.length === 0)) {
    return (
      <Card className={cn("flex h-full min-h-0 flex-col gap-1 overflow-hidden p-2", className)}>
        <p className="truncate text-xs font-medium text-muted-foreground" title={title}>{title}</p>
        <span className="truncate text-xl font-semibold tabular-nums" title={formatValue(total)}>{formatValue(total)}</span>
        {change !== undefined ? <ChangeIndicator change={change} /> : null}
        <span className="sr-only">{changeLabel} {description}</span>
        <div className="min-h-0 flex-1">
          <LineChart sparkline className="!min-h-0" data={data} series={series} ariaLabel={title} />
        </div>
      </Card>
    );
  }
  return (
    <DashboardCard
      title={title}
      description={description}
      className={className}
      loading={loading}
      error={error}
      empty={empty ?? data.length === 0}
      emptyMessage={emptyMessage}
      contentClassName="gap-3"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-3xl font-semibold tracking-tight tabular-nums">{formatValue(total)}</span>
        {change !== undefined ? <ChangeIndicator change={change} label={changeLabel} /> : null}
      </div>
      <div className="min-h-0 flex-1">
        <LineChart data={data} series={series} ariaLabel={title} />
      </div>
    </DashboardCard>
  );
}
`);

export default writeTrendCard;
