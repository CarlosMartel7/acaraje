import fs from "fs";
import os from "os";
import path from "path";

import { validateDesignConfig } from "../../src/shared/design-config";
import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule } from "../helpers/generated-module";

// Regression: Data Import skipped the checks record saves run on mapped fields, so a CSV row with
// "not-a-color" for a color-mapped text column passed preview and confirmation and was stored,
// though the record form refuses it. Import validation, which both run, must refuse the row.

const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

const SCHEMAS = {
  prisma: `datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n\nmodel Product {\n  id String @id @default(uuid())\n  name String\n  accentColor String?\n}\n`,
  "pure-sql": `CREATE TABLE "Product" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "name" TEXT NOT NULL,\n  "accentColor" TEXT\n);\n`,
};

describe.each(["prisma", "pure-sql"] as const)("Data Import with a color-mapped column (%s)", (orm) => {
  test("refuses a value that isn't a color", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-mapped-"));
    dirs.push(dir);
    const file = path.join(dir, orm === "prisma" ? "schema.prisma" : "schema.sql");
    fs.writeFileSync(file, SCHEMAS[orm]);
    const schema = orm === "prisma" ? prismaParser(file) : sqlParser(file, "Sqlite");
    const result = validateDesignConfig({
      DATABASE: { config: orm === "prisma" ? { orm } : { orm, provider: "sqlite" } },
      FIELDS: { config: { mappings: [{ model: "Product", field: "accentColor", kind: "color" }] } },
    });
    if (!result.ok) throw new Error(result.issues.join("\n"));
    generateCRUD(schema, orm, "rest", dir, result.config.FIELDS.config.mappings);

    const stubs = { "@/lib/parsed-schema": { parsedSchema: schema } };
    const { validateImport } = loadGeneratedModule(dir, "lib/import/validate.ts", stubs);
    const { importSchema } = loadGeneratedModule(dir, "lib/import/import-schema.ts", stubs);
    const { parseImportFile } = loadGeneratedModule(dir, "lib/import/parse.ts", stubs);
    const csv = parseImportFile("products.csv", new TextEncoder().encode("name,accentColor\nLamp,not-a-color\n"), { maxBytes: 1 << 20, maxRows: 100 });
    const mappings = [
      { column: "name", target: { field: "name" } },
      { column: "accentColor", target: { field: "accentColor" } },
    ];
    const reader = { findRecords: async () => [] };

    const validation = await validateImport({ file: csv, mappings, model: "Product", schema: importSchema, reader });

    expect(validation.valid).toEqual([]);
    expect(validation.rejected).toEqual([
      { number: 2, issues: [{ field: "accentColor", column: "accentColor", message: expect.stringContaining("#RRGGBB") }] },
    ]);
  });
});
