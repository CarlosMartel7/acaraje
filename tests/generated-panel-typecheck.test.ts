import fs from "fs";
import path from "path";

import { ApiLayer } from "../src/shared/api-layer";
import { cleanupProjects, generatedProject, sampleSchema, writeSchema } from "./helpers/generated-project";
import { runCommand } from "./helpers/run-command";
import { typeCheckPanel } from "./helpers/type-check";
import { generateComponents } from "../src/steps/generate-components";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import { generatePresets } from "../src/steps/generate-presets";
import { generateSchemaMetadata } from "../src/steps/generate-metadata";
import { generateTriggers } from "../src/steps/generate-triggers";
import { generateViews } from "../src/steps/generate-views";
import { generateGraphApi, generateGraphConfig } from "../src/graph/generate";
import { readGeneratedSchema } from "../src/update/generated-state";

// The build check for generated panels (PR #14 audit, finding 8): the schema-dependent code must
// type-check both as `acaraje init` writes it and after `acaraje update-schema` has applied a
// schema change, for every combination of schema input and API layer. See tests/helpers/type-check.ts
// for what is compiled and what is stubbed.
//
// Only the commands update-schema runs in the project (database check, `prisma generate`, all via
// spawnSync) are stubbed to succeed. Everything else in child_process stays real — above all
// execFileSync, which starts the TypeScript compiler; mocking it would let the check pass without
// compiling anything.
jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execSync: jest.fn(),
  spawnSync: jest.fn(() => ({ status: 0, stdout: "", stderr: "" })),
}));
jest.setTimeout(120000);

afterAll(cleanupProjects);

type Orm = "prisma" | "pure-sql";

// Adds a model with no label field, drops Review, and changes Product's label field and a type.
function upgradedSchema(orm: Orm): string {
  if (orm === "prisma") {
    return sampleSchema("prisma")
      .replace(/model Review \{[\s\S]*?\n\}\n/, "")
      .replace(/\s*reviews\s+Review\[\]/g, "")
      .replace(/(model Product \{\n[^\n]*\n)\s*name\s+String\n/, "$1  title      String\n")
      .replace(/stock\s+Int/, "stock      Float")
      .concat("\nmodel Shipment {\n  id      String @id @default(uuid())\n  weight  Float\n}\n");
  }
  return sampleSchema("pure-sql")
    .replace(/CREATE TABLE "Review" \([\s\S]*?\);\n?/, "")
    .replace(/(CREATE TABLE "Product" \(\n[^\n]*\n)\s*"name" TEXT NOT NULL,\n/, '$1  "title" TEXT NOT NULL,\n')
    .concat('\nCREATE TABLE "Shipment" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "weight" REAL NOT NULL\n);\n');
}

// The control: proves the check really compiles. A generated file with a deliberate type error must
// produce a diagnostic, for both route flavors.
test.each([["rest", "app/api/crud/User/route.ts"], ["trpc", "server/trpc/routers/crud/models/User.ts"]] as const)(
  "reports a deliberate type error in a generated %s file",
  (api, file) => {
    const dir = generatedProject({ orm: "pure-sql", api });
    fs.appendFileSync(path.join(dir, file), '\nexport const deliberateMismatch: number = "not a number";\n');

    const output = typeCheckPanel(dir);

    expect(output).toContain(`${file}(`);
    expect(output).toContain("error TS2322: Type 'string' is not assignable to type 'number'.");
  },
);

describe.each([
  ["prisma", "rest"],
  ["prisma", "trpc"],
  ["pure-sql", "rest"],
  ["pure-sql", "trpc"],
] as [Orm, ApiLayer][])("generated panel (%s + %s)", (orm, api) => {
  const dir = generatedProject({ orm, api });
  // The Schemas and Relations endpoints, the metadata files and the components' lib files
  // (lib/schema-diagram.ts among them), as init writes them.
  generateRestOfApi(api, dir);
  generatePresets(api, dir);
  generateComponents("Acaraje", api, dir);
  const generated = readGeneratedSchema(dir);
  if (!generated.ok) throw new Error(generated.message);
  generateSchemaMetadata(generated.schema, orm, dir);
  // The Triggers pages' endpoints read lib/triggers/* and lib/parsed-triggers.ts.
  generateTriggers("Acaraje", "sqlite", orm, dir);
  // The local SQL manager of Database Views reads lib/triggers/sql.ts and target.ts.
  generateViews("Acaraje", api, orm, dir);
  generateGraphConfig([], dir);
  generateGraphApi(orm, "sqlite", api, dir);

  test("type-checks as freshly generated", () => {
    expect(typeCheckPanel(dir)).toBe("");
  });

  test("type-checks after update-schema applies a schema change", async () => {
    writeSchema(dir, orm, upgradedSchema(orm));
    fs.writeFileSync(path.join(dir, "dry-run.txt"), "");

    // Raw SQL can't check the database, so it asks whether the migration was applied.
    const run = await runCommand("update-schema", dir, { confirms: orm === "pure-sql" ? [true] : [] });

    expect(run.exitCodes).toEqual([]);
    expect(fs.readFileSync(path.join(dir, "lib", "parsed-schema.ts"), "utf-8")).toContain("Shipment");
    expect(typeCheckPanel(dir)).toBe("");
  });
});
