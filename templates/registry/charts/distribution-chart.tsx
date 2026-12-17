import { registrySource } from "../source";

export const writeDistributionChart = registrySource(`
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { chartColor } from "../lib/chart-theme";
import { formatShare, formatValue } from "../lib/format";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { PieChart, type PieSlice } from "./pie-chart";

export interface Segment extends PieSlice {
  detail?: string;
}

export function ShareStrip({ items, label }: { items: Segment[]; label: string }) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  return (
    <figure aria-label={label} className="m-0 space-y-2">
      <div className="flex h-7 overflow-hidden rounded-md bg-muted">
        {items.map((item, index) => (
          <span key={item.label} className="min-w-0 overflow-hidden" title={item.label + " · " + formatShare(item.value, total)}
            style={{ width: total ? item.value / total * 100 + "%" : 0, background: item.color ?? chartColor(index) }} />
        ))}
      </div>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {items.map((item, index) => (
          <span key={item.label} className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-sm" style={{ background: item.color ?? chartColor(index) }} />
            {item.label} <b>{formatShare(item.value, total)}</b>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

export interface DistributionChartCardProps extends DashboardCardState {
  title: string;
  description?: string;
  groups: { label: string; items: Segment[] }[];
  donut?: boolean;
  className?: string;
}

function Distribution({ items, label, donut }: { items: Segment[]; label: string; donut?: boolean }) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  return (
    <div className="space-y-4">
      {donut ? <PieChart data={items} variant="donut" height={160} showLegend={false} ariaLabel={label} /> : <ShareStrip items={items} label={label} />}
      <table className="w-full text-left text-sm tabular-nums" aria-label={label}>
        <thead className="text-xs text-muted-foreground">
          <tr><th>{label}</th><th className="text-right">Value</th><th className="text-right">Share</th></tr>
        </thead>
        <tbody>
          {items.map((item, i) => (
            <tr key={item.label} className="border-t border-border">
              <th scope="row" className="py-2 font-medium">
                <span className="mr-2 inline-block size-2 rounded-sm" style={{ background: item.color ?? chartColor(i) }} />
                {item.label}
              </th>
              <td className="text-right">{item.detail ?? formatValue(item.value)}</td>
              <td className="text-right text-muted-foreground">{formatShare(item.value, total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DistributionChartCard({ groups, donut, loading, ...card }: DistributionChartCardProps) {
  return (
    <DashboardCard {...card} loading={loading} empty={card.empty ?? !groups.some(group => group.items.length)}>
      {groups.length > 1 ? (
        <Tabs defaultValue={groups[0].label}>
          <TabsList>{groups.map(group => <TabsTrigger key={group.label} value={group.label}>{group.label}</TabsTrigger>)}</TabsList>
          {groups.map(group => (
            <TabsContent key={group.label} value={group.label}><Distribution {...group} donut={donut} /></TabsContent>
          ))}
        </Tabs>
      ) : groups[0] ? <Distribution {...groups[0]} donut={donut} /> : null}
    </DashboardCard>
  );
}
`);

export default writeDistributionChart;
