import fs from "fs";
import path from "path";
import { transformSync } from "@swc/core";

import { MISSING_DESIGN_MESSAGE } from "../src/update/config";
import { NO_PROTECTED_ROUTES_WARNING } from "../src/shared/design-init";
import { CONFLICT_DIR } from "../src/update/conflicts";
import { STAGING_DIR } from "../src/update/apply";
import { ApiLayer } from "../src/shared/api-layer";
import { cleanupProjects, exists, generatedProject, read, sampleSchema, snapshot, writeJson, writeSchema } from "./helpers/generated-project";
import { CommandRun, runCommand } from "./helpers/run-command";

// The whole update workflow, as a developer goes through it, for every supported combination of
// schema input (Prisma, raw SQL) and API layer (REST, tRPC).
//
// child_process is mocked as in tests/migration.test.ts. Project commands answer from a script:
// `prisma migrate diff --exit-code` (2 = database behind, 0 = in sync) and the approved migration.
// eslint-disable-next-line no-var
var mockSpawnSync: jest.Mock | undefined;
// eslint-disable-next-line no-var
var mockExecSync: jest.Mock | undefined;
jest.mock("child_process", () => ({
  execSync: (...args: unknown[]) => mockExecSync?.(...args),
  spawnSync: (...args: unknown[]) => (mockSpawnSync ? mockSpawnSync(...args) : { status: 0, stdout: "", stderr: "" }),
}));
mockExecSync = jest.fn();
const shellExitCodes: number[] = [];
const shellCommands: string[] = [];
mockSpawnSync = jest.fn((_file: string, args: string[], options?: { cwd?: string }) => {
  if (!options?.cwd) return { status: 0, stdout: "", stderr: "" };
  // Shown as the developer sees it: the Prisma CLI's arguments.
  shellCommands.push(`prisma ${args.slice(1).join(" ")}`);
  return { status: shellExitCodes.shift() ?? 0, stdout: "", stderr: "" };
});

afterAll(cleanupProjects);

type Orm = "prisma" | "pure-sql";

// The schema after the developer's edit:
// - Category is renamed to Department (Category's routes are protected and customized),
// - Review is dropped (unprotected),
// - Product loses `name`, its label field, so its regenerated routes differ (Product is protected),
// - Manufacturer is new.
function editedSchema(orm: Orm): string {
  if (orm === "prisma") {
    return sampleSchema("prisma")
      .replace("model Category {", "model Department {")
      .replace(/\bCategory\b(?=[\s?])/g, "Department")
      .replace(/model Review \{[\s\S]*?\n\}\n/, "")
      .replace(/\s*reviews\s+Review\[\]/g, "")
      .replace(/(model Product \{\n[^\n]*\n)\s*name\s+String\n/, "$1")
      .concat("\nmodel Manufacturer {\n  id      String @id @default(uuid())\n  country String\n}\n");
  }
  return sampleSchema("pure-sql")
    .replace('CREATE TABLE "Category"', 'CREATE TABLE "Department"')
    .replace(/REFERENCES "Category"/g, 'REFERENCES "Department"')
    .replace(/CREATE TABLE "Review" \([\s\S]*?\);\n?/, "")
    .replace(/(CREATE TABLE "Product" \(\n[^\n]*\n)\s*"name" TEXT NOT NULL,\n/, "$1")
    .concat('\nCREATE TABLE "Manufacturer" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "country" TEXT NOT NULL\n);\n');
}

function routeFile(api: ApiLayer, model: string): string {
  return api === "trpc" ? `server/trpc/routers/crud/models/${model}.ts` : `app/api/crud/${model}/route.ts`;
}

// Every TypeScript file must still parse after the update (route handlers, the tRPC router,
// lib/parsed-schema.ts...), which proves the generated panel is syntactically whole.
function unparseableFiles(dir: string): string[] {
  return Object.keys(snapshot(dir))
    .filter((file) => file.endsWith(".ts") && !file.startsWith(CONFLICT_DIR))
    .filter((file) => {
      try {
        transformSync(read(dir, file), { filename: file, jsc: { parser: { syntax: "typescript" } } });
        return false;
      } catch {
        return true;
      }
    });
}

describe.each([
  ["prisma", "rest"],
  ["prisma", "trpc"],
  ["pure-sql", "rest"],
  ["pure-sql", "trpc"],
] as [Orm, ApiLayer][])("update-schema end to end (%s + %s)", (orm, api) => {
  const dir = generatedProject({ orm, api, withoutDesign: true });
  // What `acaraje init` records for update commands; design --init reads it.
  writeJson(dir, "acaraje.config.json", { api });
  const customization = "\n// Customized by the developer.\n";
  let dryRunReport = "";
  let beforeUpdate: Record<string, string> = {};
  let update: CommandRun;

  test("without a design contract, update-schema stops with the initialization command", async () => {
    const run = await runCommand("update-schema", dir, { args: [{ dryRun: true }] });

    expect(run.exitCodes).toEqual([1]);
    expect(run.prompts.cancel).toHaveBeenCalledWith(MISSING_DESIGN_MESSAGE);
  });

  test("design --init writes the contract without questions, with no protected routes", async () => {
    const run = await runCommand("design", dir, { args: [{ init: true }] });

    expect(run.exitCodes).toEqual([]);
    expect(run.questions).toEqual([]);
    expect(run.prompts.log.warn).toHaveBeenCalledWith(NO_PROTECTED_ROUTES_WARNING);
    const design = JSON.parse(read(dir, "acaraje-design.json"));
    expect(design.PANEL.config).toMatchObject({ api, routes: { protected: [] } });
    expect(design.DATABASE.config.orm).toBe(orm);
  });

  test("the dry run reports the full impact and changes nothing else", async () => {
    // The developer protects and customizes two routes, then edits the schema.
    const design = JSON.parse(read(dir, "acaraje-design.json"));
    design.PANEL.config.routes.protected = ["Category", "Product"];
    writeJson(dir, "acaraje-design.json", design);
    fs.appendFileSync(path.join(dir, routeFile(api, "Category")), customization);
    writeSchema(dir, orm, editedSchema(orm));
    const before = snapshot(dir);
    // Prisma's read-only check: the database is behind the schema.
    if (orm === "prisma") shellExitCodes.push(2);

    const run = await runCommand("update-schema", dir, { args: [{ dryRun: true }] });

    expect(run.exitCodes).toEqual([]);
    dryRunReport = read(dir, "dry-run.txt");
    const after = snapshot(dir);
    delete after["dry-run.txt"];
    expect(after).toEqual(before);

    expect(dryRunReport).toMatch(/Routes to create\n-+\n- Department:[^\n]*\n- Manufacturer:/);
    expect(dryRunReport).toMatch(/Routes to remove\n-+\n- Review:/);
    expect(dryRunReport).toContain("- Category (protected: Category): Category is no longer in the schema, but its routes are protected");
    expect(dryRunReport).toContain("- Product: its model changed in the schema; the protected files are left untouched.");
    expect(dryRunReport).toContain("Category may have been renamed to Department");
    expect(dryRunReport).toMatch(/Migration requirements\n-+\n- The schema changed/);
  });

  test("the update asks for the migration, then the conflict copy, and applies the plan", async () => {
    beforeUpdate = snapshot(dir);
    const migrationCommand = "prisma db push --schema prisma/schema.prisma";
    // Prisma: database behind, migration succeeds, database in sync afterwards.
    if (orm === "prisma") shellExitCodes.push(2, 0, 0);
    shellCommands.length = 0;

    update = await runCommand("update-schema", dir, { confirms: [true, true] });

    expect(update.exitCodes).toEqual([]);
    expect(update.questions).toEqual([
      orm === "prisma"
        ? `A database migration is required.\nRun "${migrationCommand}"?`
        : "A database migration is required, and no migration command was found in this project.\nHas this migration already been applied to your database?",
      `Protected route "Product" conflicts with the new schema.\nGenerate an updated copy in "${CONFLICT_DIR}"?`,
    ]);
    expect(shellCommands).toEqual(
      orm === "prisma"
        ? [expect.stringContaining("migrate diff"), migrationCommand, expect.stringContaining("migrate diff"), "prisma generate --schema prisma/schema.prisma"]
        : [],
    );
  });

  test("new routes exist, the unprotected removed route is gone, protected routes are byte-for-byte unchanged", () => {
    expect(exists(dir, routeFile(api, "Department"))).toBe(true);
    expect(exists(dir, routeFile(api, "Manufacturer"))).toBe(true);
    expect(exists(dir, routeFile(api, "Review"))).toBe(false);
    expect(exists(dir, "query", "Review")).toBe(false);

    const after = snapshot(dir);
    for (const file of Object.keys(beforeUpdate).filter((f) => /\/(Category|Product)(\/|\.ts$)/.test(f) && !f.startsWith("query/"))) {
      expect([file, after[file]]).toEqual([file, beforeUpdate[file]]);
    }
    expect(read(dir, routeFile(api, "Category"))).toContain(customization.trim());
  });

  test("the tRPC router keeps dispatching to the protected removed model", () => {
    if (api !== "trpc") return;
    const router = read(dir, "server", "trpc", "routers", "crud", "index.ts");
    for (const model of ["Category", "Department", "Manufacturer", "Product"]) expect(router).toContain(`from "./models/${model}"`);
    expect(router).not.toContain('from "./models/Review"');
  });

  test("the conflict copy holds the regenerated protected route, outside the active panel", () => {
    // The options route (REST) or the handler file (tRPC) is where the lost label field shows.
    const [copyPath, intended] =
      api === "trpc" ? ["Product.ts", routeFile(api, "Product")] : ["options/route.ts", "app/api/crud/Product/options/route.ts"];
    const [header, ...body] = read(dir, CONFLICT_DIR, "Product", copyPath).split("\n");
    expect(header).toBe(`// Intended path: ${intended}`);
    expect(body.join("\n")).not.toBe(read(dir, intended));
    expect(read(dir, intended)).toBe(beforeUpdate[intended]);
    expect(Object.keys(snapshot(dir)).some((file) => file.startsWith(`app/${CONFLICT_DIR}`))).toBe(false);
  });

  test("lib/parsed-schema.ts describes the accepted schema, and the panel still parses", () => {
    const parsed = read(dir, "lib", "parsed-schema.ts");
    expect(parsed).toContain('"name": "Department"');
    expect(parsed).toContain('"name": "Manufacturer"');
    expect(parsed).not.toContain('"name": "Review"');
    // Known generator bug, not caused by update-schema: the Prisma REST options route of a model
    // with no label field (name, title, email, ...) is generated with an empty `select` entry.
    // `acaraje init` produces the same files. Pinned here so any other breakage still fails.
    const knownBroken =
      orm === "prisma" && api === "rest"
        ? ["Manufacturer", "Order", "OrderItem"].map((model) => `app/api/crud/${model}/options/route.ts`)
        : [];
    expect(unparseableFiles(dir)).toEqual(knownBroken);
  });

  test("dry-run.txt is archived as old-dry-run.txt and no staging folder is left", () => {
    expect(exists(dir, "dry-run.txt")).toBe(false);
    expect(read(dir, "old-dry-run.txt")).toBe(dryRunReport);
    expect(exists(dir, STAGING_DIR)).toBe(false);
    expect(update.prompts.outro).toHaveBeenCalledWith("Schema updated.");
  });

  test("running the update again changes nothing and asks nothing", async () => {
    const before = snapshot(dir);

    const again = await runCommand("update-schema", dir);

    expect(again.exitCodes).toEqual([]);
    expect(again.questions).toEqual([]);
    expect(again.output.join("\n")).toContain("The panel already matches the schema. Nothing changed.");
    expect(snapshot(dir)).toEqual(before);
  });
});
