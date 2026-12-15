/**
 * The Whiteboard agent skills (skills/generate-whiteboard.md, skills/whiteboard-to-dashboard.md)
 * tell agents which commands, catalog IDs, files and exports to use. These tests keep those facts
 * true: each one is checked against the CLI, the catalog, and a generated panel with a
 * Whiteboard, for both API layers.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../src/registry/catalog";
import { panelRouteSegment } from "../src/shared/design-config";
import { addWhiteboard } from "../src/whiteboard/add";
import { generatePanel } from "./helpers/full-panel";
import { hostModule, loadRegistryModule, rechartsHost } from "./helpers/registry-render";

const ROOT = path.join(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf-8");
const SKILLS = { generate: read("skills/generate-whiteboard.md"), dashboard: read("skills/whiteboard-to-dashboard.md") };
const BOTH = `${SKILLS.generate}\n${SKILLS.dashboard}`;

/** Every `code span` in a skill. */
const codeSpans = (text: string) => [...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1]);

// geometry.ts reads the piece list, which loads every preview component.
const STUBS = {
  recharts: rechartsHost,
  "lucide-react": hostModule("ArrowUpRight", "ArrowDownRight", "Minus"),
  "@/lib/utils": { cn: () => "" },
  "@/components/ui/card": hostModule("Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"),
  "@/components/ui/skeleton": hostModule("Skeleton"),
  "@/components/ui/tabs": hostModule("Tabs", "TabsContent", "TabsList", "TabsTrigger"),
};

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

test("both skills are listed in AGENTS.md and linked from the README", () => {
  for (const file of ["skills/generate-whiteboard.md", "skills/whiteboard-to-dashboard.md"]) {
    expect(read("AGENTS.md")).toContain(`(${file})`);
    expect(read("README.md")).toContain(`(${file})`);
  }
});

test("every `npx acaraje` command they name is a CLI command", () => {
  const cli = read("src/index.ts");
  const commands = [...BOTH.matchAll(/npx acaraje ([a-z-]+)(?: ([a-z-]+))?/g)].map((match) => [match[1], match[2]]);
  expect(commands.length).toBeGreaterThan(0);
  for (const [command, sub] of commands) {
    expect(cli).toContain(`.command("${command}")`);
    if (sub && ["add", "list"].includes(sub)) expect(cli).toMatch(new RegExp(`\\.command\\("${sub}( <[a-z.]+>)?"\\)`));
  }
});

test("every catalog ID the proposal guide recommends exists", () => {
  const ids = new Set(loadCatalog().map((entry) => entry.id));
  const recommended = codeSpans(SKILLS.generate).filter((span) => /^[a-z]+(-[a-z]+)*-(card|chart|feed|block)$/.test(span));
  expect(recommended.length).toBeGreaterThanOrEqual(10);
  for (const id of recommended) expect(ids).toContain(id);
});

test("the panel folder rule they state matches the CLI's", () => {
  expect(SKILLS.generate).toContain("such as `app/school-admin/`");
  expect(SKILLS.dashboard).toContain("such as `app/school-admin/`");
  expect(panelRouteSegment("School Admin")).toBe("school-admin");
});

describe.each(["rest", "trpc"] as const)("in a generated pure-SQL panel (%s)", (api) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-skills-${api}-`));
  tmpDirs.push(dir);
  const exists = (file: string) => fs.existsSync(path.join(dir, file));
  const source = (file: string) => fs.readFileSync(path.join(dir, file), "utf-8");
  let instance = "";

  beforeAll(() => {
    generatePanel(dir, api);
    const result = addWhiteboard(dir, loadCatalog());
    if (!result.ok) throw new Error(result.reason);
    instance = result.instance.folder;
  });

  test("the instance has the files and exports the generate skill points to", () => {
    expect(instance).toBe("app/acaraje/whiteboard");
    const exporter = source(`${instance}/_components/export.ts`);
    for (const name of ["exportPage", "sectionClasses", "GRID_CLASSES"]) expect(exporter).toMatch(new RegExp(`export (function|const) ${name}\\b`));
    // pieces.ts carries every property the skill tells the agent to read.
    const pieces = source(`${instance}/_components/pieces.ts`);
    for (const property of ["componentName", "module", "fields", "variants", "defaults", "samples", "size", "minSize"]) {
      expect(pieces).toMatch(new RegExp(`\\b${property}\\??:`));
    }
  });

  test("the grid and height they state are the exporter's", () => {
    const { pieceHeight, GRID_GAP, ROW_HEIGHT } = loadRegistryModule(dir, `${instance}/_components/geometry.ts`, STUBS);
    const { GRID_COLUMNS } = loadRegistryModule(dir, `${instance}/_components/pieces.ts`, STUBS);
    expect(GRID_COLUMNS).toBe(8);
    expect(SKILLS.generate).toContain(`rows × ${ROW_HEIGHT} + (rows − 1) × ${GRID_GAP}`);
    for (const rows of [1, 2, 3, 4, 8]) expect(pieceHeight(rows)).toBe(rows * ROW_HEIGHT + (rows - 1) * GRID_GAP);
    expect(SKILLS.generate).toContain(`${GRID_COLUMNS}-column grid`);
    expect(SKILLS.generate).toContain(`past column ${GRID_COLUMNS}`);
  });

  test("the files, helpers and exports the dashboard skill uses exist", () => {
    expect(exists("acaraje-design.json")).toBe(true);
    expect(exists("database/schema.sql")).toBe(true);
    expect(source("lib/db.ts")).toMatch(/export const db\b/);
    expect(exists("proxy.ts")).toBe(true);
    expect(source("lib/auth/require-auth.ts")).toMatch(/export async function requireAuthResponse\b/);
    expect(source("lib/acaraje-routes.ts")).toMatch(/export function acarajePath\b/);
    expect(source("components/sidebar.tsx")).toContain("<NavLink href={acarajePath(");
    expect(exists("components/ui/skeleton.tsx")).toBe(true);
    expect(fs.readdirSync(path.join(dir, "app", "api")).length).toBeGreaterThan(0);
    if (api === "trpc") {
      expect(source("server/trpc/init.ts")).toMatch(/export const protectedProcedure\b/);
      expect(source("server/trpc/root.ts")).toMatch(/export const appRouter\b/);
      expect(exists("server/trpc/routers")).toBe(true);
    }
  });
});

test("a Prisma panel's client is the `prisma` export of lib/prisma.ts", () => {
  expect(read("src/steps/generate-crud.ts")).toContain('path.join(libDir, "prisma.ts")');
  expect(require("../templates/lib/prisma").default().toString()).toMatch(/export const prisma\b/);
  expect(SKILLS.dashboard).toContain("`prisma` from `@/lib/prisma`");
});

test("every chart and card has the loading prop the dashboard skill relies on, and no block does", () => {
  for (const entry of loadCatalog()) {
    if (!entry.piece) continue;
    const main = entry.files.find((file) => file.path === entry.piece!.file)!;
    // The prop itself, or the DashboardCard props that carry it.
    const hasLoading = /\bloading\b/.test(String(main.write()));
    expect([entry.id, hasLoading]).toEqual([entry.id, entry.piece.family !== "blocks"]);
  }
  expect(SKILLS.dashboard).toContain("Every chart and card\nhas a `loading` prop");
});
