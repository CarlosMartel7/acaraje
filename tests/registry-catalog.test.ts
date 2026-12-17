import { CATALOG_ENTRIES, CATALOG_VERSION, loadCatalog } from "../src/registry/catalog";
import { CatalogEntry, importSpecifiers, resolveEntries, validateCatalog } from "../src/registry/contract";
import { PANEL_PACKAGES } from "../templates/config/package.json";
import packageJson from "../package.json";

const source = (text: string) => () => text;

function entry(overrides: Partial<CatalogEntry> & Pick<CatalogEntry, "id">): CatalogEntry {
  return {
    title: "Title",
    description: "Description",
    files: [{ path: `${overrides.id}.tsx`, write: source(`export function Thing() { return null }\n`) }],
    registryDependencies: [],
    dependencies: {},
    compatibility: { projectFiles: [] },
    ownership: "project",
    example: "<Thing />",
    provenance: { origin: "original", license: "MIT", references: [] },
    ...overrides,
  };
}

const theme = entry({
  id: "chart-theme",
  files: [{ path: "charts/theme.ts", write: source(`import { cn } from "@/lib/utils";\nexport const palette = [cn("a")];\n`) }],
  compatibility: { projectFiles: ["lib/utils.ts"] },
});

const lineChart = entry({
  id: "line-chart",
  files: [
    {
      path: "charts/line-chart.tsx",
      write: source(
        `import { LineChart as Chart } from "recharts";\nimport { palette } from "./theme";\nimport * as React from "react";\n` +
          `export function LineChart() { return <Chart data-palette={palette} /> }\n`,
      ),
    },
  ],
  registryDependencies: ["chart-theme"],
  dependencies: { recharts: "^3.2.1" },
  piece: {
    family: "charts",
    component: "LineChart",
    file: "charts/line-chart.tsx",
    fields: [{ prop: "title", label: "Title" }],
    defaults: { title: "Enrollment Over Time" },
    variants: [{ id: "line", label: "Line", props: {} }],
    samples: { data: [{ label: "Entry 1", value: 1 }] },
    size: { columns: 4, rows: 3 },
    minSize: { columns: 2, rows: 2 },
  },
});

const valid = () => [theme, lineChart];

describe("validateCatalog", () => {
  test("accepts entries whose imports resolve inside the catalog, the project and declared packages", () => {
    expect(validateCatalog(valid(), PANEL_PACKAGES)).toEqual([]);
  });

  test("rejects an entry ID used twice", () => {
    expect(validateCatalog([...valid(), entry({ id: "line-chart", files: [{ path: "other.tsx", write: source("") }] })], PANEL_PACKAGES)).toContain(
      '"line-chart": the entry ID is used more than once',
    );
  });

  test("rejects malformed IDs, unsafe paths and a file claimed by two entries", () => {
    const issues = validateCatalog(
      [
        ...valid(),
        entry({ id: "Bad_Id" }),
        entry({ id: "escape", files: [{ path: "../outside.tsx", write: source("") }] }),
        entry({ id: "copy", files: [{ path: "charts/theme.ts", write: source("") }] }),
      ],
      PANEL_PACKAGES,
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        '"Bad_Id": an entry ID must use lowercase letters, digits and hyphens',
        'escape: "../outside.tsx" must be a relative path with forward slashes and no "." or ".." segments',
        'copy: "charts/theme.ts" is already provided by chart-theme',
      ]),
    );
  });

  test("rejects unknown and cyclic registry dependencies", () => {
    expect(validateCatalog([entry({ id: "a", registryDependencies: ["missing"] })], PANEL_PACKAGES)).toEqual([
      'a: depends on unknown entry "missing"',
    ]);
    expect(
      validateCatalog(
        [entry({ id: "a", registryDependencies: ["b"] }), entry({ id: "b", registryDependencies: ["a"] })],
        PANEL_PACKAGES,
      ),
    ).toEqual(["registry dependencies form a cycle: a → b → a"]);
  });

  test("rejects two ranges for the same package", () => {
    expect(
      validateCatalog([...valid(), entry({ id: "bar-chart", dependencies: { recharts: "^2.0.0" } })], PANEL_PACKAGES),
    ).toContain('bar-chart: dependency "recharts" uses ^2.0.0, but line-chart uses ^3.2.1; use one range per package');
  });

  test("rejects imports that would not resolve in components/acaraje/ or a Whiteboard", () => {
    const withoutDependency = { ...lineChart, registryDependencies: [] };
    const withoutPackage = { ...lineChart, id: "line-two", files: [{ ...lineChart.files[0], path: "charts/line-two.tsx" }], dependencies: {}, piece: undefined };
    const withoutProjectFile = { ...theme, compatibility: { projectFiles: [] } };
    const issues = validateCatalog([withoutProjectFile, withoutDependency, withoutPackage], PANEL_PACKAGES);
    expect(issues).toEqual([
      'chart-theme: charts/theme.ts imports "@/lib/utils"; list the project file in compatibility.projectFiles',
      'line-chart: charts/line-chart.tsx imports "./theme", which is not a file of this entry or of its registry dependencies',
      'line-two: charts/line-two.tsx imports "recharts"; add "recharts" to the entry\'s dependencies',
    ]);
  });

  test("rejects a piece that does not match its own files, fields and grid", () => {
    const broken: CatalogEntry = {
      ...lineChart,
      piece: {
        ...lineChart.piece!,
        component: "PieChart",
        defaults: { title: "Title", subtitle: "Unknown" },
        variants: [],
        samples: { title: "Not data" },
        size: { columns: 9, rows: 2 },
        minSize: { columns: 2, rows: 3 },
      },
    };
    expect(validateCatalog([theme, broken], PANEL_PACKAGES)).toEqual([
      'line-chart: piece.file "charts/line-chart.tsx" does not export PieChart',
      'line-chart: piece.defaults sets "subtitle", which is not an editable field',
      "line-chart: piece.variants must list at least one variant",
      'line-chart: piece.samples: "title" is an editable field, not sample data',
      "line-chart: piece.size.columns must be a whole number from 1 to 8",
      "line-chart: piece.minSize must not exceed size",
    ]);
  });

  test("rejects provenance that is not original or not traceable", () => {
    const issues = validateCatalog(
      [entry({ id: "a", provenance: { origin: "copied" as "original", license: "", references: ["http://example.com"] } })],
      PANEL_PACKAGES,
    );
    expect(issues).toEqual([
      'a: provenance.origin must be "original"',
      "a: provenance.license cannot be empty",
      'a: provenance reference "http://example.com" must be an https URL',
    ]);
  });
});

describe("resolveEntries", () => {
  test("installs registry dependencies first and each file once", () => {
    const result = resolveEntries(valid(), ["line-chart", "chart-theme", "line-chart"]);
    if (!result.ok) throw new Error("expected a resolution");
    expect(result.entries.map((e) => e.id)).toEqual(["chart-theme", "line-chart"]);
    expect(result.files.map((f) => [f.path, f.entryId])).toEqual([
      ["charts/theme.ts", "chart-theme"],
      ["charts/line-chart.tsx", "line-chart"],
    ]);
    expect(result.dependencies).toEqual({ recharts: "^3.2.1" });
    expect(result.projectFiles).toEqual(["lib/utils.ts"]);
  });

  test("reports every unknown ID without resolving anything", () => {
    expect(resolveEntries(valid(), ["line-chart", "nope", "nada", "nope"])).toEqual({ ok: false, unknown: ["nope", "nada"] });
  });
});

test("importSpecifiers finds imports, re-exports and side-effect imports", () => {
  expect(
    importSpecifiers(
      `import React from "react";\nimport type { X } from './x';\nimport "./styles";\nexport { y } from "../y";\nexport * from "z";\nconst lazy = import("lazy");\n`,
    ).sort(),
  ).toEqual(["../y", "./styles", "./x", "lazy", "react", "z"]);
});

test("the bundled catalog is valid and versioned with the CLI", () => {
  expect(loadCatalog()).toBe(CATALOG_ENTRIES);
  expect(CATALOG_VERSION).toBe(packageJson.version);
});

describe("the bundled chart catalog", () => {
  const pieces = CATALOG_ENTRIES.filter((entry) => entry.piece).map((entry) => ({ id: entry.id, piece: entry.piece! }));
  // Props that only restyle a chart. A variant must change how data is encoded or composed, so a
  // different finish is a prop of the same entry, never a new variant or entry.
  const FINISH = new Set(["color", "gradient", "curved", "showGrid", "showLegend", "hideAvatars", "height", "className"]);

  test("offers every agreed cartesian variant", () => {
    const variants = Object.fromEntries(pieces.map(({ id, piece }) => [id, piece.variants.map((variant) => variant.label)]));
    expect(variants["line-chart"]).toEqual(["Line", "Multiple series", "Points and target"]);
    expect(variants["area-chart"]).toEqual(["Area", "Stacked"]);
    expect(variants["comparison-chart"]).toEqual(["Side by side"]);
    expect(variants["distribution-chart"]).toEqual(["Segmented strip", "Tabbed donut"]);
    expect(variants["progress-chart"]).toEqual(["Progress ring", "Segmented gauge"]);
    expect(variants["bar-chart"]).toEqual(["Vertical", "Target markers", "Horizontal ranking", "Grouped", "Stacked", "Diverging", "Totals with pie tooltip", "Percentage ranking"]);
    expect(variants["scatter-chart"]).toEqual(["Scatter", "Grouped", "Grouped bubbles", "Bubble"]);
  });

  test("offers the pie and specialty families with school starter titles", () => {
    const families = Object.fromEntries(
      pieces.filter(({ id }) => ["pie-chart", "funnel-chart", "treemap-chart", "calendar-heatmap", "radar-chart"].includes(id))
        .map(({ id, piece }) => [id, [piece.defaults.title, piece.variants.map((variant) => variant.label)]]),
    );
    expect(families).toEqual({
      "pie-chart": ["Students by Subject", ["Pie", "Donut"]],
      "funnel-chart": ["Admissions Funnel", ["Stages", "Tapered funnel"]],
      "treemap-chart": ["Enrollment by Department", ["Proportions", "Size and intensity"]],
      "calendar-heatmap": ["Daily Attendance", ["Full year", "180-day dot calendar", "School days"]],
      "radar-chart": ["Skills Assessment", ["Categories", "Single profile"]],
    });
  });

  test("offers the Overview blocks with their chart swaps", () => {
    const blocks = pieces.filter(({ piece }) => piece.family === "blocks").map(({ id, piece }) => [id, piece.variants.map((variant) => variant.label)]);
    expect(blocks).toEqual([
      ["metrics-trend-block", ["Area trend", "Line trend", "Bar trend"]],
      ["chart-breakdown-block", ["Donut", "Distribution and contact", "Ranking", "Conversion stages"]],
      ["chart-activity-block", ["Line and feed", "Split, activity and bars", "Bars and feed"]],
      ["chart-table-block", ["Bars and table", "Trend and series summary", "Lines and table"]],
      ["tabbed-overview-block", ["Chart, metrics and list"]],
      ["summary-report-block", ["Weekly activity", "Completion ring", "Conversion trend", "Inflow and outflow", "Area and tabbed list", "Profile and results"]],
      ["performance-block", ["Period comparison", "Trend with side metrics", "Status and stacked history", "Goal and progress meters", "Growth and target"]],
    ]);
  });

  test("no variant differs from its default only in theme or finish", () => {
    for (const { id, piece } of pieces) {
      for (const variant of piece.variants.slice(1)) {
        const encoding = Object.keys(variant.props).filter((prop) => !FINISH.has(prop));
        expect({ id, variant: variant.id, encoding: encoding.length > 0 }).toEqual({ id, variant: variant.id, encoding: true });
      }
    }
  });

  test("no two entries or variants render the same props", () => {
    const seen = new Map<string, string>();
    for (const { id, piece } of pieces) {
      for (const variant of piece.variants) {
        const key = piece.component + JSON.stringify({ ...piece.samples, ...variant.props });
        expect(seen.get(key)).toBeUndefined();
        seen.set(key, `${id}/${variant.id}`);
      }
    }
    expect(new Set(pieces.map(({ piece }) => piece.component)).size).toBe(pieces.length);
  });
});
