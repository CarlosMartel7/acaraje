import writeChartTheme from "../../templates/registry/lib/chart-theme";
import writeFormat from "../../templates/registry/lib/format";
import writeDashboardCard from "../../templates/registry/shared/dashboard-card";
import writeChangeIndicator from "../../templates/registry/shared/change-indicator";
import writeLineChart from "../../templates/registry/charts/line-chart";
import writePieChart from "../../templates/registry/charts/pie-chart";
import writeMetricCard from "../../templates/registry/cards/metric-card";
import writeTrendCard from "../../templates/registry/cards/trend-card";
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

export const lineChart: CatalogEntry = {
  id: "line-chart",
  title: "Line chart",
  description: "A responsive line chart for one or more series, usable alone or as a dashboard card.",
  files: [{ path: "charts/line-chart.tsx", write: writeLineChart }],
  registryDependencies: ["dashboard-foundation"],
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
    variants: [{ id: "line", label: "Line", props: {} }],
    samples: SERIES_SAMPLE,
    size: { columns: 4, rows: 3 },
    minSize: { columns: 2, rows: 2 },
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
    size: { columns: 2, rows: 2 },
    minSize: { columns: 2, rows: 2 },
  },
};

export const trendCard: CatalogEntry = {
  id: "trend-card",
  title: "Trend card",
  description: "A total and its change over the period above the line chart of how it got there.",
  files: [{ path: "cards/trend-card.tsx", write: writeTrendCard }],
  registryDependencies: ["dashboard-foundation", "line-chart"],
  dependencies: {},
  compatibility: { projectFiles: [] },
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
    minSize: { columns: 3, rows: 3 },
  },
};
