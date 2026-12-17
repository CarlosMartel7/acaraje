import { registrySource } from "../source";

// One headline number with an optional icon, description and change against a previous period.
export const writeMetricCard = registrySource(`
import type { LucideIcon } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { type DisplayValue, formatValue } from "../lib/format";
import { ChangeIndicator } from "../shared/change-indicator";

export interface MetricCardProps {
  title: string;
  value: DisplayValue;
  description?: string;
  /** Relative change in percent: 4.2 means +4.2%. */
  change?: number;
  /** What the change compares against, e.g. "vs. last term". */
  changeLabel?: string;
  /** Set when a decrease is the good outcome. */
  invertChange?: boolean;
  compact?: boolean;
  icon?: LucideIcon;
  loading?: boolean;
  error?: string;
  className?: string;
}

export function MetricCard({
  title,
  value,
  description,
  change,
  changeLabel,
  invertChange,
  compact = false,
  icon: Icon,
  loading = false,
  error,
  className,
}: MetricCardProps) {
  if (compact) {
    return (
      <Card className={cn("flex h-full min-h-0 flex-col justify-center gap-0.5 overflow-hidden px-2", className)} aria-busy={loading || undefined}>
        <p className="truncate text-xs font-medium text-muted-foreground" title={title}>{title}</p>
        {loading ? <Skeleton className="h-6 w-2/3" /> : error ? (
          <p role="alert" className="truncate text-xs text-destructive" title={error}>{error}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-x-2" title={[description, changeLabel].filter(Boolean).join(" · ")}>
            <p className="max-w-full truncate text-xl font-semibold tracking-tight tabular-nums" title={formatValue(value)}>{formatValue(value)}</p>
            {change !== undefined ? <ChangeIndicator change={change} invert={invertChange} /> : null}
            <span className="sr-only">{changeLabel} {description}</span>
          </div>
        )}
      </Card>
    );
  }
  return (
    <Card className={cn("flex h-full min-h-0 flex-col justify-between gap-3 p-5", className)} aria-busy={loading || undefined}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{title}</p>
        {Icon ? <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
      </div>
      {loading ? (
        <Skeleton className="h-9 w-2/3" />
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      ) : (
        <div className="space-y-1">
          <p className="text-3xl font-semibold tracking-tight tabular-nums">{formatValue(value)}</p>
          {change !== undefined ? <ChangeIndicator change={change} label={changeLabel} invert={invertChange} /> : null}
          {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
        </div>
      )}
    </Card>
  );
}
`);

export default writeMetricCard;
