import { registrySource } from "../source";

// A row of compact metrics for the Overview blocks: label, value and change, wrapping onto two
// columns on narrow screens.
export const writeMetricStrip = registrySource(`
import { cn } from "@/lib/utils";
import { type DisplayValue, formatValue } from "../lib/format";
import { ChangeIndicator } from "../shared/change-indicator";

export interface OverviewMetric {
  label: string;
  value: DisplayValue;
  /** Relative change in percent: 4.2 means +4.2%. */
  change?: number;
  changeLabel?: string;
  /** Set when a decrease is the good outcome. */
  invertChange?: boolean;
}

export function MetricStrip({ metrics, className }: { metrics: OverviewMetric[]; className?: string }) {
  return (
    <dl
      className={cn("m-0 grid grid-cols-2 gap-3", metrics.length >= 3 && "sm:grid-cols-3", metrics.length >= 4 && "lg:grid-cols-4", className)}
    >
      {metrics.map((metric) => (
        <div key={metric.label} className="flex min-w-0 flex-col gap-0.5 rounded-lg bg-muted/50 px-3 py-2">
          <dt className="truncate text-xs text-muted-foreground">{metric.label}</dt>
          <dd className="m-0 text-xl font-semibold tabular-nums text-foreground">{formatValue(metric.value)}</dd>
          {metric.change !== undefined ? (
            <dd className="m-0">
              <ChangeIndicator change={metric.change} label={metric.changeLabel} invert={metric.invertChange} />
            </dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}
`);

export default writeMetricStrip;
