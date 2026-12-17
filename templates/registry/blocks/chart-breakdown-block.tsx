import { registrySource } from "../source";

// Link the distribution or funnel to headline metrics, pending work and recent changes.
export const writeChartBreakdownBlock = registrySource(`
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ShareStrip } from "../charts/distribution-chart";
import { chartColor } from "../lib/chart-theme";
import { formatShare, formatValue } from "../lib/format";
import { BarChart } from "../charts/bar-chart";
import { FunnelChart } from "../charts/funnel-chart";
import { PieChart } from "../charts/pie-chart";
import { MetricStrip, type OverviewMetric } from "./metric-strip";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { ItemList, ListItem } from "../shared/item-list";

export type BreakdownChartKind = "donut" | "bar" | "funnel" | "strip";

export interface BreakdownItem {
  label: string;
  value: number;
}

export interface ChartBreakdownBlockProps extends DashboardCardState {
  title: string;
  description?: string;
  metrics?: OverviewMetric[];
  items: BreakdownItem[];
  notice?: string;
  guide?: { label: string; description: string }[];
  contact?: { name: string; email: string; role: string };
  recordsTitle?: string;
  records?: { id: string; date: string; description: string; category: string; change: number }[];
  /** "donut": parts of a whole; "bar": a ranking; "funnel": conversion stages. */
  chart?: BreakdownChartKind;
  /** Names the value, e.g. "Students"; shown in the donut's center and the bar's tooltip. */
  valueLabel?: string;
  className?: string;
}

export function ChartBreakdownBlock({
  title,
  description,
  metrics,
  items,
  notice,
  contact,
  guide,
  recordsTitle = "Recent changes",
  records = [],
  chart = "donut",
  valueLabel = "Total",
  className,
  empty,
  ...state
}: ChartBreakdownBlockProps) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const first = items[0]?.value ?? 0;
  const last = items[items.length - 1]?.value ?? 0;
  const summary = chart === "funnel"
    ? [
        { label: "Started", value: first },
        { label: "Completed", value: last },
        { label: "Conversion", value: first ? formatShare(last, first) : "—" },
      ]
    : [
        { label: valueLabel, value: total },
        { label: "Categories", value: items.length },
        { label: "Largest share", value: total ? formatShare(Math.max(...items.map(item => item.value)), total) : "—" },
      ];
  // The list follows the chart's order: the donut's slice order, or the ranking's.
  const listed = chart === "bar" ? [...items].sort((a, b) => b.value - a.value) : items;
  return (
    <DashboardCard title={title} description={description} className={className} contentClassName="gap-4" empty={empty ?? (items.length === 0 && !metrics?.length && !records.length && !notice)} {...state}>
      {metrics?.length || items.length ? <MetricStrip metrics={metrics?.length ? metrics : summary} /> : null}
      {items.length === 0 ? null : chart === "strip" ? (
        <Tabs defaultValue="summary">
          {guide?.length ? (
            <TabsList>
              <TabsTrigger value="summary">Summary</TabsTrigger>
              <TabsTrigger value="guide">Program guide</TabsTrigger>
            </TabsList>
          ) : null}
          <TabsContent value="summary">
            <div className="grid items-center gap-4 sm:grid-cols-3">
              <div className="space-y-3 sm:col-span-2">
                <p className="text-xs text-muted-foreground">{valueLabel}</p>
                <strong className="text-3xl tabular-nums">{formatValue(total)}</strong>
                <ShareStrip items={items} label={title} />
              </div>
              {contact ? (
                <address className="space-y-2 rounded-lg border border-border p-3 text-sm not-italic">
                  <p className="text-xs text-muted-foreground">{contact.role}</p>
                  <strong>{contact.name}</strong>
                  <a href={"mailto:" + contact.email} className="block break-all text-xs text-primary">{contact.email}</a>
                </address>
              ) : null}
            </div>
          </TabsContent>
          {guide?.length ? (
            <TabsContent value="guide">
              <dl className="divide-y divide-border">
                {guide.map(entry => (
                  <div key={entry.label} className="flex gap-4 py-2 text-sm">
                    <dt className="font-medium">{entry.label}</dt>
                    <dd className="text-muted-foreground">{entry.description}</dd>
                  </div>
                ))}
              </dl>
            </TabsContent>
          ) : null}
        </Tabs>
      ) : chart === "funnel" ? (
        <FunnelChart className="shrink-0" stages={items} ariaLabel={title} />
      ) : (
        <div className="grid min-h-52 flex-1 gap-4 sm:grid-cols-2">
          <div className="min-h-40">
            {chart === "donut" ? (
              <PieChart data={items} variant="donut" totalLabel={valueLabel} showLegend={false} ariaLabel={title} />
            ) : (
              <BarChart
                data={items.map((item) => ({ label: item.label, value: item.value }))}
                series={[{ key: "value", label: valueLabel }]}
                orientation="horizontal"
                sort="descending"
                ariaLabel={title}
              />
            )}
          </div>
          <ItemList label={title + " breakdown"} className="min-h-0 overflow-y-auto">
            {listed.map((item, index) => (
              <ListItem
                key={item.label}
                leading={
                  chart === "donut" ? (
                    <span aria-hidden="true" className="block size-2.5 rounded-full" style={{ background: chartColor(index) }} />
                  ) : undefined
                }
                title={item.label}
                meta={formatValue(item.value) + " · " + formatShare(item.value, total)}
              />
            ))}
          </ItemList>
        </div>
      )}
      {notice ? <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">{notice}</p> : null}
      {records.length > 0 ? (
        <section className="shrink-0 space-y-2" aria-label={recordsTitle}>
          <h3 className="text-sm font-semibold">{recordsTitle}</h3>
          <div className="max-h-48 overflow-auto rounded-lg border border-border">
            <table className="w-full whitespace-nowrap text-left text-sm" aria-label={recordsTitle}>
              <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Date</th>
                  <th scope="col" className="px-3 py-2 font-medium">Description</th>
                  <th scope="col" className="px-3 py-2 font-medium">Category</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Change</th>
                </tr>
              </thead>
              <tbody>
                {records.map(record => (
                  <tr key={record.id} className="border-t border-border">
                    <td className="px-3 py-2 text-muted-foreground">{record.date}</td>
                    <th scope="row" className="px-3 py-2 font-medium">{record.description}</th>
                    <td className="px-3 py-2">{record.category}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{record.change > 0 ? "+" : ""}{formatValue(record.change)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </DashboardCard>
  );
}
`);

export default writeChartBreakdownBlock;
