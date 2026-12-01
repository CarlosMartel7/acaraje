import fs from "fs";
import path from "path";

import { MISSING_DESIGN_MESSAGE, loadUpdateConfig } from "../src/update/config";
import { cleanupProjects, generatedProject, snapshot, writeJson } from "./helpers/generated-project";
import { runCommand } from "./helpers/run-command";

jest.mock("child_process", () => ({ execSync: jest.fn() }));

const UPDATE_SCHEMA = "update-schema";

afterAll(cleanupProjects);

describe("loadUpdateConfig", () => {
  test("reports the exact initialization guidance when acaraje-design.json is missing", () => {
    const dir = generatedProject({ orm: "prisma", withoutDesign: true });

    expect(loadUpdateConfig(dir)).toEqual({ ok: false, reason: "missing", message: MISSING_DESIGN_MESSAGE });
    expect(MISSING_DESIGN_MESSAGE).toBe("Please, run 'npx acaraje design --init' to generate a acaraje-design.json");
  });

  test("lists every problem of an invalid design file", () => {
    const dir = generatedProject({ orm: "prisma" });
    writeJson(dir, "acaraje-design.json", { DATABASE: { config: { orm: "prisma" } }, PANEL: { config: { routes: { protected: ["User", "User"] } } } });

    const result = loadUpdateConfig(dir);

    expect(result).toMatchObject({ ok: false, reason: "invalid", issues: ["PANEL.config.routes.protected: Protected routes must not repeat"] });
  });

  test("resolves the schema file, API layer and protected routes from the design", () => {
    const dir = generatedProject({ orm: "pure-sql", api: "trpc", protectedRoutes: ["User", "Product/[id]"] });

    const result = loadUpdateConfig(dir);

    expect(result.ok && result.config).toMatchObject({
      panelName: "Acaraje",
      api: "trpc",
      orm: "pure-sql",
      sqlDialect: "Sqlite",
      schemaFile: path.join(dir, "database", "schema.sql"),
      protectedRoutes: ["User", "Product/[id]"],
    });
  });
});

describe("acaraje update-schema without a design contract", () => {
  test("stops with the exact message before reading the schema or writing anything", async () => {
    const dir = generatedProject({ orm: "prisma", withoutDesign: true });
    const before = snapshot(dir);

    const run = await runCommand(UPDATE_SCHEMA, dir);

    expect(run.exitCodes).toEqual([1]);
    expect(run.prompts.cancel).toHaveBeenCalledWith(MISSING_DESIGN_MESSAGE);
    expect(snapshot(dir)).toEqual(before);
  });

  test("stops on an invalid design file, listing its problems", async () => {
    const dir = generatedProject({ orm: "prisma" });
    writeJson(dir, "acaraje-design.json", { DATABASE: { config: { orm: "drizzle" } } });

    const run = await runCommand(UPDATE_SCHEMA, dir);

    expect(run.exitCodes).toEqual([1]);
    expect(run.output.join("\n")).toMatch(/Cannot use acaraje-design\.json:\n {2}- DATABASE\.config/);
  });
});

describe("acaraje update-schema with a design contract", () => {
  test("reads the schema location and API layer from the design instead of asking", async () => {
    const dir = generatedProject({ orm: "pure-sql", api: "trpc" });
    fs.rmSync(path.join(dir, "server", "trpc", "routers", "crud", "models"), { recursive: true });

    // Answers "proceed without a dry run".
    const run = await runCommand(UPDATE_SCHEMA, dir, { confirms: [true] });

    expect(run.exitCodes).toEqual([]);
    expect(fs.existsSync(path.join(dir, "server", "trpc", "routers", "crud", "models", "User.ts"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "app", "api", "crud"))).toBe(false);
  });
});
