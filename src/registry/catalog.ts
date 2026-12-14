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
  dashboardFoundation,
  funnelChart,
  lineChart,
  listFoundation,
  metricCard,
  metricsTrendBlock,
  overviewFoundation,
  pieChart,
  profileCard,
  radarChart,
  scatterChart,
  tabbedOverviewBlock,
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
  trendCard,
  activityFeed,
  profileCard,
  lineChart,
  areaChart,
  comparisonChart,
  barChart,
  scatterChart,
  pieChart,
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
