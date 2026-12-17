import { registrySource } from "../source";

export const writeMiniGauge = registrySource(`
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ProgressRing } from "../charts/progress-chart";

export interface MiniGaugeProps {
  title: string;
  percent: number;
  loading?: boolean;
  error?: string;
  className?: string;
}

export function MiniGauge({ title, percent, loading, error, className }: MiniGaugeProps) {
  return (
    <Card className={cn("flex h-full min-h-0 flex-col items-center justify-center gap-1 overflow-hidden px-1", className)} aria-busy={loading || undefined}>
      <p className="w-full truncate text-center text-xs font-medium text-muted-foreground" title={title}>{title}</p>
      {loading ? <Skeleton className="size-14 rounded-full" /> : error ? <p role="alert" className="text-xs text-destructive">{error}</p>
        : <ProgressRing label={title} percent={percent} compact />}
    </Card>
  );
}
`);

export default writeMiniGauge;
