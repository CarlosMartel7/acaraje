import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../src/registry/catalog";
import { REGISTRY_DIR, resolveEntries } from "../src/registry/contract";
import { installComplete, installEntries, rangeFit } from "../src/registry/install";
import { generateComponents } from "../src/steps/generate-components";
import writePackageJson from "../templates/config/package.json";
import { runCommand } from "./helpers/run-command";

const SCHOOL = ["metric-card", "pie-chart", "trend-card"];
const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

/** The parts of a freshly generated panel `component add` depends on: package.json and components/. */
function cleanPanel(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-component-add-"));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, "package.json"), writePackageJson("sqlite").toString());
  generateComponents("School Admin", "rest", dir);
  return dir;
}

const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), "utf-8");
const installed = (dir: string) =>
  fs.readdirSync(path.join(dir, REGISTRY_DIR), { recursive: true, encoding: "utf-8" })
    .filter((file) => fs.statSync(path.join(dir, REGISTRY_DIR, file)).isFile())
    .map((file) => file.split(path.sep).join("/"))
    .sort();

function ok<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`expected success: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

test("installs the school components with their shared files into a clean panel", () => {
  const dir = cleanPanel();
  const result = ok(installEntries(dir, loadCatalog(), SCHOOL));

  expect(result.entries.map((entry) => entry.id)).toEqual(["dashboard-foundation", "metric-card", "pie-chart", "cartesian-foundation", "line-chart", "trend-card"]);
  expect(installed(dir)).toEqual([
    "cards/metric-card.tsx",
    "cards/trend-card.tsx",
    "charts/cartesian.tsx",
    "charts/line-chart.tsx",
    "charts/pie-chart.tsx",
    "lib/chart-theme.ts",
    "lib/format.ts",
    "shared/change-indicator.tsx",
    "shared/dashboard-card.tsx",
  ]);
  expect(result.files.every((file) => file.outcome === "created")).toBe(true);
  const expected = ok(resolveEntries(loadCatalog(), SCHOOL));
  for (const file of expected.files) expect(read(dir, `${REGISTRY_DIR}/${file.path}`)).toBe(file.content);

  expect(result.dependencies).toEqual([
    { name: "react-is", wanted: "^19.0.0", outcome: "added" },
    { name: "recharts", wanted: "^3.11.3", outcome: "added" },
  ]);
  const pkg = JSON.parse(read(dir, "package.json"));
  expect(pkg.dependencies.recharts).toBe("^3.11.3");
  expect(pkg.dependencies.react).toBe("^19.0.0");
  expect(installComplete(result)).toBe(true);
});

test("a repeated install reuses identical files and leaves package.json alone", () => {
  const dir = cleanPanel();
  ok(installEntries(dir, loadCatalog(), SCHOOL));
  const pkgBefore = read(dir, "package.json");

  const again = ok(installEntries(dir, loadCatalog(), ["pie-chart", "metric-card"]));
  expect(again.files.map((file) => file.outcome)).toEqual(Array(again.files.length).fill("reused"));
  expect(again.dependencies.map((dependency) => dependency.outcome)).toEqual(["present", "present"]);
  expect(read(dir, "package.json")).toBe(pkgBefore);
  expect(installComplete(again)).toBe(true);
});

test("an edited destination is reported as a conflict and kept, while the other files install", () => {
  const dir = cleanPanel();
  ok(installEntries(dir, loadCatalog(), ["metric-card"]));
  const edited = `${REGISTRY_DIR}/shared/dashboard-card.tsx`;
  fs.appendFileSync(path.join(dir, edited), "\n// Project-specific tweak\n");
  const content = read(dir, edited);

  const result = ok(installEntries(dir, loadCatalog(), ["pie-chart"]));
  expect(result.files.find((file) => file.path === edited)?.outcome).toBe("conflict");
  expect(result.files.find((file) => file.path === `${REGISTRY_DIR}/charts/pie-chart.tsx`)?.outcome).toBe("created");
  expect(read(dir, edited)).toBe(content);
  expect(installComplete(result)).toBe(false);
});

test("a project range the components may not work with is reported, never rewritten", () => {
  const dir = cleanPanel();
  const pkg = JSON.parse(read(dir, "package.json"));
  pkg.dependencies.recharts = "^2.15.0";
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(pkg, null, 2) + "\n");

  const result = ok(installEntries(dir, loadCatalog(), ["line-chart"]));
  expect(result.dependencies).toEqual([
    { name: "react-is", wanted: "^19.0.0", outcome: "added" },
    { name: "recharts", wanted: "^3.11.3", declared: "^2.15.0", outcome: "incompatible" },
  ]);
  expect(JSON.parse(read(dir, "package.json")).dependencies.recharts).toBe("^2.15.0");
  expect(installComplete(result)).toBe(false);
});

test("installs the funnel and the calendar without a chart library, and the treemap and radar with Recharts", () => {
  const plain = cleanPanel();
  const result = ok(installEntries(plain, loadCatalog(), ["funnel-chart", "calendar-heatmap"]));
  expect(installComplete(result)).toBe(true);
  expect(installed(plain)).toEqual([
    "charts/calendar-heatmap.tsx",
    "charts/funnel-chart.tsx",
    "lib/chart-theme.ts",
    "lib/format.ts",
    "shared/change-indicator.tsx",
    "shared/dashboard-card.tsx",
  ]);
  expect(result.dependencies).toEqual([]);

  const charts = cleanPanel();
  const withRecharts = ok(installEntries(charts, loadCatalog(), ["treemap-chart", "radar-chart"]));
  expect(installComplete(withRecharts)).toBe(true);
  expect(installed(charts)).toEqual(expect.arrayContaining(["charts/cartesian.tsx", "charts/radar-chart.tsx", "charts/treemap-chart.tsx"]));
  expect(withRecharts.dependencies.map((dependency) => [dependency.name, dependency.outcome])).toEqual([
    ["react-is", "added"],
    ["recharts", "added"],
  ]);
});

test("refuses unknown IDs, a folder without package.json and a project without the panel files, writing nothing", () => {
  const dir = cleanPanel();
  expect(installEntries(dir, loadCatalog(), ["pie-chart", "gauge-chart"])).toEqual({
    ok: false,
    reason: expect.stringMatching(/^Unknown component: gauge-chart\. Available: dashboard-foundation, .*\bpie-chart\b/),
  });

  fs.rmSync(path.join(dir, "components", "ui", "skeleton.tsx"));
  expect(installEntries(dir, loadCatalog(), ["metric-card"])).toEqual({
    ok: false,
    reason: expect.stringContaining("missing files the components import through \"@/\": components/ui/skeleton.tsx"),
  });

  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-component-add-"));
  dirs.push(empty);
  expect(installEntries(empty, loadCatalog(), ["metric-card"])).toEqual({ ok: false, reason: expect.stringContaining("No package.json") });
  expect(fs.existsSync(path.join(dir, REGISTRY_DIR))).toBe(false);
  expect(fs.existsSync(path.join(empty, REGISTRY_DIR))).toBe(false);
});

test.each([
  ["^3.11.3", "^3.11.3", "within"],
  ["^3.12.0", "^3.11.3", "within"],
  ["3.12.0", "^3.11.3", "within"],
  ["^0.12.4", "^0.12.0", "within"],
  ["^3.0.0", "^3.11.3", "overlapping"],
  [">=3.11.3", "^3.11.3", "overlapping"],
  ["~3.2.0", "^3.11.3", "disjoint"],
  ["^2.15.0", "^3.11.3", "disjoint"],
  ["^0.12.0", "^0.13.0", "disjoint"],
  ["latest", "^3.11.3", "unknown"],
  ["github:recharts/recharts", "^3.11.3", "unknown"],
])("rangeFit(%s, %s) is %s", (declared, wanted, expected) => {
  expect(rangeFit(declared, wanted)).toBe(expected);
});

describe("acaraje component add", () => {
  test("reports what it installed and prints each requested component's usage", async () => {
    const dir = cleanPanel();
    const run = await runCommand("component", dir, { args: [SCHOOL] });
    expect(run.exitCodes).toEqual([]);
    const output = run.output.join("\n");
    expect(output).toContain("Installing metric-card, pie-chart, trend-card, with dashboard-foundation, cartesian-foundation, line-chart into components/acaraje/.");
    expect(output).toContain("Created:\n  components/acaraje/lib/chart-theme.ts");
    expect(output).toContain("Added to package.json (run `npm install`):\n  react-is@^19.0.0\n  recharts@^3.11.3");
    expect(output).toContain('import { PieChartCard } from "@/components/acaraje/charts/pie-chart";');
  });

  test("exits with an error after a partial install, naming the kept file", async () => {
    const dir = cleanPanel();
    await runCommand("component", dir, { args: [["metric-card"]] });
    fs.appendFileSync(path.join(dir, REGISTRY_DIR, "cards", "metric-card.tsx"), "\n// edited\n");

    const run = await runCommand("component", dir, { args: [["metric-card"]] });
    expect(run.exitCodes).toEqual([1]);
    expect(run.output.join("\n")).toContain("Kept your edited file (differs from the catalog):\n  components/acaraje/cards/metric-card.tsx");
  });
});
