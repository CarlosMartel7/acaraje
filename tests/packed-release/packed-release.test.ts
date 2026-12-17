/**
 * The Component Registry from the npm artifact. Opt-in, because it packs the CLI, installs the
 * tarball and a generated panel's dependencies (network), and runs `next build` twice:
 *
 *   npm run test:pack
 *
 * It installs the packed CLI into a clean folder and checks the agreed invocations:
 * - `npx acaraje` resolves to the package's `acaraje` bin;
 * - the original `create-acaraje` bin still works.
 *
 * In a generated panel, it then runs the packed `whiteboard add` (twice: whiteboard, whiteboard-1),
 * `component list` (the full v1 catalog), and `component add` of every piece. It exports one
 * page with every piece into the numbered instance and adds a project-owned dashboard outside
 * the Whiteboards.
 *
 * Then the production builds: the panel builds with the Whiteboards, the exported page and the
 * dashboard. After both Whiteboard folders are removed, it builds again.
 */
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../../src/registry/catalog";
import { generatePanel } from "../helpers/full-panel";
import { hostModule, loadRegistryModule, rechartsHost } from "../helpers/registry-render";

const ROOT = path.join(__dirname, "..", "..");
const ENABLED = process.env.npm_lifecycle_event === "test:pack" || process.env.ACARAJE_PACK_CHECK === "1";
const MINUTES = 60 * 1000;

jest.setTimeout(30 * MINUTES);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmp(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-pack-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

function run(command: string, args: string[], cwd: string): { ok: boolean; output: string } {
  try {
    const output = execFileSync(command, args, {
      cwd,
      encoding: "utf-8",
      stdio: "pipe",
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, ACARAJE_DEV_TOOLS: "true", NEXT_TELEMETRY_DISABLED: "1", CI: "1" },
    });
    return { ok: true, output };
  } catch (error: any) {
    if (typeof error?.status !== "number") throw error;
    return { ok: false, output: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

function must(command: string, args: string[], cwd: string): string {
  const result = run(command, args, cwd);
  if (!result.ok) throw new Error(`${command} ${args.join(" ")} failed in ${cwd}:\n${result.output.slice(-4000)}`);
  return result.output;
}

const PANEL = "app/acaraje";
const DASHBOARD = `import { MetricCard } from "@/components/acaraje/cards/metric-card";
import { PieChartCard } from "@/components/acaraje/charts/pie-chart";
import { TabbedOverviewBlock } from "@/components/acaraje/blocks/tabbed-overview-block";

export default function EnrollmentOverviewPage() {
  return (
    <div className="grid grid-cols-1 gap-[16px] p-6 lg:grid-cols-8 lg:auto-rows-[96px]">
      <section className="h-[208px] min-h-0 overflow-hidden lg:col-start-1 lg:col-span-2 lg:row-start-1 lg:row-span-2 lg:h-auto">
        <MetricCard title="Total Students" value={1284} change={4.2} changeLabel="vs. last term" />
      </section>
      <section className="h-[320px] min-h-0 overflow-hidden lg:col-start-3 lg:col-span-4 lg:row-start-1 lg:row-span-3 lg:h-auto">
        <PieChartCard title="Students by Subject" variant="donut" data={[{ label: "Math", value: 48 }, { label: "Art", value: 14 }]} />
      </section>
      <section className="h-[432px] min-h-0 overflow-hidden lg:col-start-1 lg:col-span-6 lg:row-start-4 lg:row-span-4 lg:h-auto">
        <TabbedOverviewBlock
          title="School Overview"
          tabs={[
            { label: "Metrics", type: "metrics", metrics: [{ label: "Students", value: 1284 }] },
            { label: "Activity", type: "list", items: [{ title: "Math", description: "New enrollment", time: "Today" }] },
          ]}
        />
      </section>
    </div>
  );
}
`;

(ENABLED ? describe : describe.skip)("the packed CLI", () => {
  let tarball = "";
  let bin = "";
  const panel = tmp("panel");
  const catalog = loadCatalog();
  const pieceIds = catalog.filter((entry) => entry.piece).map((entry) => entry.id);

  test("packs the bins, the built CLI and its templates", () => {
    must("npm", ["run", "build"], ROOT);
    const out = tmp("tarball");
    const [packed] = JSON.parse(must("npm", ["pack", "--json", "--pack-destination", out], ROOT));
    tarball = path.join(out, packed.filename);
    const files = packed.files.map((file: { path: string }) => file.path);
    expect(files).toContain("dist/index.mjs");
    expect(files).toContain("package.json");

    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf-8"));
    expect(manifest.name).toBe("acaraje");
    expect(manifest.bin).toEqual({ acaraje: "./dist/index.mjs", "create-acaraje": "./dist/index.mjs" });
  });

  test("a clean install answers `npx acaraje` and still answers `create-acaraje`", () => {
    const tool = tmp("tool");
    fs.writeFileSync(path.join(tool, "package.json"), JSON.stringify({ name: "clean-install", private: true }));
    must("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error", tarball], tool);
    // Both names run this package's CLI, with every command the README advertises.
    for (const name of ["acaraje", "create-acaraje"]) {
      const help = must("npx", ["--no-install", name, "--help"], tool);
      expect(help).toContain("Usage: acaraje");
      for (const command of ["init", "design", "update-schema", "component", "whiteboard"]) expect(help).toContain(command);
    }
    bin = path.join(tool, "node_modules", ".bin", "acaraje");
  });

  test("in a generated panel: whiteboard add twice, the full catalog, and component add of every piece", () => {
    generatePanel(panel, "rest");

    expect(must(bin, ["whiteboard", "add"], panel)).toContain("Open /acaraje/whiteboard while `npm run dev` runs.");
    expect(must(bin, ["whiteboard", "add"], panel)).toContain("Open /acaraje/whiteboard-1 while `npm run dev` runs.");

    const listed = must(bin, ["component", "list"], panel);
    for (const entry of catalog) expect(listed).toContain(entry.id);

    must(bin, ["component", "add", ...pieceIds], panel);
    for (const entry of catalog) {
      for (const file of entry.files) expect(fs.existsSync(path.join(panel, "components/acaraje", file.path))).toBe(true);
    }
    // Repeating the install reuses every file.
    expect(must(bin, ["component", "add", ...pieceIds], panel)).not.toContain("Kept your edited file");
  });

  test("the panel builds for production with both Whiteboards, an export of every piece, and the dashboard", () => {
    // One exported page with every piece, written by the instance's own exporter.
    const instance = `${PANEL}/whiteboard-1`;
    const stubs = {
      recharts: rechartsHost,
      "lucide-react": hostModule("ArrowUpRight", "ArrowDownRight", "Minus"),
      "@/lib/utils": { cn: () => "" },
      "@/components/ui/card": hostModule("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
      "@/components/ui/skeleton": hostModule("Skeleton"),
      "@/components/ui/tabs": hostModule("Tabs", "TabsContent", "TabsList", "TabsTrigger"),
    };
    const { PIECES } = loadRegistryModule(panel, `${instance}/_components/pieces.ts`, stubs);
    const { exportPage } = loadRegistryModule(panel, `${instance}/_components/export.ts`, stubs);
    let row = 0;
    const placements = PIECES.map((piece: any, index: number) => {
      const placement = {
        key: `piece-${index}`, pieceId: piece.id, variantId: piece.variants[piece.variants.length - 1].id,
        column: 0, row, columns: piece.size.columns, rows: piece.size.rows, fields: { ...piece.defaults }, note: `Note ${index}`,
      };
      row += piece.size.rows;
      return placement;
    });
    fs.mkdirSync(path.join(panel, instance, "page-1"), { recursive: true });
    fs.writeFileSync(path.join(panel, instance, "page-1", "page.tsx"), exportPage({ placements }, { routeName: "page-1", whiteboardRoute: "/acaraje/whiteboard-1" }));

    fs.mkdirSync(path.join(panel, PANEL, "enrollment-overview"), { recursive: true });
    fs.writeFileSync(path.join(panel, PANEL, "enrollment-overview", "page.tsx"), DASHBOARD);

    must("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error"], panel);
    const built = must(path.join(panel, "node_modules", ".bin", "next"), ["build"], panel);
    expect(built).toContain("/acaraje/enrollment-overview");
    expect(built).toContain("/acaraje/whiteboard-1/page-1");
  });

  test("removing the Whiteboard folders leaves a panel whose dashboard still builds", () => {
    fs.rmSync(path.join(panel, PANEL, "whiteboard"), { recursive: true });
    fs.rmSync(path.join(panel, PANEL, "whiteboard-1"), { recursive: true });
    const built = must(path.join(panel, "node_modules", ".bin", "next"), ["build"], panel);
    expect(built).toContain("/acaraje/enrollment-overview");
    expect(built).not.toContain("whiteboard");
  });
});
