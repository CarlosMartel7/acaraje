import { registrySource } from "../source";

// Chart and Table: the chart of a few series above the table of the same rows, so exact values
// sit next to the shape. The table scrolls inside the block, with its header kept in view.
export const writeChartTableBlock = registrySource(`
import type { ChartRow, ChartSeries } from "../charts/cartesian";
import { chartColor } from "../lib/chart-theme";
import { formatValue } from "../lib/format";
import { MetricStrip, type OverviewMetric } from "./metric-strip";
import { DashboardCard, type DashboardCardState } from "../shared/dashboard-card";
import { SeriesChart, type SeriesChartKind } from "./series-chart";

export interface ChartTableBlockProps extends DashboardCardState {
  title: string;
  description?: string;
  metrics?: OverviewMetric[];
  data: ChartRow[];
  series: ChartSeries[];
  chart?: SeriesChartKind;
  /** Heads the label column, e.g. "Grade". */
  labelHeader?: string;
  /** A separate row per chart series, with additional measures keyed by series name. */
  summary?: { columns: ChartSeries[]; rows: ChartRow[] };
  className?: string;
}

function seriesColorForRow(series: ChartSeries[], label: string) {
  const index = series.findIndex(s => s.label === label);
  return index < 0 ? undefined : series[index].color ?? chartColor(index);
}

export function ChartTableBlock({
  title,
  description,
  metrics,
  data,
  series,
  chart = "bar",
  labelHeader = "Entry",
  summary,
  className,
  empty,
  ...state
}: ChartTableBlockProps) {
  const columns = summary?.columns ?? series;
  const rows = summary?.rows ?? data;
  return (
    <DashboardCard title={title} description={description} className={className} contentClassName="gap-4" empty={empty ?? (data.length === 0 && !metrics?.length)} {...state}>
      {metrics?.length ? <MetricStrip metrics={metrics} /> : null}
      <div className="min-h-32 flex-1">
        <SeriesChart kind={chart} data={data} series={series} ariaLabel={title} />
      </div>
      <div className="max-h-[50%] min-h-0 overflow-auto rounded-lg border border-border">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">{title}</caption>
          <thead className="sticky top-0 bg-card">
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {labelHeader}
              </th>
              {columns.map((s) => (
                <th key={s.key} scope="col" className="px-3 py-2 text-right font-medium">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium text-foreground">
                  {summary ? <span className="mr-2 inline-block size-2 rounded-full" style={{ background: seriesColorForRow(series, row.label) }} /> : null}
                  {row.label}
                </th>
                {columns.map((s) => (
                  <td key={s.key} className="px-3 py-2 text-right tabular-nums text-foreground">
                    {row[s.key] === undefined ? "—" : formatValue(row[s.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </DashboardCard>
  );
}
`);

export default writeChartTableBlock;
