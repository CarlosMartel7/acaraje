import fs from "fs";
import os from "os";
import path from "path";

import { loadCatalog } from "../src/registry/catalog";
import { resolveEntries } from "../src/registry/contract";
import { validateDesignConfig } from "../src/shared/design-config";
import { PREVIEW_DIR, generateWhiteboard, whiteboardFiles } from "../src/whiteboard/generate";
import { loadRegistryModule, render, textOf } from "./helpers/registry-render";
import { typeCheckReact, writePanelBase } from "./helpers/registry-type-check";

// spawnSync answers with an empty, successful run: ts-poet's formatter probes the C library through
// it when it loads. execSync (npm install, prisma) never runs for real.
jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execSync: jest.fn(),
  spawnSync: jest.fn(() => ({ status: 0, stdout: "", stderr: "" })),
}));
jest.setTimeout(120000);

const dirs: string[] = [];
const tempDir = (prefix: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
afterAll(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

describe("PANEL.config.whiteboard", () => {
  const design = (panel: Record<string, unknown>) =>
    validateDesignConfig({ PANEL: { config: panel }, DATABASE: { config: { orm: "prisma" } } });

  test("defaults to false and accepts true", () => {
    const omitted = design({});
    const enabled = design({ whiteboard: true });
    expect(omitted.ok && omitted.config.PANEL.config.whiteboard).toBe(false);
    expect(enabled.ok && enabled.config.PANEL.config.whiteboard).toBe(true);
  });

  test("rejects anything but a boolean", () => {
    expect(design({ whiteboard: "yes" })).toEqual({ ok: false, issues: ["PANEL.config.whiteboard: Invalid input: expected boolean, received string"] });
  });
});

describe("a generated Whiteboard instance", () => {
  const dir = tempDir("acaraje-whiteboard-");
  writePanelBase(dir);
  const instance = generateWhiteboard(dir, "school-admin", loadCatalog());
  const folder = path.join(dir, "app", "school-admin", "whiteboard");

  test("lives in one folder under the panel route and reports its URL", () => {
    expect(instance.folder).toBe("app/school-admin/whiteboard");
    expect(instance.route).toBe("/school-admin/whiteboard");
    expect(instance.dependencies).toEqual({ recharts: "^3.11.3", "react-is": "^19.0.0" });
    const written = fs.readdirSync(folder, { recursive: true, encoding: "utf-8" }).filter((file) => fs.statSync(path.join(folder, file)).isFile());
    expect(written.map((file) => file.split(path.sep).join("/")).sort()).toEqual(whiteboardFiles(loadCatalog(), instance.id).map((file) => file.path).sort());
  });

  test("carries preview copies identical to what `component add` installs", () => {
    const resolution = resolveEntries(loadCatalog(), ["metric-card", "pie-chart", "trend-card", "line-chart"]);
    if (!resolution.ok) throw new Error("unresolved");
    for (const file of resolution.files) {
      expect(fs.readFileSync(path.join(folder, PREVIEW_DIR, file.path), "utf-8")).toBe(file.content);
    }
  });

  test("lists every placeable piece with the component it previews", () => {
    const pieces = fs.readFileSync(path.join(folder, PREVIEW_DIR, "pieces.ts"), "utf-8");
    expect(pieces).toContain('import { PieChartCard } from "./charts/pie-chart";');
    expect(pieces).toContain("component: PieChartCard },");
    expect(pieces).not.toContain("dashboard-foundation");
  });

  test("type-checks: guard layout, editor page, piece list and previews", () => {
    expect(typeCheckReact(dir, ["app/**/*.ts", "app/**/*.tsx"])).toBe("");
  });

  test("its layout answers 404 in production and renders its routes in development", () => {
    const notFound = jest.fn(() => {
      throw new Error("NEXT_NOT_FOUND");
    });
    const { default: Layout } = loadRegistryModule(dir, "app/school-admin/whiteboard/layout.tsx", { "next/navigation": { notFound } });
    const env = process.env as Record<string, string | undefined>;
    const tools = env.ACARAJE_DEV_TOOLS;
    const original = env.NODE_ENV;
    try {
      env.ACARAJE_DEV_TOOLS = "true";
      env.NODE_ENV = "production";
      expect(() => render(Layout, { children: "Exported page" })).toThrow("NEXT_NOT_FOUND");
      env.NODE_ENV = "development";
      delete env.ACARAJE_DEV_TOOLS;
      expect(textOf(render(Layout, { children: "Exported page" }))).toBe("Exported page");
      env.ACARAJE_DEV_TOOLS = "false";
      expect(() => render(Layout, { children: "Exported page" })).toThrow("NEXT_NOT_FOUND");
      env.ACARAJE_DEV_TOOLS = "true";
      expect(textOf(render(Layout, { children: "Exported page" }))).toBe("Exported page");
    } finally {
      if (tools === undefined) delete env.ACARAJE_DEV_TOOLS; else env.ACARAJE_DEV_TOOLS = tools;
      env.NODE_ENV = original;
    }
    expect(notFound).toHaveBeenCalledTimes(2);
  });

  test("is never written over an existing folder", () => {
    expect(() => generateWhiteboard(dir, "school-admin", loadCatalog())).toThrow("app/school-admin/whiteboard already exists");
  });
});

describe("acaraje init", () => {
  const SQLITE_SCHEMA = path.join(__dirname, "sampleDBs", "schema.sqlite.sql");

  async function initWith(panel: Record<string, unknown>): Promise<string> {
    const outDir = tempDir("acaraje-init-whiteboard-");
    fs.mkdirSync(path.join(outDir, "database"));
    fs.copyFileSync(SQLITE_SCHEMA, path.join(outDir, "database", "schema.sql"));
    fs.writeFileSync(
      path.join(outDir, "acaraje-design.json"),
      JSON.stringify({ PANEL: { config: { name: "School Admin", ...panel } }, DATABASE: { config: { orm: "pure-sql", provider: "sqlite" } } }),
    );
    jest.resetModules();
    jest.doMock("@clack/prompts", () => ({
      group: jest.fn(() => Promise.resolve({ useDesignFile: true, username: "operator", password: "s3cr3t-pass" })),
      select: jest.fn(),
      intro: jest.fn(),
      outro: jest.fn(),
      cancel: jest.fn(),
      log: { step: jest.fn(), success: jest.fn(), info: jest.fn(), warn: jest.fn() },
    }));
    const originalCwd = process.cwd();
    process.chdir(outDir);
    try {
      await require("../src/commands/init").default({});
    } finally {
      process.chdir(originalCwd);
    }
    return outDir;
  }

  const whiteboard = (dir: string) => path.join(dir, "app", "school-admin", "whiteboard");
  const dependencies = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf-8")).dependencies;

  test("generates the Whiteboard and its chart dependencies when enabled", async () => {
    const dir = await initWith({ whiteboard: true });
    expect(fs.existsSync(path.join(whiteboard(dir), "page.tsx"))).toBe(true);
    expect(dependencies(dir)).toMatchObject({ recharts: "^3.11.3", "react-is": "^19.0.0" });
    const { log } = require("@clack/prompts") as { log: { info: jest.Mock } };
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining("open /school-admin/whiteboard while `npm run dev` runs"));
    // Kept out of the sidebar: navigation never links to it.
    expect(fs.readFileSync(path.join(dir, "components", "sidebar.tsx"), "utf-8")).not.toContain("whiteboard");
  });

  test.each([["disabled", { whiteboard: false }], ["omitted", {}]])("skips it when %s", async (_case, panel) => {
    const dir = await initWith(panel);
    expect(fs.existsSync(whiteboard(dir))).toBe(false);
    expect(dependencies(dir).recharts).toBeUndefined();
    expect(JSON.parse(fs.readFileSync(path.join(dir, "acaraje-design.json"), "utf-8")).PANEL.config.whiteboard).toBe(false);
  });
});
