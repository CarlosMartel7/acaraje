import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../src/registry/catalog";
import { CatalogEntry, REGISTRY_DIR, resolveEntries } from "../src/registry/contract";
import type { Element } from "./helpers/component-harness";
import { findAll, hostModule, loadRegistryModule, render, textOf } from "./helpers/registry-render";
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
      const props = { ...piece.samples, ...variant.props, ...piece.defaults };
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
    recharts: hostModule("Cell", "Pie", "PieChart", "LineChart", "Line", "XAxis", "YAxis", "CartesianGrid", "Tooltip", "Legend", "ResponsiveContainer"),
    "lucide-react": hostModule("ArrowUpRight", "ArrowDownRight", "Minus", "Users"),
    "@/lib/utils": { cn: (...classes: unknown[]) => classes.filter(Boolean).join(" ") },
    "@/components/ui/card": hostModule("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
    "@/components/ui/skeleton": hostModule("Skeleton"),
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
    expect(read("charts/pie-chart.tsx").startsWith('"use client";\n')).toBe(true);
    expect(read("cards/metric-card.tsx")).not.toContain("use client");
    expect(read("shared/dashboard-card.tsx")).not.toContain("use client");
  });
});
