import { registrySource } from "../source";

// Colors and Recharts styling taken from the panel's theme tokens (--chart-1 … --chart-5,
// --border, --popover, …), so charts follow the project's light or dark theme.
export const writeChartTheme = registrySource(`
import type { CSSProperties } from "react";

export const CHART_COLORS = [
  "hsl(var(--chart-1))",
  "hsl(var(--chart-2))",
  "hsl(var(--chart-3))",
  "hsl(var(--chart-4))",
  "hsl(var(--chart-5))",
] as const;

/**
 * The color of the series or slice at \`index\`: the theme's chart colors in order. Colors are
 * never reused for a sixth series; it and any later ones share a neutral gray, so group small
 * series into "Other" (or split the chart) rather than plotting more than five.
 */
export function chartColor(index: number): string {
  return CHART_COLORS[index] ?? OTHER_COLOR;
}

/** The neutral color of series beyond the fifth ("Other"). */
export const OTHER_COLOR = "hsl(var(--muted-foreground))";

/** Colors of a diverging chart: values above the midpoint, below it, and the midpoint line. */
export const DIVERGING = {
  positive: "hsl(var(--chart-1))",
  negative: "hsl(var(--chart-2))",
  midpoint: "hsl(var(--muted-foreground))",
} as const;

export const axisTick = { fill: "hsl(var(--muted-foreground))", fontSize: 12 };

export const gridStroke = "hsl(var(--border))";

/** Reference lines (targets, averages) and the zero line of a diverging chart. */
export const referenceStroke = "hsl(var(--muted-foreground))";

/** The card surface: drawn around marks to separate touching bars, segments and points. */
export const surfaceStroke = "hsl(var(--card))";

export const tooltipStyle: CSSProperties = {
  background: "hsl(var(--popover))",
  border: "1px solid hsl(var(--border))",
  borderRadius: 8,
  color: "hsl(var(--popover-foreground))",
  fontSize: 12,
};

export const tooltipLabelStyle: CSSProperties = { color: "hsl(var(--muted-foreground))", marginBottom: 4 };
`);

export default writeChartTheme;
