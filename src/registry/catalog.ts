import packageJson from "../../package.json";
import { PANEL_PACKAGES } from "../../templates/config/package.json";
import { CatalogEntry, validateCatalog } from "./contract";
import {
  activityFeed,
  areaChart,
  barChart,
  calendarHeatmap,
  cartesianFoundation,
  chartActivityBlock,
  chartBreakdownBlock,
  chartTableBlock,
  comparisonChart,
  composedChart,
  dashboardFoundation,
  funnelChart,
  lineChart,
  listFoundation,
  metricCard,
  targetCard,
  miniGauge,
  metricsTrendBlock,
  overviewFoundation,
  pieChart,
  distributionChart,
  progressChart,
  profileCard,
  radarChart,
  scatterChart,
  tabbedOverviewBlock,
  summaryReportBlock,
  performanceBlock,
  treemapChart,
  trendCard,
} from "./entries";

/** The catalog ships with the CLI: its version is the Acaraje package's. */
export const CATALOG_VERSION: string = packageJson.version;

/** Every entry of the bundled Registry, in picker order. */
export const CATALOG_ENTRIES: CatalogEntry[] = [
  dashboardFoundation,
  cartesianFoundation,
  listFoundation,
  metricCard,
  targetCard,
  miniGauge,
  trendCard,
  activityFeed,
  profileCard,
  lineChart,
  areaChart,
  comparisonChart,
  composedChart,
  barChart,
  scatterChart,
  pieChart,
  distributionChart,
  progressChart,
  funnelChart,
  treemapChart,
  calendarHeatmap,
  radarChart,
  overviewFoundation,
  metricsTrendBlock,
  chartBreakdownBlock,
  chartActivityBlock,
  chartTableBlock,
  tabbedOverviewBlock,
  summaryReportBlock,
  performanceBlock,
];

let checked: CatalogEntry[] | undefined;

/**
 * The bundled catalog, checked against the contract on first use. An invalid catalog is a bug in
 * this release, never something a user can fix, so it throws instead of returning issues.
 */
export function loadCatalog(): CatalogEntry[] {
  if (checked) return checked;
  const issues = validateCatalog(CATALOG_ENTRIES, PANEL_PACKAGES);
  if (issues.length > 0) {
    throw new Error(`The bundled component catalog is invalid:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`);
  }
  checked = CATALOG_ENTRIES;
  return checked;
}
