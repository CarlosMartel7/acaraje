import { registrySource } from "../source";

export const writeSummaryReportBlock = registrySource(`
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AreaChart } from "../charts/area-chart";
import { BarChart } from "../charts/bar-chart";
import type { ChartRow, ChartSeries } from "../charts/cartesian";
import { LineChart } from "../charts/line-chart";
import { chartColor } from "../lib/chart-theme";
import { formatValue } from "../lib/format";
import { ChangeIndicator } from "../shared/change-indicator";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { InitialsAvatar } from "../shared/item-list";
import { ProgressRing } from "../charts/progress-chart";
import type { OverviewMetric } from "./metric-strip";

interface ReportRow extends OverviewMetric {
  detail?: string;
}

export interface SummaryReportBlockProps extends DashboardCardState {
  title: string;
  description?: string;
  headline: OverviewMetric;
  groups: { label: string; rows: ReportRow[] }[];
  layout: "weekly" | "completion" | "conversion" | "balance" | "portfolio" | "profile";
  data?: ChartRow[];
  series?: ChartSeries[];
  percent?: number;
  profile?: { name: string; role: string; note: string };
  className?: string;
}

function Rows({ rows }: { rows: ReportRow[] }) {
  return (
    <dl className="divide-y divide-border">
      {rows.map((row, index) => (
        <div key={row.label} className="flex items-center gap-3 py-2">
          <dt className="min-w-0 flex-1 border-l-2 pl-2 text-sm font-medium" style={{ borderColor: chartColor(index) }}>
            {row.label}
            {row.detail ? <span className="block truncate text-xs font-normal text-muted-foreground">{row.detail}</span> : null}
          </dt>
          <dd className="flex flex-wrap items-center justify-end gap-2 text-sm tabular-nums">
            {formatValue(row.value)}
            {row.change !== undefined ? <ChangeIndicator change={row.change} invert={row.invertChange} /> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function WeeklyBars({ data, field }: { data: ChartRow[]; field: string }) {
  const peak = Math.max(1, ...data.map(row => Number(row[field])));
  return (
    <ol className="flex min-h-32 flex-1 gap-2" aria-label="Daily totals">
      {data.map(row => (
        <li key={row.label} className="flex min-w-0 flex-1 flex-col gap-1 text-center" title={row.label + " · " + row[field]}>
          <div className="flex min-h-0 flex-1 items-end">
            <span className="w-full rounded-md bg-muted" style={{
              height: Math.max(0, Number(row[field]) / peak * 100) + "%",
              backgroundColor: Number(row[field]) === peak ? chartColor(0) : "hsl(var(--muted-foreground) / 0.35)",
            }} />
          </div>
          <span className="truncate text-xs text-muted-foreground">{row.label}<span className="sr-only"> {row[field]}</span></span>
        </li>
      ))}
    </ol>
  );
}

export function SummaryReportBlock({
  layout, headline, groups, data = [], series = [], profile, percent, ...card
}: SummaryReportBlockProps) {
  const chart = { data, series, ariaLabel: card.title, showLegend: false };
  const rows = groups.length > 1 ? (
    <Tabs defaultValue={groups[0].label}>
      <TabsList>{groups.map(group => <TabsTrigger key={group.label} value={group.label}>{group.label}</TabsTrigger>)}</TabsList>
      {groups.map(group => <TabsContent key={group.label} value={group.label}><Rows rows={group.rows} /></TabsContent>)}
    </Tabs>
  ) : <Rows rows={groups[0]?.rows ?? []} />;
  return (
    <DashboardCard {...card} contentClassName="gap-3" empty={card.empty ?? (!groups.length && !data.length && !profile)}>
      {profile ? (
        <div className="flex items-center gap-3 rounded-lg border border-border p-3">
          <InitialsAvatar name={profile.name} />
          <div><p className="text-xs text-muted-foreground">{profile.role}</p><strong>{profile.name}</strong></div>
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        <div className="shrink-0">
          <span className="text-xs text-muted-foreground">{headline.label}</span>
          <p className="text-2xl font-semibold tabular-nums">{formatValue(headline.value)}</p>
          {headline.change !== undefined ? <ChangeIndicator change={headline.change} label={headline.changeLabel} /> : null}
        </div>
        {layout === "conversion" ? <div className="min-w-0 flex-1"><LineChart {...chart} sparkline height={68} /></div> : null}
        {layout === "completion" && percent !== undefined ? <ProgressRing percent={percent} label="Complete" /> : null}
      </div>
      {layout === "portfolio" ? <AreaChart {...chart} height={144} /> : null}
      {layout === "balance" ? (
        <div className="min-h-40 flex-1"><BarChart {...chart} stacked diverging showGrid={false} /></div>
      ) : null}
      {rows}
      {layout === "weekly" && series.length > 0 ? <WeeklyBars data={data} field={series[0].key} /> : null}
      {profile ? <p className="rounded-lg bg-muted p-3 text-xs">{profile.note}</p> : null}
    </DashboardCard>
  );
}
`);

export default writeSummaryReportBlock;
