import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../src/registry/catalog";
import { CatalogEntry, REGISTRY_DIR, resolveEntries } from "../src/registry/contract";
import type { Element } from "./helpers/component-harness";
import { findAll, hostModule, loadRegistryModule, render, textOf, rechartsHost } from "./helpers/registry-render";
import { typeCheckReact, writePanelBase } from "./helpers/registry-type-check";

jest.setTimeout(120000);

const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** A panel root holding the whole catalog under components/acaraje/, as `component add` installs it. */
function installedCatalog(entries: CatalogEntry[] = loadCatalog()): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-registry-"));
  dirs.push(dir);
  writePanelBase(dir);
  const resolution = resolveEntries(entries, entries.map((entry) => entry.id));
  if (!resolution.ok) throw new Error(`unknown entries ${resolution.unknown}`);
  for (const file of resolution.files) {
    const target = path.join(dir, REGISTRY_DIR, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.content);
  }
  return dir;
}

const attribute = (prop: string, value: unknown) => `${prop}={${JSON.stringify(value)}}`;

/** Each piece variant rendered with its starter text, variant props and samples, as the Whiteboard shows it. */
function pieceRenders(entries: CatalogEntry[]): Record<string, string> {
  const files: Record<string, string> = {};
  for (const entry of entries) {
    const piece = entry.piece;
    if (!piece) continue;
    const module = `@/${REGISTRY_DIR}/${piece.file.replace(/\.tsx?$/, "")}`;
    for (const variant of piece.variants) {
      const props = { ...piece.samples, ...variant.props, ...piece.defaults, ...variant.defaults };
      files[`pieces/${entry.id}-${variant.id}.tsx`] =
        `import { ${piece.component} } from "${module}";\n\n` +
        `export function Piece() {\n  return <${piece.component} ${Object.entries(props).map(([k, v]) => attribute(k, v)).join(" ")} />;\n}\n`;
    }
  }
  return files;
}

describe("type-checking the catalog against React, Recharts and lucide-react", () => {
  test("reports a deliberate type error (the check really compiles)", () => {
    const dir = installedCatalog();
    fs.mkdirSync(path.join(dir, "pieces"));
    fs.writeFileSync(
      path.join(dir, "pieces", "broken.tsx"),
      `import { PieChartCard } from "@/components/acaraje/charts/pie-chart";\nexport const x = <PieChartCard title="T" data={[{ label: "A", value: "many" }]} />;\n`,
    );
    expect(typeCheckReact(dir, ["pieces/**/*.tsx"])).toContain("error TS2322");
  });

  test("every entry file, usage example and piece variant compiles in strict mode", () => {
    const entries = loadCatalog();
    const dir = installedCatalog(entries);
    const extra: Record<string, string> = { ...pieceRenders(entries) };
    for (const entry of entries) extra[`examples/${entry.id}.tsx`] = entry.example;
    for (const [file, content] of Object.entries(extra)) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), content);
    }
    expect(Object.keys(extra).filter((file) => file.startsWith("pieces/")).length).toBeGreaterThanOrEqual(5);

    expect(typeCheckReact(dir, [`${REGISTRY_DIR}/**/*.ts`, `${REGISTRY_DIR}/**/*.tsx`, "examples/**/*.tsx", "pieces/**/*.tsx"])).toBe("");
  });
});

describe("the Enrollment Overview starter pieces", () => {
  const dir = installedCatalog();
  const stubs = {
    recharts: rechartsHost,
    "lucide-react": hostModule("ArrowUpRight", "ArrowDownRight", "Minus", "Users"),
    "@/lib/utils": { cn: (...classes: unknown[]) => classes.filter(Boolean).join(" ") },
    "@/components/ui/card": hostModule("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
    "@/components/ui/skeleton": hostModule("Skeleton"),
    "@/components/ui/tabs": hostModule("Tabs", "TabsContent", "TabsList", "TabsTrigger"),
  };
  const load = (file: string) => loadRegistryModule(dir, `${REGISTRY_DIR}/${file}`, stubs);
  const byType = (type: string) => (element: Element) => element.type === type;
  const piece = (id: string) => loadCatalog().find((entry) => entry.id === id)!.piece!;

  test("Total Students shows the grouped value, the change and its comparison", () => {
    const { MetricCard } = load("cards/metric-card.tsx");
    const { defaults, samples } = piece("metric-card");
    const tree = render(MetricCard, { ...samples, ...defaults });
    expect(textOf(tree)).toBe("Total Students1,284+4.2%vs. last termEnrolled across all programs");
    expect(findAll(tree, byType("ArrowUpRight"))).toHaveLength(1);
    expect(findAll(tree, (e) => String(e.props.className).includes("text-success"))).toHaveLength(1);
  });

  test("a decrease reads as negative unless a decrease is the good outcome", () => {
    const { MetricCard } = load("cards/metric-card.tsx");
    const down = render(MetricCard, { title: "Absences", value: 12, change: -3 });
    expect(findAll(down, (e) => String(e.props.className).includes("text-destructive"))).toHaveLength(1);
    const good = render(MetricCard, { title: "Absences", value: 12, change: -3, invertChange: true });
    expect(findAll(good, (e) => String(e.props.className).includes("text-success"))).toHaveLength(1);
  });

  test("Students by Subject lists every slice with its value and share, and the donut shows the total", () => {
    const { PieChartCard } = load("charts/pie-chart.tsx");
    const { defaults, samples, variants } = piece("pie-chart");
    const pie = render(PieChartCard, { ...samples, ...variants[0].props, ...defaults });
    expect(findAll(pie, byType("CardTitle")).map((e) => textOf(e))).toEqual(["Students by Subject"]);
    expect(findAll(pie, byType("li")).map((e) => textOf(e))).toEqual([
      "Entry 148 · 42.1%",
      "Entry 232 · 28.1%",
      "Entry 320 · 17.5%",
      "Entry 414 · 12.3%",
    ]);
    expect(findAll(pie, byType("Pie"))[0].props.innerRadius).toBe(0);
    expect(findAll(pie, byType("Cell")).map((e) => e.props.fill)).toEqual([
      "hsl(var(--chart-1))",
      "hsl(var(--chart-2))",
      "hsl(var(--chart-3))",
      "hsl(var(--chart-4))",
    ]);

    const donut = render(PieChartCard, { ...samples, ...variants[1].props, ...defaults });
    expect(findAll(donut, byType("Pie"))[0].props.innerRadius).toBe("62%");
    expect(textOf(findAll(donut, (e) => e.props["aria-hidden"] === "true" && String(e.props.className).includes("absolute"))[0])).toBe("114Total");
  });

  test("Enrollment Trend shows the total and change above a line per series", () => {
    const { TrendCard } = load("cards/trend-card.tsx");
    const { defaults, samples } = piece("trend-card");
    const tree = render(TrendCard, { ...samples, ...defaults });
    expect(textOf(findAll(tree, byType("CardTitle"))[0])).toBe("Enrollment Trend");
    expect(textOf(tree)).toContain("586+8.5%vs. last period");
    const lines = findAll(tree, byType("Line"));
    expect(lines.map((line) => [line.props.dataKey, line.props.name, line.props.stroke])).toEqual([
      ["series1", "Series 1", "hsl(var(--chart-1))"],
    ]);
  });

  test("the line chart works on its own, with readable values for assistive technology", () => {
    const { LineChart } = load("charts/line-chart.tsx");
    const tree = render(LineChart, {
      data: [
        { label: "Entry 1", series1: 1200, series2: 3 },
        { label: "Entry 2", series1: 1350 },
      ],
      series: [
        { key: "series1", label: "Series 1" },
        { key: "series2", label: "Series 2", color: "red" },
      ],
      height: 240,
    });
    expect((tree as Element).props.style).toEqual({ height: 240 });
    expect(findAll(tree, byType("Legend"))).toHaveLength(1);
    expect(findAll(tree, byType("Line")).map((line) => line.props.stroke)).toEqual(["hsl(var(--chart-1))", "red"]);
    expect(findAll(tree, byType("li")).map((e) => textOf(e))).toEqual([
      "Entry 1: Series 1 1,200, Series 2 3",
      "Entry 2: Series 1 1,350, Series 2 no value",
    ]);
  });

  const variantProps = (id: string, variantId: string) => {
    const { defaults, samples, variants } = piece(id);
    const variant = variants.find((candidate) => candidate.id === variantId)!;
    return { ...samples, ...variant.props, ...defaults, ...variant.defaults };
  };
  const props = (tree: any, type: string) => findAll(tree, byType(type)).map((e) => e.props);

  test("line variants: several series with a legend, and highlighted points with a labelled target", () => {
    const { LineChartCard } = load("charts/line-chart.tsx");
    const multiple = render(LineChartCard, variantProps("line-chart", "multiple-series"));
    expect(props(multiple, "Line").map((p) => [p.name, p.stroke, p.dot])).toEqual([
      ["Series 1", "hsl(var(--chart-1))", false],
      ["Series 2", "hsl(var(--chart-2))", false],
      ["Series 3", "hsl(var(--chart-3))", false],
    ]);
    expect(props(multiple, "Legend")).toHaveLength(1);

    const highlighted = render(LineChartCard, variantProps("line-chart", "highlighted-points"));
    expect(props(highlighted, "Line")[0].dot).toEqual({ r: 4, fill: "hsl(var(--chart-1))", stroke: "hsl(var(--card))", strokeWidth: 2 });
    expect(props(highlighted, "ReferenceLine").map((p) => [p.y, p.label.value])).toEqual([[500, "Target"]]);
    expect(textOf(findAll(highlighted, byType("figcaption"))[0])).toContain("Target: 500");
    expect(props(highlighted, "Legend")).toHaveLength(0);
  });

  test("area variants: a gradient fill per color, and stacked series sharing one stack", () => {
    const { AreaChartCard } = load("charts/area-chart.tsx");
    const area = render(AreaChartCard, variantProps("area-chart", "area"));
    const [single] = props(area, "Area");
    expect(single.fill).toBe("url(#acaraje-area-hsl-var-chart-1-)");
    expect(single.stackId).toBeUndefined();
    expect(props(area, "linearGradient").map((p) => p.id)).toEqual(["acaraje-area-hsl-var-chart-1-"]);

    const stacked = render(AreaChartCard, variantProps("area-chart", "stacked"));
    expect(props(stacked, "Area").map((p) => p.stackId)).toEqual(["total", "total", "total"]);
    expect(props(stacked, "linearGradient")).toHaveLength(3);
    expect((findAll(stacked, byType("figure"))[0].props["aria-label"])).toBe("Cumulative Enrollment");
  });

  test("the side-by-side comparison gives each measure its own chart and scale, never a second axis", () => {
    const { ComparisonChartCard } = load("charts/comparison-chart.tsx");
    const tree = render(ComparisonChartCard, variantProps("comparison-chart", "side-by-side"));
    const charts = findAll(tree, byType("ComposedChart"));
    expect(charts).toHaveLength(2);
    for (const chart of charts) expect(findAll(chart, byType("YAxis"))).toHaveLength(1);
    expect(props(tree, "Line").map((p) => [p.dataKey, p.stroke])).toEqual([
      ["series1", "hsl(var(--chart-1))"],
      ["series2", "hsl(var(--chart-2))"],
    ]);
    expect(findAll(tree, byType("header")).map((e) => textOf(e))).toEqual(["Series 1586", "Series 295"]);
  });

  test("bar variants keep their encodings: orientation, ranking, groups, stacks and divergence", () => {
    const { BarChartCard } = load("charts/bar-chart.tsx");
    const chart = (variant: string) => findAll(render(BarChartCard, variantProps("bar-chart", variant)), byType("BarChart"))[0];

    const vertical = chart("vertical");
    expect(vertical.props.layout).toBe("horizontal");
    expect(props(vertical, "Bar")[0].radius).toEqual([4, 4, 0, 0]);

    const ranking = chart("horizontal-ranking");
    expect(ranking.props.layout).toBe("vertical");
    expect(ranking.props.data.map((row: any) => row.series1)).toEqual([95, 92, 90, 88, 84]);
    expect(props(ranking, "Bar")[0].radius).toEqual([0, 4, 4, 0]);
    expect(props(ranking, "YAxis")[0].type).toBe("category");

    const grouped = chart("grouped");
    expect(props(grouped, "Bar").map((p) => [p.stackId, p.fill])).toEqual([
      [undefined, "hsl(var(--chart-1))"],
      [undefined, "hsl(var(--chart-2))"],
    ]);
    expect(grouped.props.barGap).toBe(2);

    const stacked = chart("stacked");
    expect(props(stacked, "Bar").map((p) => [p.stackId, p.radius, p.stroke])).toEqual([
      ["total", [0, 0, 0, 0], "hsl(var(--card))"],
      ["total", [0, 0, 0, 0], "hsl(var(--card))"],
      ["total", [4, 4, 0, 0], "hsl(var(--card))"],
    ]);

    const diverging = chart("diverging");
    expect(props(diverging, "Cell").map((p) => p.fill)).toEqual(
      ["chart-1", "chart-2", "chart-1", "chart-2", "chart-1", "chart-2"].map((token) => `hsl(var(--${token}))`),
    );
    expect(props(diverging, "ReferenceLine").map((p) => [p.y, p.stroke])).toEqual([[0, "hsl(var(--muted-foreground))"]]);
    expect(props(diverging, "Legend")).toHaveLength(0);
  });

  test("scatter variants: one group, colored groups with a legend, and bubbles sized by a third measure", () => {
    const { ScatterChartCard } = load("charts/scatter-chart.tsx");
    const scatter = render(ScatterChartCard, variantProps("scatter-chart", "scatter"));
    expect(props(scatter, "Scatter")).toHaveLength(1);
    expect(props(scatter, "ZAxis")[0].range).toEqual([64, 64]);
    expect(props(scatter, "XAxis")[0].label.value).toBe("Study hours");
    expect(props(scatter, "Legend")).toHaveLength(0);
    expect(textOf(findAll(scatter, byType("li"))[0])).toBe(
      "Series 1: Entry 1 (Study hours 2, Exam score 61); Entry 2 (Study hours 3.5, Exam score 68); Entry 3 (Study hours 5, Exam score 72); " +
        "Entry 4 (Study hours 6, Exam score 79); Entry 5 (Study hours 7.5, Exam score 83); Entry 6 (Study hours 9, Exam score 88)",
    );

    const grouped = render(ScatterChartCard, variantProps("scatter-chart", "grouped"));
    expect(props(grouped, "Scatter").map((p) => [p.name, p.fill])).toEqual([
      ["Series 1", "hsl(var(--chart-1))"],
      ["Series 2", "hsl(var(--chart-2))"],
      ["Series 3", "hsl(var(--chart-3))"],
    ]);
    expect(props(grouped, "Legend")).toHaveLength(1);

    const bubble = render(ScatterChartCard, variantProps("scatter-chart", "bubble"));
    expect(props(bubble, "ZAxis")[0]).toMatchObject({ dataKey: "size", range: [64, 640], name: "Size" });
    expect(textOf(findAll(bubble, byType("li"))[0])).toContain("Entry 1 (Study hours 2, Exam score 61, Size 12)");

    const empty = render(ScatterChartCard, { title: "T", xLabel: "x", yLabel: "y", groups: [{ label: "A", points: [] }] });
    expect(textOf(findAll(empty, (e) => e.props.role === "status")[0])).toBe("No data to show yet.");
  });

  test("Admissions Funnel shows each stage's value, share of the first stage and conversion as text", () => {
    const { FunnelChartCard } = load("charts/funnel-chart.tsx");
    const tree = render(FunnelChartCard, variantProps("funnel-chart", "stages"));
    expect(findAll(tree, byType("li")).map((e) => textOf(e))).toEqual([
      "Stage 11,200 · 100%",
      "Stage 2860 · 71.7%71.7% of the previous stage",
      "Stage 3540 · 45%62.8% of the previous stage",
      "Stage 4320 · 26.7%59.3% of the previous stage",
      "Stage 5210 · 17.5%65.6% of the previous stage",
    ]);
    const bars = findAll(tree, (e) => e.props.style?.width !== undefined).map((e) => e.props.style.width);
    expect(bars).toEqual(["100%", "71.66666666666667%", "45%", "26.666666666666668%", "17.5%"]);
    expect(findAll(tree, byType("ol"))[0].props["aria-label"]).toBe("Admissions Funnel");
  });

  test("the treemap sizes tiles by value, labels only tiles with room, and lists every share", () => {
    const { TreemapChartCard, TreemapTile } = load("charts/treemap-chart.tsx");
    const tree = render(TreemapChartCard, variantProps("treemap-chart", "proportions"));
    const treemap = props(tree, "Treemap")[0];
    expect(treemap.data.map((tile: any) => [tile.name, tile.size, tile.fill, tile.share])).toEqual([
      ["Entry 1", 420, "hsl(var(--chart-1))", "40%"],
      ["Entry 2", 260, "hsl(var(--chart-2))", "24.8%"],
      ["Entry 3", 180, "hsl(var(--chart-3))", "17.1%"],
      ["Entry 4", 120, "hsl(var(--chart-4))", "11.4%"],
      ["Entry 5", 70, "hsl(var(--chart-5))", "6.7%"],
    ]);
    expect(findAll(tree, byType("li")).map((e) => textOf(e))[0]).toBe("Entry 1: 420 (40%)");

    const roomy = render(TreemapTile, { x: 0, y: 0, width: 120, height: 60, name: "Entry 1", value: 420, fill: "red", share: "40.4%" });
    expect(findAll(roomy, byType("text")).map((e) => textOf(e))).toEqual(["Entry 1", "420 · 40.4%"]);
    const small = render(TreemapTile, { x: 0, y: 0, width: 40, height: 60, name: "Entry 5", value: 70, fill: "red" });
    expect(findAll(small, byType("text"))).toHaveLength(0);
    expect(props(small, "rect")[0]).toMatchObject({ stroke: "hsl(var(--card))", strokeWidth: 2 });
  });

  test("the calendar shows a full year, including weekends and missing days in leap years", () => {
    const { CalendarHeatmapCard, CalendarHeatmap } = load("charts/calendar-heatmap.tsx");
    const tree = render(CalendarHeatmapCard, variantProps("calendar-heatmap", "full-year"));
    const dates = findAll(tree, e => e.props["data-date"] !== undefined).map(e => e.props["data-date"]);
    expect(dates).toHaveLength(365);
    expect(dates[0]).toBe("2026-01-01");
    expect(dates[364]).toBe("2026-12-31");
    expect(textOf(tree)).toContain("JanFebMarAprMayJunJulAugSepOctNovDec");
    const leap = render(CalendarHeatmap, { year: 2024, days: [{ date: "2024-02-29", value: 1 }] });
    expect(findAll(leap, e => e.props["data-date"] !== undefined)).toHaveLength(366);
  });

  test("Daily Attendance lays school days out by week, shades them in one hue and lists every value", () => {
    const { CalendarHeatmapCard } = load("charts/calendar-heatmap.tsx");
    const tree = render(CalendarHeatmapCard, variantProps("calendar-heatmap", "school-days"));
    const cells = findAll(tree, (e) => e.props["data-date"] !== undefined);
    // Weekdays from January through December, without adjacent years.
    expect(cells).toHaveLength(261);
    expect(cells.slice(0, 6).map((e) => e.props["data-date"])).toEqual(["2026-01-01", "2026-01-02", "2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"]);
    expect(cells[0].props.title).toBe("Thu, Jan 1, 2026: Attendance 82");
    const shades = new Set(cells.map((e) => e.props.style.background));
    expect([...shades].every((shade) => /^hsl\(var\(--chart-1\) \/ [0-9.]+\)$/.test(shade))).toBe(true);
    expect(shades.size).toBe(4);
    expect(findAll(tree, byType("li"))).toHaveLength(261);
    expect(textOf(findAll(tree, byType("li"))[1])).toBe("Fri, Jan 2, 2026: Attendance 89");
    // The scale's ends are labelled with the lowest and highest values.
    expect(textOf(tree)).toContain("8298");

    const { CalendarHeatmap } = load("charts/calendar-heatmap.tsx");
    const week = render(CalendarHeatmap, { days: [{ date: "2026-03-04", value: 3 }, { date: "2026-03-08", value: 5 }] });
    const all = findAll(week, (e) => e.props["data-date"] !== undefined);
    expect(all.map((e) => e.props["data-date"])).toEqual(["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07", "2026-03-08"]);
    expect(all.map((e) => e.props.style.background)).toEqual([
      "hsl(var(--muted))", "hsl(var(--muted))", "hsl(var(--chart-1) / 0.20)", "hsl(var(--muted))",
      "hsl(var(--muted))", "hsl(var(--muted))", "hsl(var(--chart-1) / 1.00)",
    ]);
  });

  test("Skills Assessment draws one radar per series over shared category axes", () => {
    const { RadarChartCard } = load("charts/radar-chart.tsx");
    const tree = render(RadarChartCard, variantProps("radar-chart", "categories"));
    expect(props(tree, "Radar").map((p) => [p.dataKey, p.name, p.stroke])).toEqual([
      ["series1", "Series 1", "hsl(var(--chart-1))"],
      ["series2", "Series 2", "hsl(var(--chart-2))"],
    ]);
    expect(props(tree, "PolarAngleAxis")[0].dataKey).toBe("label");
    expect(props(tree, "Legend")).toHaveLength(1);
    expect(textOf(findAll(tree, byType("li"))[0])).toBe("Entry 1: Series 1 78, Series 2 70");
  });

  test("Recent Activity lists each event with initials, description and time, and scrolls when long", () => {
    const { ActivityFeedCard } = load("cards/activity-feed.tsx");
    const tree = render(ActivityFeedCard, variantProps("activity-feed", "compact-list"));
    const rows = findAll(tree, byType("li"));
    expect(rows).toHaveLength(8);
    expect(textOf(rows[0])).toBe("E1Entry 1Stage 12 min ago");
    expect(findAll(rows[0], byType("time")).map((e) => textOf(e))).toEqual(["2 min ago"]);
    expect(findAll(tree, byType("ul"))[0].props["aria-label"]).toBe("Recent Activity");

    const items = Array.from({ length: 40 }, (_, index) => ({ title: `Entry ${index + 1}`, time: "Today" }));
    const long = render(ActivityFeedCard, { title: "Recent Activity", items, hideAvatars: true });
    expect(findAll(long, byType("li"))).toHaveLength(40);
    expect(findAll(long, (e) => String(e.props["aria-hidden"]) === "true" && String(e.props.className).includes("rounded-full"))).toHaveLength(0);
    expect(findAll(long, byType("CardContent"))[0].props.className).toContain("overflow-y-auto");

    const empty = render(ActivityFeedCard, { title: "Recent Activity", items: [] });
    expect(textOf(findAll(empty, (e) => e.props.role === "status")[0])).toBe("No activity yet.");
  });

  test("Student Profile shows the initials, name, subtitle, three stats and labelled details", () => {
    const { ProfileCard } = load("cards/profile-card.tsx");
    const tree = render(ProfileCard, variantProps("profile-card", "stats-and-details"));
    expect(textOf(findAll(tree, byType("CardTitle"))[0])).toBe("Student Profile");
    const lists = findAll(tree, byType("dl"));
    expect(findAll(lists[0], byType("div")).map((e) => [textOf(findAll(e, byType("dt"))[0]), textOf(findAll(e, byType("dd"))[0])])).toEqual([
      ["Series 1", "92"],
      ["Series 2", "4"],
      ["Series 3", "18"],
    ]);
    expect(findAll(lists[1], byType("dt")).map((e) => textOf(e))).toEqual(["Entry 2", "Entry 3", "Entry 4"]);
    expect(textOf(tree)).toContain("E1Entry 1Stage 1 · Series 1");

    const { initials } = load("shared/item-list.tsx");
    expect(["Entry 12", "Ada Lovelace", "  ", "Ana Maria Souza"].map(initials)).toEqual(["E1", "AL", "?", "AS"]);
  });

  const chartTypes = (tree: any) => findAll(tree, (e) => ["AreaChart", "LineChart", "BarChart", "PieChart"].includes(e.type)).map((e) => e.type);

  test("Metrics and Trend shows its metrics above the trend, drawn as the chosen chart", () => {
    const { MetricsTrendBlock } = load("blocks/metrics-trend-block.tsx");
    const area = render(MetricsTrendBlock, variantProps("metrics-trend-block", "area-trend"));
    expect(findAll(area, byType("dt")).map((e) => textOf(e))).toEqual(["Entry 1", "Entry 2", "Entry 3"]);
    expect(findAll(area, byType("div")).filter((e) => findAll(e, byType("dt")).length === 1).map((e) => textOf(e))).toEqual([
      "Entry 11,284+4.2%",
      "Entry 2586+8.5%",
      "Entry 392.4-1.2%",
    ]);
    expect(chartTypes(area)).toEqual(["AreaChart"]);
    expect(chartTypes(render(MetricsTrendBlock, variantProps("metrics-trend-block", "line-trend")))).toEqual(["LineChart"]);
    expect(chartTypes(render(MetricsTrendBlock, variantProps("metrics-trend-block", "bar-trend")))).toEqual(["BarChart"]);
  });

  test("Chart and Breakdown pairs a donut or ranking with values and shares, or shows conversion stages", () => {
    const { ChartBreakdownBlock } = load("blocks/chart-breakdown-block.tsx");
    const donut = render(ChartBreakdownBlock, variantProps("chart-breakdown-block", "donut"));
    expect(chartTypes(donut)).toEqual(["PieChart"]);
    expect(props(donut, "Pie")[0].innerRadius).toBe("62%");
    expect(findAll(donut, byType("dt")).map(textOf)).toEqual(["New enrollments", "Withdrawals", "Open seats"]);
    expect(findAll(donut, byType("dd")).map(textOf)).toEqual(["86", "+7.5%", "14", "-12.5%", "150"]);
    expect(textOf(donut)).toContain("12 applications need review before Friday.");
    const records = findAll(donut, byType("table"))[0];
    expect(records.props["aria-label"]).toBe("Recent enrollment changes");
    expect(findAll(records, byType("tr")).slice(1).map(textOf)).toEqual([
      "Mar 26New enrollmentsEntry 1+8",
      "Mar 25Transfers inEntry 3+3",
      "Mar 24WithdrawalsEntry 2-2",
    ]);
    const breakdown = findAll(donut, (e) => e.type === "ul" && e.props["aria-label"] === "Enrollment Breakdown breakdown")[0];
    expect(findAll(breakdown, byType("li")).map((e) => textOf(e))).toEqual([
      "Entry 1420 · 40%",
      "Entry 2260 · 24.8%",
      "Entry 3180 · 17.1%",
      "Entry 4120 · 11.4%",
      "Entry 570 · 6.7%",
    ]);
    // The dots match the slices.
    expect(findAll(breakdown, (e) => e.props.style?.background !== undefined).map((e) => e.props.style.background)).toEqual(
      [1, 2, 3, 4, 5].map((n) => `hsl(var(--chart-${n}))`),
    );

    const ranking = render(ChartBreakdownBlock, { ...variantProps("chart-breakdown-block", "ranking"), items: [{ label: "A", value: 1 }, { label: "B", value: 3 }] });
    expect(findAll(ranking, byType("BarChart"))[0].props.layout).toBe("vertical");
    expect(findAll(ranking, (e) => e.type === "li" && !e.props.key).map((e) => textOf(e)).slice(-2)).toEqual(["B3 · 75%", "A1 · 25%"]);

    const funnel = render(ChartBreakdownBlock, variantProps("chart-breakdown-block", "conversion-stages"));
    expect(chartTypes(funnel)).toEqual([]);
    expect(findAll(funnel, byType("dd")).map(textOf)).toEqual(["1,200", "210", "17.5%"]);
    expect(findAll(funnel, byType("table"))).toHaveLength(1);
    expect(findAll(funnel, byType("ol"))[0].props["aria-label"]).toBe("Enrollment Breakdown");
    expect(textOf(funnel)).toContain("Stage 2860 · 71.7%71.7% of the previous stage");
  });

  test("Chart and Activity sets the trend beside its own scrolling feed", () => {
    const { ChartActivityBlock } = load("blocks/chart-activity-block.tsx");
    const tree = render(ChartActivityBlock, variantProps("chart-activity-block", "line-and-feed"));
    expect(chartTypes(tree)).toEqual(["LineChart"]);
    expect(findAll(tree, byType("dt")).map(textOf)).toEqual(["Enrolled", "New this week", "Pending review"]);
    const feed = findAll(tree, (e) => e.type === "section" && e.props["aria-label"] === "Recent Activity")[0];
    expect(findAll(feed, byType("li"))).toHaveLength(8);
    expect(findAll(feed, (e) => String(e.props.className).includes("overflow-y-auto"))).toHaveLength(1);
    expect(chartTypes(render(ChartActivityBlock, variantProps("chart-activity-block", "bars-and-feed")))).toEqual(["BarChart"]);
  });

  test("Chart and Table shows the same rows as a chart and as a table with a header per series", () => {
    const { ChartTableBlock } = load("blocks/chart-table-block.tsx");
    const tree = render(ChartTableBlock, variantProps("chart-table-block", "bars-and-table"));
    expect(chartTypes(tree)).toEqual(["BarChart"]);
    expect(findAll(tree, byType("dd")).map(textOf)).toEqual(["89.3%", "90%", "3 of 6"]);
    expect(findAll(tree, byType("th")).slice(0, 3).map((e) => textOf(e))).toEqual(["Entry", "This term (%)", "Last term (%)"]);
    expect(findAll(tree, byType("tr")).slice(1, 3).map((e) => textOf(e))).toEqual(["Entry 19289", "Entry 28891"]);
    expect(findAll(tree, byType("thead"))[0].props.className).toContain("sticky");
    expect(chartTypes(render(ChartTableBlock, variantProps("chart-table-block", "lines-and-table")))).toEqual(["LineChart"]);
  });

  test("Tabbed Overview gives each tab its own kind of content, starting on the first", () => {
    const { TabbedOverviewBlock } = load("blocks/tabbed-overview-block.tsx");
    const tree = render(TabbedOverviewBlock, variantProps("tabbed-overview-block", "mixed-tabs"));
    expect(props(tree, "Tabs")[0].defaultValue).toBe("tab-0");
    expect(findAll(tree, byType("TabsTrigger")).map((e) => [e.props.value, textOf(e)])).toEqual([
      ["tab-0", "Trend"],
      ["tab-1", "Metrics"],
      ["tab-2", "Activity"],
    ]);
    const panels = findAll(tree, byType("TabsContent"));
    expect(panels.map((e) => e.props.value)).toEqual(["tab-0", "tab-1", "tab-2"]);
    expect(chartTypes(panels[0])).toEqual(["AreaChart"]);
    expect(findAll(panels[1], byType("dt")).map((e) => textOf(e))).toEqual(["Entry 1", "Entry 2", "Entry 3"]);
    expect(findAll(panels[2], byType("li"))).toHaveLength(5);
  });

  test("composed charts share categories and target markers read a goal from each row", () => {
    const { ComposedChartCard } = load("charts/composed-chart.tsx");
    const input = variantProps("composed-chart", "bars-and-line");
    const chart = render(ComposedChartCard, input);
    expect(props(chart, "Bar")[0].dataKey).toBe("students");
    expect(props(chart, "Line")[0]).toMatchObject({ dataKey: "rate", yAxisId: "line", unit: "%" });
    expect(props(chart, "YAxis")[1].tickFormatter(75)).toBe("75%");
    expect(props(render(ComposedChartCard, { ...input, secondaryAxis: false }), "YAxis")).toHaveLength(1);
    const { BarChartCard } = load("charts/bar-chart.tsx");
    const targets = render(BarChartCard, variantProps("bar-chart", "target-markers"));
    expect(props(targets, "ComposedChart")[0].layout).toBe("vertical");
    expect(props(targets, "Line")[0]).toMatchObject({ dataKey: "target", strokeWidth: 0 });
    expect(textOf(targets)).toContain("Enrolled 85, Target 100");
  });

  test("compact targets retain overachievement and mini gauges fit a single cell", () => {
    const { TargetCard } = load("cards/target-card.tsx");
    expect(piece("target-card").minSize).toEqual({ columns: 2, rows: 1 });
    const target = render(TargetCard, { title: "Goal", value: 125, target: 100 });
    expect(textOf(target)).toContain("125%");
    expect(findAll(target, e => e.props.role === "progressbar")[0].props["aria-valuenow"]).toBe(100);
    expect(textOf(render(TargetCard, { title: "Goal", value: 4, target: 0 }))).toContain("No target set");
    const { MiniGauge } = load("cards/mini-gauge.tsx");
    expect(piece("mini-gauge").minSize).toEqual({ columns: 1, rows: 1 });
    const mini = render(MiniGauge, variantProps("mini-gauge", "compact-ring"));
    expect(props(mini, "circle")[1].strokeDasharray).toBe("92 100");
  });

  test("bar totals and their pie tooltip use the same contributions", () => {
    const { BarChartCard, CompositionTooltip } = load("charts/bar-chart.tsx");
    const input = variantProps("bar-chart", "composition");
    const chart = render(BarChartCard, input);
    const row = props(chart, "BarChart")[0].data[0];
    expect(row.__total).toBe(420);
    expect(props(chart, "Bar")).toHaveLength(1);
    const tip = render(CompositionTooltip, { row, series: input.series });
    expect(textOf(tip)).toContain("42.9%");
    expect(textOf(tip)).toContain("33.3%");
    expect(textOf(render(BarChartCard, variantProps("bar-chart", "percentage-ranking")))).toContain("99%");
  });

  test("distribution tabs and funnel stages show shares of the correct totals", () => {
    const { DistributionChartCard } = load("charts/distribution-chart.tsx");
    const chart = render(DistributionChartCard, variantProps("distribution-chart", "tabbed-donut"));
    expect(props(chart, "TabsTrigger").map(p => p.value)).toEqual(["Program", "Campus"]);
    expect(findAll(chart, byType("table")).map(textOf)).toEqual([expect.stringContaining("35%"), expect.stringContaining("54%")]);
    const { FunnelChartCard } = load("charts/funnel-chart.tsx");
    const funnel = render(FunnelChartCard, variantProps("funnel-chart", "tapered"));
    expect(textOf(funnel)).toContain("Stage 5 · 17.5%");
    expect(findAll(funnel, e => e.props.style?.clipPath?.startsWith("polygon"))).toHaveLength(5);
  });

  test("gauge and ring use the same goal and handle missing and exceeded targets", () => {
    const { ProgressChartCard } = load("charts/progress-chart.tsx");
    const input = variantProps("progress-chart", "gauge");
    const gauge = render(ProgressChartCard, input);
    expect(props(gauge, "line")).toHaveLength(36);
    expect(textOf(gauge)).toContain("78%");
    expect(textOf(render(ProgressChartCard, { ...input, target: 0 }))).toContain("No data");
    expect(textOf(render(ProgressChartCard, { ...input, target: 600 }))).toContain("24 above target");
  });

  test("reports include the period, goal and series summaries", () => {
    const { PerformanceBlock } = load("blocks/performance-block.tsx");
    const periods = render(PerformanceBlock, variantProps("performance-block", "periods"));
    expect(props(periods, "TabsTrigger").map(p => p.value)).toEqual(["7 days", "30 days", "Year"]);
    expect(props(periods, "LineChart").map(p => p.data[0].series1)).toEqual([440, 360, 210]);
    const goal = render(PerformanceBlock, variantProps("performance-block", "goal"));
    expect(props(goal, "circle")[1].strokeDasharray).toBe("78 100");
    const { ChartTableBlock } = load("blocks/chart-table-block.tsx");
    const table = render(ChartTableBlock, variantProps("chart-table-block", "series-summary"));
    expect(props(table, "tr")).toHaveLength(4);
    expect(props(table, "Line")).toHaveLength(3);
  });

  test("a sixth series gets the neutral Other color instead of reusing the first", () => {
    const { chartColor } = load("lib/chart-theme.ts");
    expect([0, 4, 5, 9].map(chartColor)).toEqual([
      "hsl(var(--chart-1))",
      "hsl(var(--chart-5))",
      "hsl(var(--muted-foreground))",
      "hsl(var(--muted-foreground))",
    ]);
  });

  test("cards show loading, error and empty states instead of the chart", () => {
    const { PieChartCard } = load("charts/pie-chart.tsx");
    const loading = render(PieChartCard, { title: "T", data: [{ label: "A", value: 1 }], loading: true });
    expect(findAll(loading, byType("Skeleton"))).toHaveLength(1);
    expect(findAll(loading, byType("Pie"))).toHaveLength(0);

    const failed = render(PieChartCard, { title: "T", data: [], error: "Could not load subjects." });
    expect(textOf(findAll(failed, (e) => e.props.role === "alert")[0])).toBe("Could not load subjects.");

    const empty = render(PieChartCard, { title: "T", data: [] });
    expect(textOf(findAll(empty, (e) => e.props.role === "status")[0])).toBe("No data to show yet.");
  });

  test("chart files are client components; the frame and cards without charts are not", () => {
    const read = (file: string) => fs.readFileSync(path.join(dir, REGISTRY_DIR, file), "utf-8");
    expect(read("charts/line-chart.tsx").startsWith('"use client";\n')).toBe(true);
    for (const chart of ["pie-chart", "cartesian", "area-chart", "comparison-chart", "bar-chart", "scatter-chart", "treemap-chart", "radar-chart"]) {
      expect(read(`charts/${chart}.tsx`).startsWith('"use client";\n')).toBe(true);
    }
    expect(read("cards/metric-card.tsx")).not.toContain("use client");
    // Plain HTML charts render on the server.
    expect(read("charts/funnel-chart.tsx")).not.toContain("use client");
    expect(read("charts/calendar-heatmap.tsx")).not.toContain("use client");
    expect(read("shared/dashboard-card.tsx")).not.toContain("use client");
  });
});
