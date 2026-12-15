/**
 * Regression (PR #18 audit): every text cell of a CSV export must be kept from running as a
 * formula. The guard only covered string, enum and UUID columns, so text reaching a CSV through any
 * other column type went out unguarded: a value the driver returned as text in a date, number or
 * boolean column, a bytes column (base64 can start with "+"), or a JSON value. Validated numbers,
 * negative ones included, must stay numbers.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { loadGeneratedModule } from "../helpers/generated-module";

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-csv-formula-guard-"));
afterAll(() => fs.rmSync(appDir, { recursive: true, force: true }));

const schema = prismaParser(path.join(__dirname, "..", "sampleDBs", "schema.prisma"));
generateCRUD(schema, "prisma", "rest", appDir);
const { serializeCsv } = loadGeneratedModule(appDir, "lib/export/csv.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });

const col = (key: string, type: string) => ({ key, label: key, type, visible: true });

/** The CSV's data rows, without the BOM, header and trailing line break. */
function dataRows(columns: ReturnType<typeof col>[], rows: Record<string, unknown>[]): string[] {
  const csv: string = serializeCsv({ columns, rows }, { uuidSuffix: false, maxBytes: Infinity });
  return csv.slice(1, -2).split("\r\n").slice(1);
}

test.each([
  ["datetime", "=cmd|'/c calc'!A1"],
  ["integer", "=1+1"],
  ["bigint", "+2+3"],
  ["decimal", "-2+3"],
  ["float", "@SUM(A1)"],
  ["boolean", "=TRUE()"],
  ["bytes", "\tx"],
])("text in a %s column is guarded", (type, text) => {
  expect(dataRows([col("v", type)], [{ v: text }])).toEqual([`'${text}`]);
});

test("base64 of a bytes value that starts with + is guarded", () => {
  // 0xFB 0xEF 0xBE is "++++" in base64.
  expect(dataRows([col("v", "bytes")], [{ v: new Uint8Array([0xfb, 0xef, 0xbe]) }])).toEqual(["'++++"]);
});

test("validated numbers stay numbers, negative ones included", () => {
  const columns = [col("i", "integer"), col("b", "bigint"), col("d", "decimal"), col("f", "float"), col("j", "json")];
  const rows = [{ i: -5, b: BigInt("-9007199254740993"), d: "-12.50", f: -1.5e-7, j: -3 }];
  expect(dataRows(columns, rows)).toEqual(["-5,-9007199254740993,-12.50,-1.5e-7,-3"]);
});
