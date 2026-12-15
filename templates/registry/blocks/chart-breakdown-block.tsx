import { registrySource } from "../source";

// Chart and Breakdown: one set of items as a chart beside the list of their values and shares.
// As a funnel, the items are conversion stages, and the funnel's own rows are the breakdown.
export const writeChartBreakdownBlock = registrySource(`
import { chartColor } from "../lib/chart-theme";
import { formatShare, formatValue } from "../lib/format";
import { BarChart } from "../charts/bar-chart";
import { FunnelChart } from "../charts/funnel-chart";
import { PieChart } from "../charts/pie-chart";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { ItemList, ListItem } from "../shared/item-list";

export type BreakdownChartKind = "donut" | "bar" | "funnel";

export interface BreakdownItem {
  label: string;
  value: number;
}

export interface ChartBreakdownBlockProps extends DashboardCardState {
  title: string;
  description?: string;
  items: BreakdownItem[];
  /** "donut": parts of a whole; "bar": a ranking; "funnel": conversion stages. */
  chart?: BreakdownChartKind;
  /** Names the value, e.g. "Students"; shown in the donut's center and the bar's tooltip. */
  valueLabel?: string;
  className?: string;
}

export function ChartBreakdownBlock({
  title,
  description,
  items,
  chart = "donut",
  valueLabel = "Total",
  className,
  empty,
  ...state
}: ChartBreakdownBlockProps) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  // The list follows the chart's order: the donut's slice order, or the ranking's.
  const listed = chart === "bar" ? [...items].sort((a, b) => b.value - a.value) : items;
  return (
    <DashboardCard title={title} description={description} className={className} empty={empty ?? items.length === 0} {...state}>
      {chart === "funnel" ? (
        <FunnelChart stages={items} ariaLabel={title} />
      ) : (
        <div className="grid min-h-0 flex-1 gap-4 sm:grid-cols-2">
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
    </DashboardCard>
  );
}
`);

export default writeChartBreakdownBlock;
