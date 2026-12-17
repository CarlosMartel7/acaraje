import { registrySource } from "../source";

export const writeProgressChart = registrySource(`
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { formatValue } from "../lib/format";
import { chartColor } from "../lib/chart-theme";

export function ProgressRing({ percent, label, gauge, compact }: { percent: number; label: string; gauge?: boolean; compact?: boolean }) {
  const value = Math.min(100, Math.max(0, percent));
  return (
    <div className={compact ? "relative size-14 max-w-full" : "relative mx-auto size-28 shrink-0"} role="img" aria-label={label + " " + percent + "%"}>
      {gauge ? (
        <svg viewBox="0 0 100 100" aria-hidden="true" className="size-full" strokeWidth={2.7}>
          {Array.from({ length: 36 }, (_, i) => (
            <line key={i} x1={50} x2={50} y1={2} y2={14} transform={"rotate(" + (i * 270 / 35 - 135) + " 50 50)"}
              stroke={i < Math.round(value * 0.36) ? chartColor(0) : "hsl(var(--muted))"} />
          ))}
        </svg>
      ) : (
        <svg viewBox="0 0 100 100" aria-hidden="true" className="size-full -rotate-90 fill-none" strokeWidth={9}>
          <circle cx={50} cy={50} r={43} stroke="hsl(var(--muted))" />
          <circle cx={50} cy={50} r={43} pathLength={100} strokeDasharray={value + " 100"} strokeLinecap="round" stroke={chartColor(0)} />
        </svg>
      )}
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <b className={compact ? "text-xs" : "text-lg"}>{percent}%</b>
        {!compact ? <span className="max-w-20 truncate text-xs text-muted-foreground">{label}</span> : null}
      </div>
    </div>
  );
}

export interface ProgressChartCardProps extends DashboardCardState {
  title: string;
  description?: string;
  value: number;
  target: number;
  gauge?: boolean;
  className?: string;
}

export function ProgressChartCard({ value, target, gauge, loading, ...card }: ProgressChartCardProps) {
  const percent = target > 0 ? Math.round(value / target * 100) : 0;
  return (
    <DashboardCard {...card} loading={loading} empty={card.empty ?? target <= 0}>
      <div className="my-auto space-y-2 text-center">
        <ProgressRing label="Complete" percent={percent} gauge={gauge} />
        <p className="text-sm tabular-nums">{formatValue(value)} of {formatValue(target)}</p>
        <p className="text-xs text-muted-foreground">
          {value > target ? formatValue(value - target) + " above target" : formatValue(target - value) + " remaining"}
        </p>
      </div>
    </DashboardCard>
  );
}
`);

export default writeProgressChart;
