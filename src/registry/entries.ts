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
import writeDistributionChart from "../../templates/registry/charts/distribution-chart";
import writeProgressChart from "../../templates/registry/charts/progress-chart";
import writeSummaryReportBlock from "../../templates/registry/blocks/summary-report-block";
import writePerformanceBlock from "../../templates/registry/blocks/performance-block";
import writeComposedChart from "../../templates/registry/charts/composed-chart";
import writeTargetCard from "../../templates/registry/cards/target-card";
import writeMiniGauge from "../../templates/registry/cards/mini-gauge";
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
  provenance: original("https://apexcharts.com/javascript-chart-demos/bar-charts/bar-with-markers/", `${SHADCN_STUDIO}63`, `${SHADCN_STUDIO}45`, `${SHADCN_STUDIO}61`, `${SHADCN_STUDIO}51`, `${SHADCN_STUDIO}06`),
  piece: {
    family: "charts",
    component: "BarChartCard",
    file: "charts/bar-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Attendance by Grade", description: "Average attendance per grade" },
    variants: [
      { id: "vertical", label: "Vertical", props: {} },
      {
        id: "target-markers", label: "Target markers",
        defaults: { title: "Enrollment Targets", description: "Actual enrollment and target by program" },
        props: {
          orientation: "horizontal",
          data: seriesRows({ actual: [85, 128, 98, 145, 106], target: [100, 120, 115, 135, 125] }),
          series: [{ key: "actual", label: "Enrolled" }],
          target: { key: "target", label: "Target" },
        },
      },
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
      { id: "composition", defaults: { title: "Enrollment by Term", description: "Hover over a bar to see the program mix" }, label: "Totals with pie tooltip", props: { ...THREE_SERIES, composition: true } },
      {
        id: "percentage-ranking", defaults: { title: "Attendance Ranking", description: "Attendance rate by grade" }, label: "Percentage ranking",
        props: { percentages: true, sort: "descending", data: seriesRows({ series1: [99, 94, 80, 68, 52, 45] }) },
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
      {
        id: "grouped-bubbles", defaults: { title: "Study Groups", description: "Study hours and scores by group, sized by projects" }, label: "Grouped bubbles",
        props: {
          groups: [SCATTER_GROUP_1, SCATTER_GROUP_2, SCATTER_GROUP_3].map((points, i) => ({ label: "Series " + (i + 1), points })),
          bubble: true, sizeLabel: "Projects",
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
    variants: [
      { id: "stages", label: "Stages", props: {} },
      { id: "tapered", label: "Tapered funnel", minSize: { columns: 2, rows: 3 }, props: { tapered: true } },
    ],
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
    variants: [
      { id: "proportions", label: "Proportions", props: {} },
      {
        id: "intensity", label: "Size and intensity",
        props: { intensity: true, data: [500, 215, 180, 140, 104, 93, 84, 48].map((value, i) => ({ label: "Entry " + (i + 1), value })) },
      },
    ],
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
      { id: "semester", defaults: { title: "Semester Attendance", description: "Students present over 180 days" }, label: "180-day dot calendar", props: { days: attendanceDays(2026).slice(4, 184), dots: true } },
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
    variants: [
      { id: "categories", label: "Categories", props: {} },
      { id: "single-profile", defaults: { title: "Student Skill Profile", description: "Scores across five skills" }, label: "Single profile", props: { series: seriesList(1), data: seriesRows({ series1: [96, 48, 58, 39, 62] }) } },
    ],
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
    variants: [
      { id: "total-and-line", label: "Total and line", props: {} },
      {
        id: "rating", defaults: { title: "Course Ratings", description: "Average student feedback out of five" }, label: "Rating comparison",
        props: {
          total: 4.5, rating: 4.5, change: 5,
          data: seriesRows({ current: [3, 3.7, 3.4, 4.5, 4, 3.5, 4.5], previous: [3, 4, 3.6, 4.2, 3.1, 3.2, 3] }),
          series: [{ key: "current", label: "Current" }, { key: "previous", label: "Previous" }],
        },
      },
    ],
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
  provenance: original(`${SHADCN_STUDIO}13`),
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
  provenance: original(...["02", "39", "40"].map(id => SHADCN_STUDIO + id)),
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
  registryDependencies: ["overview-foundation", "list-foundation", "distribution-chart", "funnel-chart"],
  dependencies: {},
  compatibility: { projectFiles: ["components/ui/tabs.tsx"] },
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
  provenance: original(...["42", "49"].map(id => SHADCN_STUDIO + id)),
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
      {
        id: "advisory", label: "Distribution and contact",
        props: {
          chart: "strip", metrics: ENROLLMENT_METRICS,
          contact: { name: "Alex Morgan", role: "Academic advisor", email: "advisor@example.com" },
          guide: ["Foundation", "Intermediate", "Advanced", "Independent study", "Exchange"].map((description, i) => ({ label: "Entry " + (i + 1), description })),
        },
      },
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
  registryDependencies: ["overview-foundation", "activity-feed", "distribution-chart"],
  dependencies: {},
  compatibility: { projectFiles: ["components/ui/tabs.tsx"] },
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
  provenance: original(...["48"].map(id => SHADCN_STUDIO + id)),
  piece: {
    family: "blocks",
    component: "ChartActivityBlock",
    file: "blocks/chart-activity-block.tsx",
    fields: [TITLE, DESCRIPTION, { prop: "activityTitle", label: "Activity title" }],
    defaults: { title: "Enrollment Activity", description: "New enrollments and the latest changes", activityTitle: "Recent Activity" },
    variants: [
      { id: "line-and-feed", label: "Line and feed", props: {} },
      {
        id: "split-and-feed", label: "Split, activity and bars",
        props: {
          chart: "bar",
          comparison: {
            currentLabel: "This term", label: "Last term",
            data: seriesRows({ series1: [355, 380, 442, 481, 510, 540] }),
            items: ACTIVITY_SAMPLE.slice(3),
            segments: [{ label: "New", value: 65 }, { label: "Returning", value: 475 }],
            metrics: [{ label: "Students", value: 540 }, { label: "Avg. wait", value: "4 days" }, { label: "Transfers", value: 12 }, { label: "Classes", value: 22 }],
          },
          segments: [{ label: "New", value: 52 }, { label: "Returning", value: 534 }],
          metrics: [{ label: "Students", value: 586 }, { label: "Avg. wait", value: "3 days" }, { label: "Transfers", value: 17 }, { label: "Classes", value: 24 }],
        },
      },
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
    size: { columns: 6, rows: 5 },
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
  provenance: original(...["47"].map(id => SHADCN_STUDIO + id)),
  piece: {
    family: "blocks",
    component: "ChartTableBlock",
    file: "blocks/chart-table-block.tsx",
    fields: [TITLE, DESCRIPTION, { prop: "labelHeader", label: "Label column" }],
    defaults: { title: "Attendance Summary", description: "Average attendance per grade and term", labelHeader: "Entry" },
    variants: [
      { id: "bars-and-table", label: "Bars and table", props: {} },
      {
        id: "series-summary", defaults: { title: "Attendance by Grade", description: "Compare trends and results for each grade" }, label: "Trend and series summary",
        props: {
          chart: "line",
          data: seriesRows({ a: [70, 72, 78, 80, 81, 86, 85], b: [85, 79, 84, 76, 84, 90, 92], c: [89, 86, 91, 90, 89, 94, 96] }),
          series: ["a", "b", "c"].map((key, i) => ({ key, label: "Entry " + (i + 1) })),
          metrics: [{ label: "Attendance", value: "91%", change: 3.2 }, { label: "Classes", value: 18 }],
          summary: {
            columns: [{ key: "students", label: "Students" }, { key: "average", label: "Average" }, { key: "peak", label: "Peak" }, { key: "latest", label: "Latest" }],
            rows: [
              { label: "Entry 1", students: 214, average: "78.9%", peak: "86%", latest: "85%" },
              { label: "Entry 2", students: 185, average: "84.3%", peak: "92%", latest: "92%" },
              { label: "Entry 3", students: 240, average: "90.7%", peak: "96%", latest: "96%" },
            ],
          },
        },
      },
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
  provenance: original(...["13"].map(id => SHADCN_STUDIO + id)),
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

const PROGRAM_SHARE = [350, 265, 225, 160].map((value, i) => ({ label: "Entry " + (i + 1), value }));
const TAB_FILES = ["components/ui/tabs.tsx"];

export const distributionChart: CatalogEntry = {
  id: "distribution-chart",
  title: "Distribution chart",
  description: "Compare parts of a whole in a segmented strip or switch between donut breakdowns.",
  files: [{ path: "charts/distribution-chart.tsx", write: writeDistributionChart }],
  registryDependencies: ["dashboard-foundation", "pie-chart"],
  dependencies: {},
  compatibility: { projectFiles: TAB_FILES },
  ownership: "project",
  provenance: original(`${SHADCN_STUDIO}19`, `${SHADCN_STUDIO}42`),
  example: `import { DistributionChartCard } from "@/components/acaraje/charts/distribution-chart";

export function Example() {
  return <DistributionChartCard title="Students by Program" groups={[{ label: "Program", items: [{ label: "Entry 1", value: 28 }, { label: "Entry 2", value: 42 }] }]} />;
}
`,
  piece: {
    family: "charts", component: "DistributionChartCard", file: "charts/distribution-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Enrollment Share", description: "Where students are enrolled this term" },
    samples: { groups: [{ label: "Program", items: PROGRAM_SHARE }] },
    variants: [
      { id: "segments", label: "Segmented strip", props: {} },
      {
        id: "tabbed-donut", label: "Tabbed donut",
        props: {
          donut: true,
          groups: [
            { label: "Program", items: PROGRAM_SHARE },
            { label: "Campus", items: [{ label: "Entry 1", value: 540 }, { label: "Entry 2", value: 310 }, { label: "Entry 3", value: 150 }] },
          ],
        },
      },
    ],
    size: { columns: 4, rows: 5 }, minSize: { columns: 3, rows: 3 },
  },
};

const REPORT_ROWS = [
  { label: "Entry 1", detail: "First year", value: 215, change: 8.6 },
  { label: "Entry 2", detail: "Second year", value: 194, change: -2.1 },
  { label: "Entry 3", detail: "Third year", value: 177, change: 6.2 },
];
const REPORT_GROUPS = [
  { label: "Year", rows: REPORT_ROWS },
  { label: "Campus", rows: [{ label: "Entry 1", value: 391, change: 8 }, { label: "Entry 2", value: 195, change: -2 }] },
];
const BALANCE = {
  data: seriesRows({ incoming: [18, 24, 19, 12, 21, 14, 25, 13], outgoing: [-9, -15, -12, -6, -9, -5, -11, -8] }),
  series: [{ key: "incoming", label: "Joined" }, { key: "outgoing", label: "Left" }],
};

export const summaryReportBlock: CatalogEntry = {
  id: "summary-report-block",
  title: "Summary report",
  description: "A headline with detailed rows, a progress ring, a trend, a balance or a student profile.",
  files: [{ path: "blocks/summary-report-block.tsx", write: writeSummaryReportBlock }],
  registryDependencies: ["overview-foundation", "list-foundation", "progress-chart"],
  dependencies: {},
  compatibility: { projectFiles: TAB_FILES },
  ownership: "project",
  provenance: original(...["02", "03", "04", "05", "13", "25"].map(id => SHADCN_STUDIO + id)),
  example: `import { SummaryReportBlock } from "@/components/acaraje/blocks/summary-report-block";

export function Example() {
  return <SummaryReportBlock title="Term Summary" layout="completion" percent={72} headline={{ label: "Students", value: 586 }}
    groups={[{ label: "Year", rows: [{ label: "Entry 1", value: 215, change: 8.6 }] }]} />;
}
`,
  piece: {
    family: "blocks", component: "SummaryReportBlock", file: "blocks/summary-report-block.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Term Report", description: "Student performance and participation" },
    samples: { headline: { label: "Students", value: 586, change: 8.5 }, groups: [REPORT_GROUPS[0]] },
    variants: [
      {
        id: "weekly", label: "Weekly activity",
        props: {
          layout: "weekly", series: seriesList(1),
          data: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, i) => ({ label, series1: [22, 76, 48, 92, 38, 31, 68][i] })),
        },
      },
      { id: "completion", label: "Completion ring", props: { layout: "completion", percent: 72 } },
      {
        id: "conversion", defaults: { title: "Application Conversion", description: "Completion rate and stage totals" }, label: "Conversion trend",
        props: {
          layout: "conversion", headline: { label: "Applications completed", value: "72%", change: 6.3 },
          data: seriesRows({ series1: [51, 68, 59, 66, 80, 72] }), series: seriesList(1),
          groups: [{ label: "Steps", rows: [
            { label: "Started", value: 500, change: 12 },
            { label: "Submitted", value: 420, change: 7 },
            { label: "Verified", value: 360, change: 4 },
          ] }],
        },
      },
      {
        id: "balance", defaults: { title: "Enrollment Balance", description: "New enrollments and withdrawals by week" }, label: "Inflow and outflow",
        props: {
          layout: "balance", ...BALANCE, headline: { label: "Net enrollment", value: "+71" },
          groups: [{ label: "Changes", rows: [{ label: "Joined", value: "+146" }, { label: "Left", value: "-75" }] }],
        },
      },
      { id: "portfolio", label: "Area and tabbed list", props: { layout: "portfolio", ...SERIES_SAMPLE, groups: REPORT_GROUPS } },
      {
        id: "profile", defaults: { title: "Student Performance", description: "Course scores and assignments" }, label: "Profile and results",
        props: {
          layout: "profile", profile: { name: "Alex Morgan", role: "Student", note: "Two assignments are due this week." },
          headline: { label: "Term score", value: "86%", change: 4.3 },
          groups: [
            { label: "Courses", rows: [{ label: "Entry 1", value: "90%" }, { label: "Entry 2", value: "82%" }] },
            { label: "Work", rows: [{ label: "Submitted", value: 18 }, { label: "Pending", value: 2 }] },
          ],
        },
      },
    ],
    size: { columns: 4, rows: 5 }, minSize: { columns: 3, rows: 4 },
  },
};

function termPeriod(label: string, first: number[], second: number[]) {
  const latest = first[first.length - 1];
  const previous = second[second.length - 1];
  return {
    label, data: seriesRows({ series1: first, series2: second }),
    headline: { label: "vs. previous", value: latest, change: (latest - previous) / previous * 100 },
    metrics: [
      { label: "Current", value: latest }, { label: "Previous", value: previous },
      { label: "Peak", value: Math.max(...first) }, { label: "Low", value: Math.min(...first) },
      { label: "Average", value: Math.round(first.reduce((a, b) => a + b, 0) / first.length) },
      { label: "Net change", value: latest - first[0] },
    ],
  };
}

export const performanceBlock: CatalogEntry = {
  id: "performance-block",
  title: "Performance overview",
  description: "Compare periods, monitor status, track goals and review growth.",
  files: [{ path: "blocks/performance-block.tsx", write: writePerformanceBlock }],
  registryDependencies: ["overview-foundation", "list-foundation", "progress-chart"],
  dependencies: {},
  compatibility: { projectFiles: TAB_FILES },
  ownership: "project",
  provenance: original(...["01", "21", "39", "40", "51"].map(id => SHADCN_STUDIO + id)),
  example: `import { PerformanceBlock } from "@/components/acaraje/blocks/performance-block";

export function Example() {
  return <PerformanceBlock title="Graduation Goal" layout="goal" goal={{ label: "Graduated", percent: 78 }}
    series={[]} periods={[{ label: "Term", data: [], metrics: [{ label: "Students", value: 586 }] }]} />;
}
`,
  piece: {
    family: "blocks", component: "PerformanceBlock", file: "blocks/performance-block.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "School Performance", description: "Track enrollment and progress across the school" },
    samples: { series: seriesList(2) },
    variants: [
      {
        id: "periods", defaults: { title: "Enrollment Performance", description: "Current and previous enrollment by period" }, label: "Period comparison",
        props: { layout: "periods", periods: [
          termPeriod("7 days", [440, 475, 499, 532, 514, 550, 586], [398, 432, 428, 480, 498, 510, 540]),
          termPeriod("30 days", [360, 401, 467, 495, 532, 586], [310, 386, 409, 438, 502, 540]),
          termPeriod("Year", [210, 265, 318, 416, 532, 586], [160, 255, 260, 392, 456, 540]),
        ] },
      },
      {
        id: "snapshot", label: "Trend with side metrics",
        props: { layout: "snapshot", series: seriesList(4), periods: [{
          label: "Week", data: seriesRows({
            series1: [180, 202, 184, 222, 245, 270, 218], series2: [56, 68, 62, 59, 75, 60, 85],
            series3: [32, 48, 37, 52, 71, 92, 63], series4: [74, 52, 49, 56, 62, 70, 41],
          }),
          metrics: [218, 85, 63, 41].map((value, i) => ({ label: "Series " + (i + 1), value, change: [12, 7, -6, -4][i] })),
        }] },
      },
      {
        id: "status", defaults: { title: "Attendance Monitor", description: "Daily attendance in the selected week" }, label: "Status and stacked history",
        props: { layout: "status", status: "Attendance synced", periods: [
          {
            label: "This week", data: seriesRows({ series1: [85, 90, 95, 92, 80, 89, 94], series2: [15, 10, 5, 8, 20, 11, 6] }),
            metrics: [{ label: "Class size", value: 100 }, { label: "Present today", value: 94 }, { label: "Absent today", value: 6 }],
          },
          { label: "Last week", data: seriesRows({ series1: [90, 83, 88, 92, 91, 94, 96], series2: [10, 17, 12, 8, 9, 6, 4] }), metrics: [] },
        ], series: [{ key: "series1", label: "Present" }, { key: "series2", label: "Absent" }] },
      },
      {
        id: "goal", defaults: { title: "Admissions Goals", description: "Application progress this term" }, label: "Goal and progress meters",
        props: {
          layout: "goal", goal: { label: "Enrolled", percent: 78 }, owner: { name: "Alex Morgan", detail: "Admissions lead" },
          indicators: [{ label: "Applications reviewed", percent: 84 }, { label: "Interviews completed", percent: 56 }],
          periods: [{ label: "Term", data: [], metrics: [
            { label: "Applied", value: 800 }, { label: "Accepted", value: 680 }, { label: "Enrolled", value: 624 }, { label: "Waitlisted", value: 42 },
          ] }],
        },
      },
      {
        id: "growth", defaults: { title: "Enrollment Growth", description: "New enrollments and withdrawals" }, label: "Growth and target",
        props: { layout: "growth", goal: { label: "Target", percent: 71 }, series: BALANCE.series,
          periods: [{ label: "Term", data: BALANCE.data, metrics: [{ label: "Joined", value: 146 }, { label: "Left", value: 75 }] }] },
      },
    ],
    size: { columns: 6, rows: 5 }, minSize: { columns: 4, rows: 4 },
  },
};

export const progressChart: CatalogEntry = {
  id: "progress-chart",
  title: "Progress chart",
  description: "Track completion against a target with a progress ring or a segmented gauge.",
  files: [{ path: "charts/progress-chart.tsx", write: writeProgressChart }],
  registryDependencies: ["dashboard-foundation"],
  dependencies: {},
  compatibility: { projectFiles: [] },
  ownership: "project",
  provenance: original(...["01", "03", "21"].map(id => SHADCN_STUDIO + id)),
  example: `import { ProgressChartCard } from "@/components/acaraje/charts/progress-chart";

export function Example() {
  return <ProgressChartCard title="Enrollment Target" value={624} target={800} gauge />;
}
`,
  piece: {
    family: "charts", component: "ProgressChartCard", file: "charts/progress-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Enrollment Target", description: "Students enrolled this term" },
    samples: { value: 624, target: 800 },
    variants: [
      { id: "ring", label: "Progress ring", props: {} },
      { id: "gauge", label: "Segmented gauge", props: { gauge: true } },
    ],
    size: { columns: 2, rows: 3 }, minSize: { columns: 2, rows: 3 },
  },
};

export const composedChart: CatalogEntry = {
  id: "composed-chart",
  title: "Composed chart",
  description: "Compare columns and a line on a shared scale or a separate right axis.",
  files: [{ path: "charts/composed-chart.tsx", write: writeComposedChart }],
  registryDependencies: ["dashboard-foundation", "cartesian-foundation"],
  dependencies: RECHARTS,
  compatibility: { projectFiles: [] },
  ownership: "project",
  provenance: original("https://www.highcharts.com/demo/highcharts/combo-dual-axes"),
  example: `import { ComposedChartCard } from "@/components/acaraje/charts/composed-chart";

export function Example() {
  return <ComposedChartCard title="Course Completion" secondaryAxis lineUnit="%"
    data={[{ label: "Entry 1", students: 100, rate: 75 }, { label: "Entry 2", students: 150, rate: 80 }]}
    bars={[{ key: "students", label: "Students" }]} line={{ key: "rate", label: "Completion" }} />;
}
`,
  piece: {
    family: "charts", component: "ComposedChartCard", file: "charts/composed-chart.tsx",
    fields: [TITLE, DESCRIPTION],
    defaults: { title: "Course Completion", description: "Enrollment and completion rate by term" },
    variants: [{ id: "bars-and-line", label: "Bars and line", props: { secondaryAxis: true, lineUnit: "%" } }],
    samples: {
      data: seriesRows({ students: [210, 265, 240, 315, 294, 380], rate: [65, 72, 89, 74, 82, 91] }),
      bars: [{ key: "students", label: "Students" }], line: { key: "rate", label: "Completion" },
    },
    size: { columns: 5, rows: 3 }, minSize: { columns: 3, rows: 3 },
  },
};

export const targetCard: CatalogEntry = {
  id: "target-card",
  title: "Target card",
  description: "A current value, target and percentage with a progress bar.",
  files: [{ path: "cards/target-card.tsx", write: writeTargetCard }],
  registryDependencies: ["dashboard-foundation"],
  dependencies: {},
  compatibility: { projectFiles: [...BASE_PROJECT_FILES, "components/ui/skeleton.tsx"] },
  ownership: "project",
  provenance: original("https://ui.mantine.dev/component/progress-card/"),
  example: `import { TargetCard } from "@/components/acaraje/cards/target-card";

export function Example() {
  return <TargetCard title="Enrollment Goal" value={624} target={800} />;
}
`,
  piece: {
    family: "cards", component: "TargetCard", file: "cards/target-card.tsx",
    fields: [TITLE], defaults: { title: "Enrollment Goal" },
    variants: [{ id: "progress", label: "Progress bar", props: {} }],
    samples: { value: 624, target: 800 },
    size: { columns: 2, rows: 1 }, minSize: { columns: 2, rows: 1 },
  },
};

export const miniGauge: CatalogEntry = {
  id: "mini-gauge",
  title: "Mini gauge",
  description: "A compact circular percentage indicator for a single grid cell.",
  files: [{ path: "cards/mini-gauge.tsx", write: writeMiniGauge }],
  registryDependencies: ["progress-chart"],
  dependencies: {},
  compatibility: { projectFiles: [...BASE_PROJECT_FILES, "components/ui/skeleton.tsx"] },
  ownership: "project",
  provenance: original("https://ui.mantine.dev/component/stats-ring/"),
  example: `import { MiniGauge } from "@/components/acaraje/cards/mini-gauge";

export function Example() {
  return <MiniGauge title="Attendance" percent={92} />;
}
`,
  piece: {
    family: "cards", component: "MiniGauge", file: "cards/mini-gauge.tsx",
    fields: [TITLE], defaults: { title: "Attendance" },
    variants: [{ id: "compact-ring", label: "Compact ring", props: {} }],
    samples: { percent: 92 },
    size: { columns: 1, rows: 1 }, minSize: { columns: 1, rows: 1 },
  },
};
