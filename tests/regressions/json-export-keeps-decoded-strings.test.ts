/**
 * Regression (PR #18 audit): a JSON export must not change the type of saved JSON. Prisma, pg and
 * mysql2 return JSON columns already decoded, but the export parsed every string a second time, so
 * the stored JSON strings "123" and "true" came out as a number and a boolean. Only SQLite returns
 * raw JSON text, so only its adapter decodes it.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule } from "../helpers/generated-module";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

const SCHEMA_SQL = `
CREATE TABLE "Setting" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "value" JSON
);
`;

const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
const tmp = (label: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-json-decoded-${label}-`));
  dirs.push(dir);
  return dir;
};

const schemaFile = path.join(tmp("schema"), "schema.sql");
fs.writeFileSync(schemaFile, SCHEMA_SQL);
const schema = sqlParser(schemaFile, "Sqlite");
const appDir = tmp("app");
generateCRUD(schema, "pure-sql", "rest", appDir);
const load = (file: string) => loadGeneratedModule(appDir, file, { "@/lib/parsed-schema": { parsedSchema: schema } });
const { serializeJson } = load("lib/export/json.ts");
const { resolveExportRequest } = load("lib/export/request.ts");
const { selectKyselyExportRows } = load("lib/export/kysely-rows.ts");
const { exportSchema } = load("lib/export/export-schema.ts");
const { filterSchema } = load("lib/crud/filter-schema.ts");

const OPTIONS = { uuidSuffix: false, maxBytes: Infinity };
const VALUE = { key: "value", label: "value", type: "json", visible: true };

test("JSON a driver already decoded is exported as it is", () => {
  const rows = [{ value: "123" }, { value: "true" }, { value: '{"a":1}' }, { value: { nested: "null" } }];
  expect(JSON.parse(serializeJson({ columns: [VALUE], rows }, OPTIONS))).toEqual([
    { value: "123" },
    { value: "true" },
    { value: '{"a":1}' },
    { value: { nested: "null" } },
  ]);
});

test("raw SQLite JSON text is decoded by the SQLite adapter, keeping stored strings strings", async () => {
  const { db, close } = createSqliteKysely(SCHEMA_SQL);
  try {
    await db
      .insertInto("Setting")
      .values([{ value: '"123"' }, { value: '"true"' }, { value: "true" }, { value: '{"k":[1,2]}' }, { value: "not json" }, { value: null }])
      .execute();
    const resolution = resolveExportRequest({ format: "json", columns: "all", sortField: "id", sortOrder: "asc" }, filterSchema, exportSchema, "Setting");
    expect(resolution.ok).toBe(true);
    const selection = await selectKyselyExportRows({ db, dialect: "sqlite", fieldKinds: filterSchema.models.Setting.fieldKinds }, resolution.value, {
      limit: 100,
      maxBytes: Infinity,
    });

    expect(JSON.parse(serializeJson(selection, OPTIONS)).map((r: any) => r.value)).toEqual(["123", "true", true, { k: [1, 2] }, "not json", null]);
  } finally {
    close();
  }
});
