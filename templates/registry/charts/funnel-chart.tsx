import { registrySource } from "../source";

// A funnel of stages: each bar's length is its share of the first stage, with the value, that
// share, and the conversion from the stage before. Plain HTML, so it needs no chart library and
// every number is visible text.
export const writeFunnelChart = registrySource(`
import { cn } from "@/lib/utils";
import { chartColor } from "../lib/chart-theme";
import { formatShare, formatValue } from "../lib/format";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";

export interface FunnelStage {
  label: string;
  value: number;
}

export interface FunnelChartProps {
  stages: FunnelStage[];
  /** Show each stage's conversion from the one before it. */
  showConversion?: boolean;
  /** Any CSS color for the bars; defaults to the theme's first chart color. */
  color?: string;
  /** Describes the chart to assistive technology. */
  ariaLabel?: string;
  className?: string;
}

export function FunnelChart({ stages, showConversion = true, color = chartColor(0), ariaLabel, className }: FunnelChartProps) {
  const first = stages[0]?.value ?? 0;
  return (
    <ol className={cn("m-0 flex list-none flex-col gap-2 p-0", className)} aria-label={ariaLabel ?? "Funnel of " + stages.map((s) => s.label).join(", ")}>
      {stages.map((stage, index) => {
        const previous = index > 0 ? stages[index - 1].value : undefined;
        const width = first > 0 ? Math.max((stage.value / first) * 100, 1.5) : 0;
        return (
          <li key={stage.label} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate font-medium text-foreground">{stage.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                <span className="font-medium text-foreground">{formatValue(stage.value)}</span> · {formatShare(stage.value, first)}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-muted" aria-hidden="true">
              <div className="h-full rounded-full" style={{ width: width + "%", background: color }} />
            </div>
            {showConversion && previous !== undefined ? (
              <span className="text-xs text-muted-foreground">{formatShare(stage.value, previous)} of the previous stage</span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

export interface FunnelChartCardProps extends Omit<FunnelChartProps, "className">, DashboardCardState {
  title: string;
  description?: string;
  className?: string;
}

export function FunnelChartCard({
  title,
  description,
  className,
  loading,
  error,
  empty,
  emptyMessage,
  ...chart
}: FunnelChartCardProps) {
  return (
    <DashboardCard
      title={title}
      description={description}
      className={className}
      loading={loading}
      error={error}
      empty={empty ?? chart.stages.length === 0}
      emptyMessage={emptyMessage}
    >
      <FunnelChart ariaLabel={title} {...chart} />
    </DashboardCard>
  );
}
`);

export default writeFunnelChart;
