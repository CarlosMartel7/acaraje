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

/** The color of the series or slice at \`index\`, cycling through the theme's chart colors. */
export function chartColor(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length];
}

export const axisTick = { fill: "hsl(var(--muted-foreground))", fontSize: 12 };

export const gridStroke = "hsl(var(--border))";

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
