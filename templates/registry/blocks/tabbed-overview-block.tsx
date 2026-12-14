import { registrySource } from "../source";

// Tabbed Overview: tabs that each show a different kind of content (a chart, metrics or a list)
// about the same subject, in the space of one block.
export const writeTabbedOverviewBlock = registrySource(`
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ActivityFeed, type ActivityItem } from "../cards/activity-feed";
import type { ChartRow, ChartSeries } from "../charts/cartesian";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { MetricStrip, type OverviewMetric } from "./metric-strip";
import { SeriesChart, type SeriesChartKind } from "./series-chart";

export type OverviewTab =
  | { label: string; type: "chart"; chart: SeriesChartKind; data: ChartRow[]; series: ChartSeries[] }
  | { label: string; type: "metrics"; metrics: OverviewMetric[] }
  | { label: string; type: "list"; items: ActivityItem[] };

export interface TabbedOverviewBlockProps extends DashboardCardState {
  title: string;
  description?: string;
  /** The first tab is shown first. */
  tabs: OverviewTab[];
  className?: string;
}

const tabValue = (index: number) => "tab-" + index;

export function TabbedOverviewBlock({ title, description, tabs, className, empty, ...state }: TabbedOverviewBlockProps) {
  return (
    <DashboardCard title={title} description={description} className={className} empty={empty ?? tabs.length === 0} {...state}>
      <Tabs defaultValue={tabValue(0)} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="self-start">
          {tabs.map((tab, index) => (
            <TabsTrigger key={tab.label} value={tabValue(index)}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((tab, index) => (
          <TabsContent key={tab.label} value={tabValue(index)} className="mt-3 min-h-0 flex-1 overflow-y-auto">
            <TabBody tab={tab} title={title} />
          </TabsContent>
        ))}
      </Tabs>
    </DashboardCard>
  );
}

function TabBody({ tab, title }: { tab: OverviewTab; title: string }) {
  if (tab.type === "chart") {
    return (
      <div className="h-full min-h-40">
        <SeriesChart kind={tab.chart} data={tab.data} series={tab.series} ariaLabel={title + ": " + tab.label} />
      </div>
    );
  }
  if (tab.type === "metrics") return <MetricStrip metrics={tab.metrics} />;
  return <ActivityFeed items={tab.items} ariaLabel={title + ": " + tab.label} />;
}
`);

export default writeTabbedOverviewBlock;
