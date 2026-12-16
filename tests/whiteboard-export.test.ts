import fs from "fs";
import os from "os";
import path from "path";
import { transformSync } from "@swc/core";

import { loadCatalog } from "../src/registry/catalog";
import { generateWhiteboard, nextWhiteboardFolder } from "../src/whiteboard/generate";
import type { Element } from "./helpers/component-harness";
import { findAll, hostModule, loadRegistryModule, render, textOf, rechartsHost } from "./helpers/registry-render";
import { typeCheckReact, writePanelBase } from "./helpers/registry-type-check";

jest.setTimeout(120000);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-whiteboard-export-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
writePanelBase(dir);
const panelDir = path.join(dir, "app", "school-admin");
fs.mkdirSync(panelDir, { recursive: true });
generateWhiteboard(dir, "school-admin", loadCatalog());
generateWhiteboard(dir, "school-admin", loadCatalog(), nextWhiteboardFolder(panelDir));

const stubs = {
  recharts: rechartsHost,
  "lucide-react": hostModule("ArrowUpRight", "ArrowDownRight", "Minus"),
  "@/lib/utils": { cn: (...classes: unknown[]) => classes.filter(Boolean).join(" ") },
  "@/components/ui/card": hostModule("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
  "@/components/ui/skeleton": hostModule("Skeleton"),
  "@/components/ui/tabs": hostModule("Tabs", "TabsContent", "TabsList", "TabsTrigger"),
};
const exporter = (instance: string) => loadRegistryModule(dir, `app/school-admin/${instance}/_components/export.ts`, stubs);

// The Enrollment Overview, with text that is awkward in TSX: quotes, a backslash, braces, angle
// brackets, an entity, a newline, and a note that tries to close its comment.
const SCHOOL_BOARD = {
  placements: [
    {
      key: "piece-3", pieceId: "trend-card", variantId: "total-and-line", column: 0, row: 2, columns: 4, rows: 3,
      fields: { title: "Enrollment Trend", description: "Line 1\nLine 2", changeLabel: "vs. last period" },
      note: "Weekly totals from enrollments.\nUse the last 12 weeks.",
    },
    {
      key: "piece-1", pieceId: "metric-card", variantId: "number", column: 0, row: 0, columns: 2, rows: 2,
      fields: { title: "Total Students", description: 'He said "hi" & left \\ {braces} <tag>', changeLabel: "vs. last term" },
      note: "Count students with an active enrollment */ not a comment end",
    },
    {
      key: "piece-2", pieceId: "pie-chart", variantId: "donut", column: 2, row: 0, columns: 4, rows: 2,
      fields: { title: "Students by Subject", description: "Current enrollment by subject" },
      note: "",
    },
  ],
};

const exportSchool = (instance = "whiteboard") =>
  exporter(instance).exportPage(SCHOOL_BOARD, { routeName: "page-1", whiteboardRoute: `/school-admin/${instance}` }) as string;

test("emits one page: relative imports, the used samples, variants, text and adjacent notes", () => {
  const source = exportSchool();
  expect(source).toContain('import { MetricCard } from "../_components/cards/metric-card";');
  expect(source).toContain('import { PieChartCard } from "../_components/charts/pie-chart";');
  expect(source).toContain('import { TrendCard } from "../_components/cards/trend-card";');
  expect(source).toContain("//   npx acaraje component add metric-card pie-chart trend-card");
  expect(source).toContain("export default function Page1() {");
  // Samples become named constants; scalars and variants stay inline.
  expect(source).toContain('import type { ComponentProps } from "react";');
  expect(source).toContain(
    'const studentsBySubjectData: ComponentProps<typeof PieChartCard>["data"] = [\n  { label: "Entry 1", value: 48 },\n  { label: "Entry 2", value: 32 },',
  );
  expect(source).toContain('const enrollmentTrendSeries: ComponentProps<typeof TrendCard>["series"] = [');
  expect(source).toContain('          title="Students by Subject"\n          description="Current enrollment by subject"\n          variant="donut"');
  expect(source).toContain("value={1284}");
  expect(source).toContain('description={"He said \\"hi\\" & left \\\\ {braces} <tag>"}');
  expect(source).toContain('description={"Line 1\\nLine 2"}');
  // Notes sit just above their piece, unable to end the comment early.
  expect(source).toContain(
    '      {/* Agent note — Count students with an active enrollment * / not a comment end */}\n      <section className="h-[208px]',
  );
  expect(source).toContain("      {/* Agent note —\n          Weekly totals from enrollments.\n          Use the last 12 weeks.\n      */}");
  // Only what the page uses is embedded: the line chart's own starter piece is not on the board.
  expect(source).not.toContain("Enrollment Over Time");
});

test("exports the compact metric and sparkline layouts at their minimum sizes", () => {
  const placements = [
    { ...SCHOOL_BOARD.placements[1], columns: 1, rows: 1 },
    { ...SCHOOL_BOARD.placements[0], columns: 1, rows: 2 },
  ];
  const source = exporter("whiteboard").exportPage({ placements }, { routeName: "page-1", whiteboardRoute: "/school-admin/whiteboard" });
  expect(source.match(/compact=\{true\}/g)).toHaveLength(2);
  expect(source).toContain("h-[96px]");
  expect(source).toContain("h-[208px]");
  expect(exportSchool()).not.toContain("compact=");
});

test("lays pieces out on the shared grid: desktop positions and heights, stacked in reading order", () => {
  const source = exportSchool();
  expect(source).toContain('<div className="grid grid-cols-1 gap-[16px] p-6 lg:grid-cols-8 lg:auto-rows-[96px]">');
  const sections = [...source.matchAll(/<section className="([^"]+)">\n\s+<(\w+)/g)].map((m) => [m[2], m[1]]);
  expect(sections).toEqual([
    ["MetricCard", "h-[208px] min-h-0 overflow-hidden lg:col-start-1 lg:col-span-2 lg:row-start-1 lg:row-span-2 lg:h-auto"],
    ["PieChartCard", "h-[208px] min-h-0 overflow-hidden lg:col-start-3 lg:col-span-4 lg:row-start-1 lg:row-span-2 lg:h-auto"],
    ["TrendCard", "h-[320px] min-h-0 overflow-hidden lg:col-start-1 lg:col-span-4 lg:row-start-3 lg:row-span-3 lg:h-auto"],
  ]);
  expect(exporter("whiteboard").sectionClasses({ column: 7, row: 14, columns: 1, rows: 13 })).toBe(
    "h-[1440px] min-h-0 overflow-hidden lg:col-start-8 lg:col-span-1 lg:row-start-[15] lg:row-end-[28] lg:h-auto",
  );
});

test("names constants and the page safely whatever the titles say", () => {
  const { exportPage, pageComponentName } = exporter("whiteboard");
  expect(pageComponentName("page-1")).toBe("Page1");
  expect(pageComponentName("enrollment-overview")).toBe("EnrollmentOverviewPage");
  expect(pageComponentName("2024-report")).toBe("Page2024Report");
  const twice = {
    placements: [0, 4].map((column, i) => ({
      key: `piece-${i}`, pieceId: "pie-chart", variantId: "pie", column, row: 0, columns: 4, rows: 3,
      fields: { title: i === 0 ? "" : "class", description: "" }, note: "",
    })),
  };
  const source = exportPage(twice, { routeName: "page-2", whiteboardRoute: "/school-admin/whiteboard" });
  expect(source).toContain('const pieChartData: ComponentProps<typeof PieChartCard>["data"] = [');
  expect(source).toContain('const classData: ComponentProps<typeof PieChartCard>["data"] = [');
  expect(source).toContain('title=""');
});

test("the exported file type-checks and renders from a preview subroute in base and numbered instances", () => {
  for (const instance of ["whiteboard", "whiteboard-1"]) {
    const file = path.join(panelDir, instance, "page-1", "page.tsx");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, exportSchool(instance));
    // It parses as TSX.
    expect(() => transformSync(fs.readFileSync(file, "utf-8"), { filename: file, jsc: { parser: { syntax: "typescript", tsx: true } } })).not.toThrow();
  }
  expect(typeCheckReact(dir, ["app/school-admin/*/page-1/page.tsx"])).toBe("");

  const { default: Page } = loadRegistryModule(dir, "app/school-admin/whiteboard-1/page-1/page.tsx", stubs);
  const tree = render(Page, {});
  const sections = findAll(tree, (e: Element) => e.type === "section");
  expect(sections.map((section) => textOf(section).slice(0, 19))).toEqual(["Total Students1,284", "Students by Subject", "Enrollment TrendLin"]);
  expect(textOf(tree)).toContain('He said "hi" & left \\ {braces} <tag>');
  expect(findAll(tree, (e) => e.type === "Pie")[0].props.innerRadius).toBe("62%");
  // Notes are comments only.
  expect(textOf(tree)).not.toContain("Agent note");
  expect(textOf(tree)).not.toContain("active enrollment");
});

test("every catalog piece variant exports alone, type-checks and renders its piece", () => {
  const { PIECES } = loadRegistryModule(dir, "app/school-admin/whiteboard-1/_components/pieces.ts", stubs);
  const { exportPage } = exporter("whiteboard-1");
  const routes: [string, string, string][] = [];
  for (const piece of PIECES) {
    for (const variant of piece.variants) {
      const route = `variant-${piece.id}-${variant.id}`;
      const board = {
        placements: [{
          key: "piece-1", pieceId: piece.id, variantId: variant.id, column: 0, row: 0,
          columns: piece.size.columns, rows: piece.size.rows, fields: { ...piece.defaults, ...variant.defaults }, note: "",
        }],
      };
      const file = path.join(panelDir, "whiteboard-1", route, "page.tsx");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, exportPage(board, { routeName: route, whiteboardRoute: "/school-admin/whiteboard-1" }));
      routes.push([route, piece.componentName, variant.defaults?.title ?? piece.defaults.title]);
    }
  }
  expect(routes.length).toBeGreaterThanOrEqual(66);
  expect(typeCheckReact(dir, ["app/school-admin/whiteboard-1/variant-*/page.tsx"])).toBe("");
  for (const [route, componentName, title] of routes) {
    const { default: Page } = loadRegistryModule(dir, `app/school-admin/whiteboard-1/${route}/page.tsx`, stubs);
    const tree = render(Page, {});
    // The piece rendered with its starter title, and the exported section holds exactly it.
    expect([route, textOf(tree).startsWith(title)]).toEqual([route, true]);
    const source = fs.readFileSync(path.join(panelDir, "whiteboard-1", route, "page.tsx"), "utf-8");
    expect([route, source.match(/<section /g)?.length, source.includes(`<${componentName}\n`)]).toEqual([route, 1, true]);
  }
});

test("a block's chart swap is kept in the exported page and draws the swapped chart", () => {
  const { exportPage } = exporter("whiteboard");
  const placement = (variantId: string) => ({
    key: "piece-1", pieceId: "metrics-trend-block", variantId, column: 0, row: 0, columns: 6, rows: 4,
    fields: { title: "Enrollment Overview" }, note: "",
  });
  const charts: string[] = [];
  for (const variant of ["area-trend", "line-trend", "bar-trend"]) {
    const route = `swap-${variant}`;
    const source: string = exportPage({ placements: [placement(variant)] }, { routeName: route, whiteboardRoute: "/school-admin/whiteboard" });
    expect(source.includes('chart="bar"')).toBe(variant === "bar-trend");
    const file = path.join(panelDir, "whiteboard", route, "page.tsx");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);
    const { default: Page } = loadRegistryModule(dir, `app/school-admin/whiteboard/${route}/page.tsx`, stubs);
    const tree = render(Page, {});
    charts.push(findAll(tree, (e: Element) => ["AreaChart", "LineChart", "BarChart"].includes(e.type)).map((e) => e.type).join());
    // The block keeps its metrics whatever the chart.
    expect(findAll(tree, (e: Element) => e.type === "dt").map((e) => textOf(e))).toEqual(["Entry 1", "Entry 2", "Entry 3"]);
  }
  expect(charts).toEqual(["AreaChart", "LineChart", "BarChart"]);
});
