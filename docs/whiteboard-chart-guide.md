# Whiteboard chart guide

Click an empty cell and open the variant count next to a piece to compare previews. Click a preview to place it. The inspector lets you switch variants later. Use **Maximize** to try interactive charts and tabs without editing the layout.

For a standalone target, choose **Progress chart** (`progress-chart`) and select **Progress ring** or **Segmented gauge**. Both use the same value and target.

## Visual reference index

These are original Acaraje implementations with example school data and the panel's theme. Each ID works with `npx acaraje component add <id>`. Multiple references can use the same component. The exported TSX includes the selected props.

| Reference | Component ID | Whiteboard variant | What to look for |
|---|---|---|---|
| [47](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-47) | `chart-table-block` | Trend and series summary | One summary row per line, with additional measures |
| [25](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-25) | `summary-report-block` | Area and tabbed list | A total, an area chart and switchable lists |
| [39](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-39) | `performance-block` | Period comparison | A period selector, two lines and six summary metrics |
| [40](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-40) | `performance-block` | Trend with side metrics | Four lines paired with color-coded indicators |
| [18](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-18) | `trend-card` | Rating comparison | Fractional stars and a dashed previous period |
| [63](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-63) | `bar-chart` | Grouped | Two values per category |
| [45](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-45) | `bar-chart` | Totals with pie tooltip | Hover over a total to see the contributions |
| [61](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-61) | `bar-chart` | Diverging | Positive and negative changes around zero |
| [51](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-51) | `performance-block` | Status and stacked history | A collapsible history with two date ranges |
| [06](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-06) | `bar-chart` | Percentage ranking | Ranked horizontal bars and a matching percentage key |
| [58](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-58) | `funnel-chart` | Tapered funnel | Stage widths relative to the starting population |
| [59](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-59) | `scatter-chart` | Grouped bubbles | Two coordinates, point size and group color |
| [60](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-60) | `treemap-chart` | Size and intensity | Area and color intensity encode each value |
| [62](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-62) | `calendar-heatmap` | 180-day dot calendar | A shorter period alongside the full-year default |
| [64](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-64) | `radar-chart` | Single profile | One filled polygon across five dimensions |
| [65](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-65) | `pie-chart` | Donut | A centered total with value and share by slice |
| [42](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-42) | `distribution-chart` | Tabbed donut | Switch the grouping while keeping the total |
| [48](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-48) | `chart-activity-block` | Split, activity and bars | Two periods, a split, four indicators, events and a chart |
| [49](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-49) | `chart-breakdown-block` | Distribution and contact | A summary, guide, contact, notice and recent changes |
| [01](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-01) | `performance-block` | Goal and progress meters | An owner, four metrics, a goal and two progress meters |
| [02](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-02) | `summary-report-block` | Weekly activity | Detailed rows and seven bars highlighting the busiest day |
| [03](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-03) | `summary-report-block` | Completion ring | Headline, percent complete and detailed rows |
| [04](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-04) | `summary-report-block` | Conversion trend | A headline, sparkline and stage comparisons |
| [05](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-05) | `summary-report-block` | Inflow and outflow | Positive and negative flows with a net total |
| [13](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-13) | `summary-report-block` | Profile and results | A profile, tabbed measures and a note |
| [21](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-21) | `performance-block` | Growth and target | Diverging columns, a gauge and two totals |
| [19](https://shadcnstudio.com/preview/blocks/radix/dashboard-and-application/charts-component/chart-component-19) | `distribution-chart` | Segmented strip | Share by category with a value table |

## Comparing results and targets

| Whiteboard option | Registry ID | Minimum size | Use |
|---|---|---|---|
| Charts → Composed chart | `composed-chart` | 3×3 | Compare columns and a line. Set `secondaryAxis` for a separate right scale. |
| Charts → Bar chart → Target markers | `bar-chart` | 2×3 | Supply a `target` series with an individual goal for each row. |
| Cards → Target card | `target-card` | 2×1 | Show a value and goal with progress and a percentage. |
| Cards → Mini gauge | `mini-gauge` | 1×1 | Display a percentage in a compact ring. |
