import writeChartTheme from "../../templates/registry/lib/chart-theme";
import writeFormat from "../../templates/registry/lib/format";
import writeDashboardCard from "../../templates/registry/shared/dashboard-card";
import writeChangeIndicator from "../../templates/registry/shared/change-indicator";
import writeCartesian from "../../templates/registry/charts/cartesian";
import writeLineChart from "../../templates/registry/charts/line-chart";
import writeAreaChart from "../../templates/registry/charts/area-chart";
import writeComparisonChart from "../../templates/registry/charts/comparison-chart";
import writeBarChart from "../../templates/registry/charts/bar-chart";
import writeScatterChart from "../../templates/registry/charts/scatter-chart";
import writePieChart from "../../templates/registry/charts/pie-chart";
import writeFunnelChart from "../../templates/registry/charts/funnel-chart";
import writeTreemapChart from "../../templates/registry/charts/treemap-chart";
import writeCalendarHeatmap from "../../templates/registry/charts/calendar-heatmap";
import writeRadarChart from "../../templates/registry/charts/radar-chart";
import writeMetricCard from "../../templates/registry/cards/metric-card";
import writeTrendCard from "../../templates/registry/cards/trend-card";
import writeItemList from "../../templates/registry/shared/item-list";
import writeActivityFeed from "../../templates/registry/cards/activity-feed";
import writeProfileCard from "../../templates/registry/cards/profile-card";
import writeSeriesChart from "../../templates/registry/blocks/series-chart";
import writeMetricStrip from "../../templates/registry/blocks/metric-strip";
import writeMetricsTrendBlock from "../../templates/registry/blocks/metrics-trend-block";
import writeChartBreakdownBlock from "../../templates/registry/blocks/chart-breakdown-block";
import writeChartActivityBlock from "../../templates/registry/blocks/chart-activity-block";
import writeChartTableBlock from "../../templates/registry/blocks/chart-table-block";
import writeTabbedOverviewBlock from "../../templates/registry/blocks/tabbed-overview-block";
import { CatalogEntry, EntryProvenance, JsonObject, PieceField } from "./contract";

// The bundled Registry entries. Starter titles are English and school-themed; sample data is
// generic (Entry 1, Series 1, …) so a Whiteboard composes without real records.

const SHADCN_STUDIO = "https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-";

function original(...references: string[]): EntryProvenance {
  return { origin: "original", license: "MIT", references };
}

const TITLE: PieceField = { prop: "title", label: "Title" };
const DESCRIPTION: PieceField = { prop: "description", label: "Description", multiline: true };

const BASE_PROJECT_FILES = ["lib/utils.ts", "components/ui/card.tsx"];
const RECHARTS = { recharts: "^3.11.3", "react-is": "^19.0.0" };

const SERIES_SAMPLE: JsonObject = {
  data: [
    { label: "Entry 1", series1: 420 },
    { label: "Entry 2", series1: 468 },
    { label: "Entry 3", series1: 455 },
    { label: "Entry 4", series1: 512 },
    { label: "Entry 5", series1: 540 },
    { label: "Entry 6", series1: 586 },
  ],
  series: [{ key: "series1", label: "Series 1" }],
};

/** Generic rows: Entry 1…N, with one value per series from each series' list. */
function seriesRows(values: Record<string, number[]>): JsonObject[] {
  const length = Math.max(...Object.values(values).map((list) => list.length));
  return Array.from({ length }, (_, index) => {
    const row: JsonObject = { label: `Entry ${index + 1}` };
    for (const [key, list] of Object.entries(values)) row[key] = list[index];
    return row;
  });
}

/** Series 1…N for the keys series1…seriesN. */
function seriesList(count: number): JsonObject[] {
  return Array.from({ length: count }, (_, index) => ({ key: `series${index + 1}`, label: `Series ${index + 1}` }));
}

const THREE_SERIES: JsonObject = {
  data: seriesRows({
    series1: [180, 196, 204, 221, 236, 250],
    series2: [140, 151, 149, 166, 172, 188],
    series3: [100, 108, 117, 125, 132, 148],
  }),
  series: seriesList(3),
};

export const dashboardFoundation: CatalogEntry = {
  id: "dashboard-foundation",
  title: "Dashboard foundation",
  description: "The card frame, change indicator, number formatting and chart colors every dashboard piece shares.",
  files: [
    { path: "lib/chart-theme.ts", write: writeChartTheme },
    { path: "lib/format.ts", write: writeFormat },
    { path: "shared/dashboard-card.tsx", write: writeDashboardCard },
    { path: "shared/change-indicator.tsx", write: writeChangeIndicator },
  ],
  registryDependencies: [],
  dependencies: {},
  compatibility: { projectFiles: [...BASE_PROJECT_FILES, "components/ui/skeleton.tsx"] },
  ownership: "project",
  example: `import { DashboardCard } from "@/components/acaraje/shared/dashboard-card";

export function Example() {
  return (
    <DashboardCard title="Recent Activity" description="Last 7 days" loading={false}>
      <p>Any content</p>
    </DashboardCard>
  );
}
`,
  provenance: original(),
};

export const cartesianFoundation: CatalogEntry = {
  id: "cartesian-foundation",
  title: "Cartesian chart foundation",
  description: "Row and series types, axes, tooltip, reference lines and the accessible value list shared by the line, area, bar and comparison charts.",
  files: [{ path: "charts/cartesian.tsx", write: writeCartesian }],
  registryDependencies: ["dashboard-foundation"],
  dependencies: RECHARTS,
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { ChartFrame, ChartValues } from "@/components/acaraje/charts/cartesian";

const data = [{ label: "Entry 1", series1: 4 }];
const series = [{ key: "series1", label: "Series 1" }];

export function Example() {
  return (
    <ChartFrame label="Custom chart" height={160} values={<ChartValues data={data} series={series} />}>
      <svg role="presentation" width="100%" height="100%" />
    </ChartFrame>
  );
}
`,
  provenance: original(),
};

export const lineChart: CatalogEntry = {
  id: "line-chart",
  title: "Line chart",
  description: "A responsive line chart for one or more series, usable alone or as a dashboard card.",
  files: [{ path: "charts/line-chart.tsx", write: writeLineChart }],
  registryDependencies: ["dashboard-foundation", "cartesian-foundation"],
  dependencies: RECHARTS,
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { LineChartCard } from "@/components/acaraje/charts/line-chart";

export function Example() {
  return (
    <LineChartCard
      title="Enrollment Over Time"
      data={[
        { label: "Entry 1", series1: 420 },
        { label: "Entry 2", series1: 468 },
      ]}
      series={[{ key: "series1", label: "Series 1" }]}
    />
  );
}
`,
  provenance: original(`${SHADCN_STUDIO}47`, `${SHADCN_STUDIO}25`),
  piece: {
    family: "charts",
    component: "LineChartCard",
    file: "charts/line-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Enrollment Over Time", description: "Students enrolled per period" },
    variants: [
      { id: "line", label: "Line", props: {} },
      { id: "multiple-series", label: "Multiple series", props: THREE_SERIES },
      {
        id: "highlighted-points",
        label: "Points and target",
        props: { highlightPoints: true, referenceLines: [{ value: 500, label: "Target" }] },
      },
    ],
    samples: SERIES_SAMPLE,
    size: { columns: 4, rows: 3 },
    minSize: { columns: 2, rows: 2 },
  },
};

export const areaChart: CatalogEntry = {
  id: "area-chart",
  title: "Area chart",
  description: "Filled areas for one or more series, overlapping or stacked into a total, with optional reference lines.",
  files: [{ path: "charts/area-chart.tsx", write: writeAreaChart }],
  registryDependencies: ["dashboard-foundation", "cartesian-foundation"],
  dependencies: RECHARTS,
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { AreaChartCard } from "@/components/acaraje/charts/area-chart";

export function Example() {
  return (
    <AreaChartCard
      title="Cumulative Enrollment"
      stacked
      data={[
        { label: "Entry 1", series1: 180, series2: 140 },
        { label: "Entry 2", series1: 196, series2: 151 },
      ]}
      series={[
        { key: "series1", label: "Series 1" },
        { key: "series2", label: "Series 2" },
      ]}
    />
  );
}
`,
  provenance: original(
    `${SHADCN_STUDIO}39`,
    `${SHADCN_STUDIO}40`,
    "https://echarts.apache.org/examples/en/editor.html?c=area-stack-gradient",
    "https://echarts.apache.org/examples/en/editor.html?c=area-simple",
  ),
  piece: {
    family: "charts",
    component: "AreaChartCard",
    file: "charts/area-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Cumulative Enrollment", description: "Students enrolled to date" },
    variants: [
      { id: "area", label: "Area", props: {} },
      { id: "stacked", label: "Stacked", props: { ...THREE_SERIES, stacked: true } },
    ],
    samples: {
      data: seriesRows({ series1: [120, 260, 410, 530, 690, 820, 940, 1080] }),
      series: seriesList(1),
    },
    size: { columns: 4, rows: 3 },
    minSize: { columns: 2, rows: 2 },
  },
};

export const comparisonChart: CatalogEntry = {
  id: "comparison-chart",
  title: "Side-by-side comparison",
  description: "One small chart per measure over the same categories, each on its own scale, instead of a second y axis.",
  files: [{ path: "charts/comparison-chart.tsx", write: writeComparisonChart }],
  registryDependencies: ["dashboard-foundation", "cartesian-foundation"],
  dependencies: RECHARTS,
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { ComparisonChartCard } from "@/components/acaraje/charts/comparison-chart";

export function Example() {
  return (
    <ComparisonChartCard
      title="Enrollment vs. Attendance"
      data={[
        { label: "Entry 1", series1: 420, series2: 92.5 },
        { label: "Entry 2", series1: 468, series2: 90.1 },
      ]}
      series={[
        { key: "series1", label: "Series 1" },
        { key: "series2", label: "Series 2" },
      ]}
    />
  );
}
`,
  provenance: original("https://echarts.apache.org/examples/en/editor.html?c=grid-multiple"),
  piece: {
    family: "charts",
    component: "ComparisonChartCard",
    file: "charts/comparison-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Enrollment vs. Attendance", description: "Each measure on its own scale" },
    variants: [{ id: "side-by-side", label: "Side by side", props: {} }],
    samples: {
      data: seriesRows({ series1: [420, 468, 455, 512, 540, 586], series2: [92.5, 90.1, 93.4, 91.8, 94.2, 95] }),
      series: seriesList(2),
    },
    size: { columns: 6, rows: 3 },
    minSize: { columns: 4, rows: 3 },
  },
};

export const barChart: CatalogEntry = {
  id: "bar-chart",
  title: "Bar chart",
  description: "Vertical or horizontal bars, a ranking, grouped or stacked series, and diverging bars around zero.",
  files: [{ path: "charts/bar-chart.tsx", write: writeBarChart }],
  registryDependencies: ["dashboard-foundation", "cartesian-foundation"],
  dependencies: RECHARTS,
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { BarChartCard } from "@/components/acaraje/charts/bar-chart";

export function Example() {
  return (
    <BarChartCard
      title="Attendance by Grade"
      orientation="horizontal"
      sort="descending"
      data={[
        { label: "Entry 1", series1: 92 },
        { label: "Entry 2", series1: 88 },
      ]}
      series={[{ key: "series1", label: "Series 1" }]}
    />
  );
}
`,
  provenance: original(`${SHADCN_STUDIO}63`, `${SHADCN_STUDIO}45`, `${SHADCN_STUDIO}61`, `${SHADCN_STUDIO}51`, `${SHADCN_STUDIO}06`),
  piece: {
    family: "charts",
    component: "BarChartCard",
    file: "charts/bar-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Attendance by Grade", description: "Average attendance per grade" },
    variants: [
      { id: "vertical", label: "Vertical", props: {} },
      { id: "horizontal-ranking", label: "Horizontal ranking", props: { orientation: "horizontal", sort: "descending" } },
      {
        id: "grouped",
        label: "Grouped",
        props: { data: seriesRows({ series1: [92, 88, 95, 84, 90], series2: [89, 91, 93, 86, 87] }), series: seriesList(2) },
      },
      { id: "stacked", label: "Stacked", props: { ...THREE_SERIES, stacked: true } },
      {
        id: "diverging",
        label: "Diverging",
        props: { data: seriesRows({ series1: [4.2, -1.8, 2.6, -3.1, 0.9, -0.6] }), series: seriesList(1), diverging: true },
      },
    ],
    samples: { data: seriesRows({ series1: [92, 88, 95, 84, 90] }), series: seriesList(1) },
    size: { columns: 4, rows: 3 },
    minSize: { columns: 2, rows: 3 },
  },
};

/** Generic scatter points: Entry n at (x, y), with a size for bubbles. */
function scatterPoints(points: [number, number, number][], first = 1): JsonObject[] {
  return points.map(([x, y, size], index) => ({ label: `Entry ${first + index}`, x, y, size }));
}

const SCATTER_GROUP_1 = scatterPoints([[2, 61, 12], [3.5, 68, 20], [5, 72, 16], [6, 79, 28], [7.5, 83, 22], [9, 88, 30]]);
const SCATTER_GROUP_2 = scatterPoints([[1.5, 55, 10], [3, 63, 14], [4, 66, 18], [5.5, 74, 12], [8, 80, 24]], 7);
const SCATTER_GROUP_3 = scatterPoints([[2.5, 70, 16], [4.5, 77, 26], [6.5, 85, 20], [8.5, 91, 32]], 12);

export const scatterChart: CatalogEntry = {
  id: "scatter-chart",
  title: "Scatter chart",
  description: "Points placed by two measures: one group, several groups in their own colors, or bubbles sized by a third measure.",
  files: [{ path: "charts/scatter-chart.tsx", write: writeScatterChart }],
  registryDependencies: ["dashboard-foundation", "cartesian-foundation"],
  dependencies: RECHARTS,
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { ScatterChartCard } from "@/components/acaraje/charts/scatter-chart";

export function Example() {
  return (
    <ScatterChartCard
      title="Study Time vs. Exam Score"
      xLabel="Study hours"
      yLabel="Exam score"
      groups={[{ label: "Series 1", points: [{ x: 2, y: 61 }, { x: 5, y: 72 }] }]}
    />
  );
}
`,
  provenance: original(
    `${SHADCN_STUDIO}59`,
    "https://echarts.apache.org/examples/en/editor.html?c=scatter-simple",
    "https://echarts.apache.org/examples/en/editor.html?c=scatter-clustering",
  ),
  piece: {
    family: "charts",
    component: "ScatterChartCard",
    file: "charts/scatter-chart.tsx",
    fields: [TITLE, DESCRIPTION, { prop: "xLabel", label: "X axis" }, { prop: "yLabel", label: "Y axis" }],
    defaults: { title: "Study Time vs. Exam Score", description: "One point per student", xLabel: "Study hours", yLabel: "Exam score" },
    variants: [
      { id: "scatter", label: "Scatter", props: {} },
      {
        id: "grouped",
        label: "Grouped",
        props: {
          groups: [
            { label: "Series 1", points: SCATTER_GROUP_1 },
            { label: "Series 2", points: SCATTER_GROUP_2 },
            { label: "Series 3", points: SCATTER_GROUP_3 },
          ],
        },
      },
      { id: "bubble", label: "Bubble", props: { bubble: true, sizeLabel: "Size" } },
    ],
    samples: { groups: [{ label: "Series 1", points: SCATTER_GROUP_1 }] },
    size: { columns: 4, rows: 3 },
    minSize: { columns: 3, rows: 3 },
  },
};

export const pieChart: CatalogEntry = {
  id: "pie-chart",
  title: "Pie chart",
  description: "Part-to-whole breakdown as a pie or a donut with its total in the center, with a value legend.",
  files: [{ path: "charts/pie-chart.tsx", write: writePieChart }],
  registryDependencies: ["dashboard-foundation"],
  dependencies: RECHARTS,
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { PieChartCard } from "@/components/acaraje/charts/pie-chart";

export function Example() {
  return (
    <PieChartCard
      title="Students by Subject"
      variant="donut"
      totalLabel="Students"
      data={[
        { label: "Entry 1", value: 48 },
        { label: "Entry 2", value: 32 },
      ]}
    />
  );
}
`,
  provenance: original(`${SHADCN_STUDIO}65`, `${SHADCN_STUDIO}42`),
  piece: {
    family: "charts",
    component: "PieChartCard",
    file: "charts/pie-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Students by Subject", description: "Current enrollment by subject" },
    variants: [
      { id: "pie", label: "Pie", props: { variant: "pie" } },
      { id: "donut", label: "Donut", props: { variant: "donut", totalLabel: "Total" } },
    ],
    samples: {
      data: [
        { label: "Entry 1", value: 48 },
        { label: "Entry 2", value: 32 },
        { label: "Entry 3", value: 20 },
        { label: "Entry 4", value: 14 },
      ],
    },
    size: { columns: 4, rows: 3 },
    minSize: { columns: 2, rows: 3 },
  },
};

export const funnelChart: CatalogEntry = {
  id: "funnel-chart",
  title: "Funnel chart",
  description: "Stages as bars sized by their share of the first stage, with values, shares and stage-to-stage conversion.",
  files: [{ path: "charts/funnel-chart.tsx", write: writeFunnelChart }],
  registryDependencies: ["dashboard-foundation"],
  dependencies: {},
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { FunnelChartCard } from "@/components/acaraje/charts/funnel-chart";

export function Example() {
  return (
    <FunnelChartCard
      title="Admissions Funnel"
      stages={[
        { label: "Stage 1", value: 1200 },
        { label: "Stage 2", value: 860 },
      ]}
    />
  );
}
`,
  provenance: original(`${SHADCN_STUDIO}58`),
  piece: {
    family: "charts",
    component: "FunnelChartCard",
    file: "charts/funnel-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Admissions Funnel", description: "Applicants through each admissions stage" },
    variants: [{ id: "stages", label: "Stages", props: {} }],
    samples: {
      stages: [1200, 860, 540, 320, 210].map((value, index) => ({ label: `Stage ${index + 1}`, value })),
    },
    size: { columns: 4, rows: 3 },
    minSize: { columns: 3, rows: 3 },
  },
};

export const treemapChart: CatalogEntry = {
  id: "treemap-chart",
  title: "Treemap",
  description: "Proportions by area: each item's tile is its share of the total, labelled where it fits.",
  files: [{ path: "charts/treemap-chart.tsx", write: writeTreemapChart }],
  registryDependencies: ["dashboard-foundation", "cartesian-foundation"],
  dependencies: RECHARTS,
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { TreemapChartCard } from "@/components/acaraje/charts/treemap-chart";

export function Example() {
  return (
    <TreemapChartCard
      title="Enrollment by Department"
      data={[
        { label: "Entry 1", value: 420 },
        { label: "Entry 2", value: 260 },
      ]}
    />
  );
}
`,
  provenance: original(`${SHADCN_STUDIO}60`),
  piece: {
    family: "charts",
    component: "TreemapChartCard",
    file: "charts/treemap-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Enrollment by Department", description: "Students per department" },
    variants: [{ id: "proportions", label: "Proportions", props: {} }],
    samples: {
      data: [420, 260, 180, 120, 70].map((value, index) => ({ label: `Entry ${index + 1}`, value })),
    },
    size: { columns: 4, rows: 3 },
    minSize: { columns: 3, rows: 2 },
  },
};

/** A full year of daily attendance, including weekend activity. */
function attendanceDays(year: number): JsonObject[] {
  const days: JsonObject[] = [];
  for (let time = Date.UTC(year, 0, 1); time < Date.UTC(year + 1, 0, 1); time += 86400000) {
    const date = new Date(time);
    const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
    days.push({ date: date.toISOString().slice(0, 10), value: 82 + ((days.length * 7) % 17) - (weekend ? 8 : 0) });
  }
  return days;
}

export const calendarHeatmap: CatalogEntry = {
  id: "calendar-heatmap",
  title: "Calendar heatmap",
  description: "Daily intensity on a week-by-weekday calendar, shaded in one hue from the lowest to the highest value.",
  files: [{ path: "charts/calendar-heatmap.tsx", write: writeCalendarHeatmap }],
  registryDependencies: ["dashboard-foundation"],
  dependencies: {},
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { CalendarHeatmapCard } from "@/components/acaraje/charts/calendar-heatmap";

export function Example() {
  return (
    <CalendarHeatmapCard
      title="Daily Attendance"
      valueLabel="Attendance"
      year={2026}
      days={[
        { date: "2026-01-05", value: 92 },
        { date: "2026-01-06", value: 88 },
      ]}
    />
  );
}
`,
  provenance: original(`${SHADCN_STUDIO}62`),
  piece: {
    family: "charts",
    component: "CalendarHeatmapCard",
    file: "charts/calendar-heatmap.tsx",
    fields: [TITLE, DESCRIPTION, { prop: "valueLabel", label: "Value label" }],
    defaults: { title: "Daily Attendance", description: "Students present per day in 2026", valueLabel: "Attendance" },
    variants: [
      { id: "full-year", label: "Full year", props: { year: 2026 } },
      { id: "school-days", label: "School days", props: { year: 2026, hideWeekends: true } },
    ],
    samples: { days: attendanceDays(2026) },
    size: { columns: 8, rows: 3 },
    minSize: { columns: 4, rows: 3 },
  },
};

export const radarChart: CatalogEntry = {
  id: "radar-chart",
  title: "Radar chart",
  description: "Series compared across the same categories, one axis per category.",
  files: [{ path: "charts/radar-chart.tsx", write: writeRadarChart }],
  registryDependencies: ["dashboard-foundation", "cartesian-foundation"],
  dependencies: RECHARTS,
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { RadarChartCard } from "@/components/acaraje/charts/radar-chart";

export function Example() {
  return (
    <RadarChartCard
      title="Skills Assessment"
      data={[
        { label: "Entry 1", series1: 78 },
        { label: "Entry 2", series1: 64 },
        { label: "Entry 3", series1: 85 },
      ]}
      series={[{ key: "series1", label: "Series 1" }]}
    />
  );
}
`,
  provenance: original(`${SHADCN_STUDIO}64`),
  piece: {
    family: "charts",
    component: "RadarChartCard",
    file: "charts/radar-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Skills Assessment", description: "Average score per skill" },
    variants: [{ id: "categories", label: "Categories", props: {} }],
    samples: {
      data: seriesRows({ series1: [78, 64, 85, 72, 69, 81], series2: [70, 75, 79, 66, 74, 72] }),
      series: seriesList(2),
    },
    size: { columns: 4, rows: 3 },
    minSize: { columns: 3, rows: 3 },
  },
};

export const metricCard: CatalogEntry = {
  id: "metric-card",
  title: "Metric card",
  description: "One headline number with an optional icon, description and change against a previous period.",
  files: [{ path: "cards/metric-card.tsx", write: writeMetricCard }],
  registryDependencies: ["dashboard-foundation"],
  dependencies: {},
  compatibility: { projectFiles: [...BASE_PROJECT_FILES, "components/ui/skeleton.tsx"] },
  ownership: "project",
  example: `import { Users } from "lucide-react";

import { MetricCard } from "@/components/acaraje/cards/metric-card";

export function Example() {
  return <MetricCard title="Total Students" value={1284} change={4.2} changeLabel="vs. last term" icon={Users} />;
}
`,
  provenance: original(`${SHADCN_STUDIO}13`),
  piece: {
    family: "cards",
    component: "MetricCard",
    file: "cards/metric-card.tsx",
    fields: [TITLE, DESCRIPTION, { prop: "changeLabel", label: "Change label" }],
    defaults: { title: "Total Students", description: "Enrolled across all programs", changeLabel: "vs. last term" },
    variants: [{ id: "number", label: "Number", props: {} }],
    samples: { value: 1284, change: 4.2 },
    size: { columns: 2, rows: 1 },
    minSize: { columns: 1, rows: 1 },
  },
};

export const trendCard: CatalogEntry = {
  id: "trend-card",
  title: "Trend card",
  description: "A total and its change over the period above the line chart of how it got there.",
  files: [{ path: "cards/trend-card.tsx", write: writeTrendCard }],
  registryDependencies: ["dashboard-foundation", "line-chart"],
  dependencies: {},
  compatibility: { projectFiles: [...BASE_PROJECT_FILES] },
  ownership: "project",
  example: `import { TrendCard } from "@/components/acaraje/cards/trend-card";

export function Example() {
  return (
    <TrendCard
      title="Enrollment Trend"
      total={586}
      change={8.5}
      changeLabel="vs. last period"
      data={[
        { label: "Entry 1", series1: 540 },
        { label: "Entry 2", series1: 586 },
      ]}
      series={[{ key: "series1", label: "Series 1" }]}
    />
  );
}
`,
  provenance: original(`${SHADCN_STUDIO}18`, `${SHADCN_STUDIO}38`),
  piece: {
    family: "cards",
    component: "TrendCard",
    file: "cards/trend-card.tsx",
    fields: [TITLE, DESCRIPTION, { prop: "changeLabel", label: "Change label" }],
    defaults: { title: "Enrollment Trend", description: "Total enrollment over recent periods", changeLabel: "vs. last period" },
    variants: [{ id: "total-and-line", label: "Total and line", props: {} }],
    samples: { total: 586, change: 8.5, ...SERIES_SAMPLE },
    size: { columns: 4, rows: 3 },
    minSize: { columns: 1, rows: 2 },
  },
};

export const listFoundation: CatalogEntry = {
  id: "list-foundation",
  title: "List foundation",
  description: "List rows with an avatar or icon, title, secondary line and meta text, plus an initials avatar, for feeds and composed blocks.",
  files: [{ path: "shared/item-list.tsx", write: writeItemList }],
  registryDependencies: [],
  dependencies: {},
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { InitialsAvatar, ItemList, ListItem } from "@/components/acaraje/shared/item-list";

export function Example() {
  return (
    <ItemList label="Recent entries">
      <ListItem leading={<InitialsAvatar name="Entry 1" />} title="Entry 1" description="Stage 1" meta="2 min ago" />
    </ItemList>
  );
}
`,
  provenance: original(),
};

const ACTIVITY_SAMPLE: JsonObject[] = [
  ["Stage 1", "2 min ago"],
  ["Stage 2", "15 min ago"],
  ["Stage 1", "1 h ago"],
  ["Stage 3", "3 h ago"],
  ["Stage 2", "Yesterday"],
  ["Stage 1", "Yesterday"],
  ["Stage 3", "2 days ago"],
  ["Stage 2", "3 days ago"],
].map(([description, time], index) => ({ title: `Entry ${index + 1}`, description, time }));

export const activityFeed: CatalogEntry = {
  id: "activity-feed",
  title: "Activity feed",
  description: "A compact list of recent events with initials, a description and the time, scrolling inside its card.",
  files: [{ path: "cards/activity-feed.tsx", write: writeActivityFeed }],
  registryDependencies: ["dashboard-foundation", "list-foundation"],
  dependencies: {},
  compatibility: { projectFiles: [] },
  ownership: "project",
  example: `import { ActivityFeedCard } from "@/components/acaraje/cards/activity-feed";

export function Example() {
  return (
    <ActivityFeedCard
      title="Recent Activity"
      items={[
        { title: "Entry 1", description: "Stage 1", time: "2 min ago" },
        { title: "Entry 2", description: "Stage 2", time: "15 min ago" },
      ]}
    />
  );
}
`,
  provenance: original(`${SHADCN_STUDIO}48`, `${SHADCN_STUDIO}49`),
  piece: {
    family: "cards",
    component: "ActivityFeedCard",
    file: "cards/activity-feed.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Recent Activity", description: "Latest enrollment changes" },
    // Hiding avatars only changes density, so it is the hideAvatars prop, not a variant.
    variants: [{ id: "compact-list", label: "Compact list", props: {} }],
    samples: { items: ACTIVITY_SAMPLE },
    size: { columns: 3, rows: 3 },
    minSize: { columns: 2, rows: 2 },
  },
};

export const profileCard: CatalogEntry = {
  id: "profile-card",
  title: "Profile card",
  description: "A person or record at a glance: initials, name and subtitle, up to three stats, and labelled details.",
  files: [{ path: "cards/profile-card.tsx", write: writeProfileCard }],
  registryDependencies: ["dashboard-foundation", "list-foundation"],
  dependencies: {},
  compatibility: { projectFiles: [] },
  ownership: "project",
  example: `import { ProfileCard } from "@/components/acaraje/cards/profile-card";

export function Example() {
  return (
    <ProfileCard
      title="Student Profile"
      name="Entry 1"
      subtitle="Stage 1"
      stats={[{ label: "Series 1", value: 92 }]}
      details={[{ label: "Entry 2", value: "Stage 2" }]}
    />
  );
}
`,
  provenance: original(`${SHADCN_STUDIO}19`),
  piece: {
    family: "cards",
    component: "ProfileCard",
    file: "cards/profile-card.tsx",
    fields: [TITLE, DESCRIPTION, { prop: "name", label: "Name" }, { prop: "subtitle", label: "Subtitle" }],
    defaults: { title: "Student Profile", description: "Enrollment summary", name: "Entry 1", subtitle: "Stage 1 · Series 1" },
    variants: [{ id: "stats-and-details", label: "Stats and details", props: {} }],
    samples: {
      stats: [
        { label: "Series 1", value: 92 },
        { label: "Series 2", value: 4 },
        { label: "Series 3", value: 18 },
      ],
      details: [
        { label: "Entry 2", value: "Stage 2" },
        { label: "Entry 3", value: "Stage 3" },
        { label: "Entry 4", value: "Series 4" },
      ],
    },
    size: { columns: 3, rows: 3 },
    minSize: { columns: 2, rows: 3 },
  },
};

// ---- Overview blocks ----------------------------------------------------------------------------

const OVERVIEW_REFERENCES = [1, 2, 3, 4, 5, 13, 21, 48, 49].map((n) => `${SHADCN_STUDIO}${String(n).padStart(2, "0")}`);

const OVERVIEW_METRICS: JsonObject[] = [
  { label: "Entry 1", value: 1284, change: 4.2 },
  { label: "Entry 2", value: 586, change: 8.5 },
  { label: "Entry 3", value: 92.4, change: -1.2 },
];

export const overviewFoundation: CatalogEntry = {
  id: "overview-foundation",
  title: "Overview foundation",
  description: "The chart slot (line, area or bars over the same rows) and the metric strip the Overview blocks compose.",
  files: [
    { path: "blocks/series-chart.tsx", write: writeSeriesChart },
    { path: "blocks/metric-strip.tsx", write: writeMetricStrip },
  ],
  registryDependencies: ["dashboard-foundation", "line-chart", "area-chart", "bar-chart"],
  dependencies: {},
  compatibility: { projectFiles: ["lib/utils.ts"] },
  ownership: "project",
  example: `import { SeriesChart } from "@/components/acaraje/blocks/series-chart";

export function Example() {
  return (
    <SeriesChart
      kind="bar"
      height={200}
      data={[{ label: "Entry 1", series1: 4 }]}
      series={[{ key: "series1", label: "Series 1" }]}
    />
  );
}
`,
  provenance: original(),
};

export const metricsTrendBlock: CatalogEntry = {
  id: "metrics-trend-block",
  title: "Metrics and trend",
  description: "A row of headline metrics above the trend they come from; the trend can be an area, a line or bars.",
  files: [{ path: "blocks/metrics-trend-block.tsx", write: writeMetricsTrendBlock }],
  registryDependencies: ["overview-foundation"],
  dependencies: {},
  compatibility: { projectFiles: [] },
  ownership: "project",
  example: `import { MetricsTrendBlock } from "@/components/acaraje/blocks/metrics-trend-block";

export function Example() {
  return (
    <MetricsTrendBlock
      title="Enrollment Overview"
      metrics={[{ label: "Entry 1", value: 1284, change: 4.2 }]}
      data={[{ label: "Entry 1", series1: 420 }]}
      series={[{ key: "series1", label: "Series 1" }]}
    />
  );
}
`,
  provenance: original(...OVERVIEW_REFERENCES),
  piece: {
    family: "blocks",
    component: "MetricsTrendBlock",
    file: "blocks/metrics-trend-block.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Enrollment Overview", description: "Key figures and how they got here" },
    variants: [
      { id: "area-trend", label: "Area trend", props: {} },
      { id: "line-trend", label: "Line trend", props: { chart: "line" } },
      { id: "bar-trend", label: "Bar trend", props: { chart: "bar" } },
    ],
    samples: { metrics: OVERVIEW_METRICS, ...SERIES_SAMPLE },
    size: { columns: 6, rows: 4 },
    minSize: { columns: 4, rows: 3 },
  },
};

const ENROLLMENT_METRICS: JsonObject[] = [
  { label: "New enrollments", value: 86, change: 7.5 },
  { label: "Withdrawals", value: 14, change: -12.5, invertChange: true },
  { label: "Open seats", value: 150 },
];

export const chartBreakdownBlock: CatalogEntry = {
  id: "chart-breakdown-block",
  title: "Chart and breakdown",
  description: "Headline metrics, a distribution or conversion funnel, a notice and a table of recent changes.",
  files: [{ path: "blocks/chart-breakdown-block.tsx", write: writeChartBreakdownBlock }],
  registryDependencies: ["overview-foundation", "list-foundation", "pie-chart", "funnel-chart"],
  dependencies: {},
  compatibility: { projectFiles: [] },
  ownership: "project",
  example: `import { ChartBreakdownBlock } from "@/components/acaraje/blocks/chart-breakdown-block";

export function Example() {
  return (
    <ChartBreakdownBlock
      title="Enrollment Breakdown"
      valueLabel="Students"
      notice="12 applications need review this week."
      recordsTitle="Recent enrollment changes"
      records={[{ id: "1", date: "Mar 26", description: "New enrollments", category: "Entry 1", change: 8 }]}
      items={[
        { label: "Entry 1", value: 420 },
        { label: "Entry 2", value: 260 },
      ]}
    />
  );
}
`,
  provenance: original(...OVERVIEW_REFERENCES),
  piece: {
    family: "blocks",
    component: "ChartBreakdownBlock",
    file: "blocks/chart-breakdown-block.tsx",
    fields: [
      TITLE, DESCRIPTION,
      { prop: "valueLabel", label: "Value label" },
      { prop: "notice", label: "Notice" },
      { prop: "recordsTitle", label: "Records title" },
    ],
    defaults: {
      title: "Enrollment Breakdown",
      description: "Admissions and enrollment this term",
      valueLabel: "Students",
      notice: "12 applications need review before Friday.",
      recordsTitle: "Recent enrollment changes",
    },
    variants: [
      { id: "donut", label: "Donut", props: { metrics: ENROLLMENT_METRICS } },
      { id: "ranking", label: "Ranking", props: { chart: "bar", metrics: ENROLLMENT_METRICS } },
      {
        id: "conversion-stages",
        label: "Conversion stages",
        props: { chart: "funnel", items: [1200, 860, 540, 210].map((value, index) => ({ label: `Stage ${index + 1}`, value })) },
      },
    ],
    samples: {
      items: [420, 260, 180, 120, 70].map((value, index) => ({ label: `Entry ${index + 1}`, value })),
      records: [
        { id: "1", date: "Mar 26", description: "New enrollments", category: "Entry 1", change: 8 },
        { id: "2", date: "Mar 25", description: "Transfers in", category: "Entry 3", change: 3 },
        { id: "3", date: "Mar 24", description: "Withdrawals", category: "Entry 2", change: -2 },
      ],
    },
    size: { columns: 6, rows: 6 },
    minSize: { columns: 4, rows: 5 },
  },
};

export const chartActivityBlock: CatalogEntry = {
  id: "chart-activity-block",
  title: "Chart and activity",
  description: "Key metrics above a trend and a scrolling feed of the events behind it.",
  files: [{ path: "blocks/chart-activity-block.tsx", write: writeChartActivityBlock }],
  registryDependencies: ["overview-foundation", "activity-feed"],
  dependencies: {},
  compatibility: { projectFiles: [] },
  ownership: "project",
  example: `import { ChartActivityBlock } from "@/components/acaraje/blocks/chart-activity-block";

export function Example() {
  return (
    <ChartActivityBlock
      title="Enrollment Activity"
      metrics={[{ label: "Enrolled", value: 420 }, { label: "Pending", value: 18 }]}
      data={[{ label: "Entry 1", series1: 420 }]}
      series={[{ key: "series1", label: "Series 1" }]}
      items={[{ title: "Entry 1", description: "Stage 1", time: "2 min ago" }]}
    />
  );
}
`,
  provenance: original(...OVERVIEW_REFERENCES),
  piece: {
    family: "blocks",
    component: "ChartActivityBlock",
    file: "blocks/chart-activity-block.tsx",
    fields: [TITLE, DESCRIPTION, { prop: "activityTitle", label: "Activity title" }],
    defaults: { title: "Enrollment Activity", description: "New enrollments and the latest changes", activityTitle: "Recent Activity" },
    variants: [
      { id: "line-and-feed", label: "Line and feed", props: {} },
      { id: "bars-and-feed", label: "Bars and feed", props: { chart: "bar" } },
    ],
    samples: {
      ...SERIES_SAMPLE,
      metrics: [
        { label: "Enrolled", value: 586, change: 8.5 },
        { label: "New this week", value: 52 },
        { label: "Pending review", value: 18, change: -10, invertChange: true },
      ],
      items: ACTIVITY_SAMPLE,
    },
    size: { columns: 6, rows: 4 },
    minSize: { columns: 4, rows: 4 },
  },
};

export const chartTableBlock: CatalogEntry = {
  id: "chart-table-block",
  title: "Chart and table",
  description: "Summary metrics, a comparison chart and a scrollable table of exact values.",
  files: [{ path: "blocks/chart-table-block.tsx", write: writeChartTableBlock }],
  registryDependencies: ["overview-foundation"],
  dependencies: {},
  compatibility: { projectFiles: [] },
  ownership: "project",
  example: `import { ChartTableBlock } from "@/components/acaraje/blocks/chart-table-block";

export function Example() {
  return (
    <ChartTableBlock
      title="Attendance Summary"
      labelHeader="Grade"
      metrics={[{ label: "Attendance", value: "92%" }, { label: "Target", value: "90%" }]}
      data={[{ label: "Entry 1", series1: 92, series2: 89 }]}
      series={[
        { key: "series1", label: "Series 1" },
        { key: "series2", label: "Series 2" },
      ]}
    />
  );
}
`,
  provenance: original(...OVERVIEW_REFERENCES),
  piece: {
    family: "blocks",
    component: "ChartTableBlock",
    file: "blocks/chart-table-block.tsx",
    fields: [TITLE, DESCRIPTION, { prop: "labelHeader", label: "Label column" }],
    defaults: { title: "Attendance Summary", description: "Average attendance per grade and term", labelHeader: "Entry" },
    variants: [
      { id: "bars-and-table", label: "Bars and table", props: {} },
      { id: "lines-and-table", label: "Lines and table", props: { chart: "line" } },
    ],
    samples: {
      metrics: [
        { label: "Average attendance", value: "89.3%" },
        { label: "Target", value: "90%" },
        { label: "Grades below target", value: "3 of 6" },
      ],
      data: seriesRows({ series1: [92, 88, 95, 84, 90, 87], series2: [89, 91, 93, 86, 87, 90] }),
      series: [{ key: "series1", label: "This term (%)" }, { key: "series2", label: "Last term (%)" }],
    },
    size: { columns: 6, rows: 5 },
    minSize: { columns: 4, rows: 4 },
  },
};

export const tabbedOverviewBlock: CatalogEntry = {
  id: "tabbed-overview-block",
  title: "Tabbed overview",
  description: "Tabs that each show a chart, metrics or a list about the same subject in the space of one block.",
  files: [{ path: "blocks/tabbed-overview-block.tsx", write: writeTabbedOverviewBlock }],
  registryDependencies: ["overview-foundation", "activity-feed"],
  dependencies: {},
  compatibility: { projectFiles: ["components/ui/tabs.tsx"] },
  ownership: "project",
  example: `import { TabbedOverviewBlock } from "@/components/acaraje/blocks/tabbed-overview-block";

export function Example() {
  return (
    <TabbedOverviewBlock
      title="School Overview"
      tabs={[
        { label: "Metrics", type: "metrics", metrics: [{ label: "Entry 1", value: 1284 }] },
        { label: "Activity", type: "list", items: [{ title: "Entry 1", time: "2 min ago" }] },
      ]}
    />
  );
}
`,
  provenance: original(...OVERVIEW_REFERENCES),
  piece: {
    family: "blocks",
    component: "TabbedOverviewBlock",
    file: "blocks/tabbed-overview-block.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "School Overview", description: "Enrollment at a glance" },
    variants: [{ id: "mixed-tabs", label: "Chart, metrics and list", props: {} }],
    samples: {
      tabs: [
        { label: "Trend", type: "chart", chart: "area", ...SERIES_SAMPLE },
        { label: "Metrics", type: "metrics", metrics: OVERVIEW_METRICS },
        { label: "Activity", type: "list", items: ACTIVITY_SAMPLE.slice(0, 5) },
      ],
    },
    size: { columns: 6, rows: 4 },
    minSize: { columns: 4, rows: 3 },
  },
};
