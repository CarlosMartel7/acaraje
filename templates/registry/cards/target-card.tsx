import { registrySource } from "../source";

export const writeTargetCard = registrySource(`
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatValue } from "../lib/format";
import { chartColor } from "../lib/chart-theme";

export interface TargetCardProps {
  title: string;
  value: number;
  target: number;
  loading?: boolean;
  error?: string;
  className?: string;
}

export function TargetCard({ title, value, target, loading, error, className }: TargetCardProps) {
  const percent = target > 0 ? Math.round(value / target * 100) : 0;
  return (
    <Card className={cn("flex h-full min-h-0 flex-col justify-center gap-1.5 overflow-hidden px-3", className)} aria-busy={loading || undefined}>
      <p className="truncate text-xs font-medium text-muted-foreground" title={title}>{title}</p>
      {loading ? <Skeleton className="h-8" /> : error ? <p role="alert" className="text-xs text-destructive">{error}</p>
        : target <= 0 ? <p role="status" className="text-xs">No target set</p> : (
        <>
          <div className="flex items-baseline justify-between gap-1 tabular-nums">
            <p className="truncate text-xs text-muted-foreground" title={formatValue(value) + " of " + formatValue(target)}>
              <strong className="text-base text-foreground">{formatValue(value)}</strong> / {formatValue(target)}
            </p>
            <span className="text-xs font-medium">{percent}%</span>
          </div>
          <div role="progressbar" aria-label={title} aria-valuenow={Math.max(0, Math.min(100, percent))}
            aria-valuetext={formatValue(value) + " of " + formatValue(target)} className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full" style={{ width: Math.max(0, Math.min(100, percent)) + "%", background: chartColor(0) }} />
          </div>
        </>
      )}
    </Card>
  );
}
`);

export default writeTargetCard;
