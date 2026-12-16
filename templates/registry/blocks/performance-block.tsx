import { registrySource } from "../source";

export const writePerformanceBlock = registrySource(`
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BarChart } from "../charts/bar-chart";
import type { ChartRow, ChartSeries } from "../charts/cartesian";
import { LineChart } from "../charts/line-chart";
import { chartColor } from "../lib/chart-theme";
import { formatValue } from "../lib/format";
import { ChangeIndicator } from "../shared/change-indicator";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { InitialsAvatar } from "../shared/item-list";
import { MetricStrip, type OverviewMetric } from "./metric-strip";
import { ProgressRing } from "../charts/progress-chart";

interface ReportPeriod {
  label: string;
  data: ChartRow[];
  metrics: OverviewMetric[];
  headline?: OverviewMetric;
}

export interface PerformanceBlockProps extends DashboardCardState {
  title: string;
  description?: string;
  layout: "periods" | "snapshot" | "status" | "goal" | "growth";
  periods: ReportPeriod[];
  series: ChartSeries[];
  goal?: { label: string; percent: number };
  indicators?: { label: string; percent: number }[];
  owner?: { name: string; detail: string };
  status?: string;
  className?: string;
}

type BodyProps = Pick<PerformanceBlockProps, "layout" | "series" | "goal" | "indicators" | "owner"> & ReportPeriod;

function ReportBody({ data, metrics, headline, label, series, layout, goal, indicators, owner }: BodyProps) {
  const chart = { data, series, ariaLabel: label };
  if (layout === "status") return <BarChart {...chart} stacked height={220} />;
  if (layout === "periods") {
    return (
      <div className="space-y-3">
        {headline ? (
          <div className="flex items-center gap-3">
            <strong className="text-2xl">{formatValue(headline.value)}</strong>
            {headline.change !== undefined ? <ChangeIndicator change={headline.change} label={headline.label} /> : null}
          </div>
        ) : null}
        <LineChart {...chart} height={184} />
        <MetricStrip metrics={metrics} className="lg:grid-cols-3" />
      </div>
    );
  }
  if (layout === "snapshot") {
    return (
      <div className="grid flex-1 items-center gap-4 sm:grid-cols-3">
        <div className="min-h-48 self-stretch sm:col-span-2"><LineChart {...chart} showLegend={false} /></div>
        <dl className="space-y-4">
          {metrics.map((metric, index) => (
            <div key={metric.label} className="border-l-2 pl-3" style={{ borderColor: series[index]?.color ?? chartColor(index) }}>
              <dt className="text-xs text-muted-foreground">{metric.label}</dt>
              <dd className="flex flex-wrap items-center justify-between gap-1 font-semibold">
                {formatValue(metric.value)}
                {metric.change !== undefined ? <ChangeIndicator change={metric.change} /> : null}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }
  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="grid flex-1 items-center gap-4 sm:grid-cols-3">
        <div className={layout === "growth" ? "min-h-56 min-w-0 self-stretch sm:col-span-2" : "min-w-0 space-y-3 sm:col-span-2"}>
          {owner ? (
            <div className="flex items-center gap-3">
              <InitialsAvatar name={owner.name} />
              <div><b>{owner.name}</b><p className="text-xs text-muted-foreground">{owner.detail}</p></div>
            </div>
          ) : null}
          {layout === "growth" ? <BarChart {...chart} stacked diverging /> : <MetricStrip metrics={metrics} className="sm:grid-cols-2 lg:grid-cols-2" />}
        </div>
        <div className="flex flex-col justify-center gap-5 self-stretch rounded-xl border border-border p-3">
          {goal ? <ProgressRing {...goal} gauge={layout === "growth"} /> : null}
          {layout === "growth" ? <MetricStrip metrics={metrics} /> : null}
        </div>
      </div>
      {indicators?.length ? (
        <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
          {indicators.map((item, index) => (
            <div key={item.label} className="space-y-2">
              <p className="flex justify-between text-sm">{item.label}<b>{item.percent}%</b></p>
              <div className="flex gap-1" aria-hidden="true">
                {Array.from({ length: 20 }, (_, i) => (
                  <span key={i} className="h-5 flex-1 rounded-sm bg-muted" style={{ backgroundColor: i < Math.round(item.percent / 5) ? chartColor(index) : undefined }} />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function PerformanceBlock({ periods, layout, series, goal, indicators, owner, status, ...card }: PerformanceBlockProps) {
  const common = { series, layout, goal, indicators, owner };
  const first = periods[0];
  const content = periods.length > 1 ? (
    <Tabs defaultValue={first.label}>
      <TabsList>{periods.map(period => <TabsTrigger key={period.label} value={period.label}>{period.label}</TabsTrigger>)}</TabsList>
      {periods.map(period => (
        <TabsContent key={period.label} value={period.label}><ReportBody {...period} {...common} /></TabsContent>
      ))}
    </Tabs>
  ) : first ? <ReportBody {...first} {...common} /> : null;
  return (
    <DashboardCard {...card} contentClassName="gap-4" empty={card.empty ?? !first}>
      {layout === "status" && first ? (
        <>
          <MetricStrip metrics={first.metrics} />
          <details open className="rounded-lg border border-border p-3">
            <summary className="cursor-pointer text-sm font-medium">{status} · View details</summary>
            <div className="mt-3">{content}</div>
          </details>
        </>
      ) : content}
    </DashboardCard>
  );
}
`);

export default writePerformanceBlock;
