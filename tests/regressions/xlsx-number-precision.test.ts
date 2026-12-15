/**
 * Regression (PR #18 audit): an Excel export must not lose digits. Excel keeps 15 significant
 * digits, and decimal text past that already stayed text, but a JavaScript number went into a
 * numeric cell whatever its digits: 1234567890123456 (a safe integer) would show as
 * 1234567890123450. Numbers and decimal text now follow the same 15-digit rule.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { strFromU8, unzipSync } from "fflate";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { loadGeneratedModule } from "../helpers/generated-module";

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-xlsx-precision-"));
afterAll(() => fs.rmSync(appDir, { recursive: true, force: true }));

const schema = prismaParser(path.join(__dirname, "..", "sampleDBs", "schema.prisma"));
generateCRUD(schema, "prisma", "rest", appDir);
const { serializeXlsx } = loadGeneratedModule(appDir, "lib/export/xlsx.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });

/** The A2 cell of a one-column workbook holding 'value' in a column of 'type'. */
function cell(type: string, value: unknown): string | undefined {
  const columns = [{ key: "v", label: "v", type, visible: true }];
  const files = unzipSync(serializeXlsx({ columns, rows: [{ v: value }] }, { uuidSuffix: false, sheetName: "S", maxBytes: Infinity }));
  return strFromU8(files["xl/worksheets/sheet1.xml"]).match(/<c r="A2"[^>]*>.*?<\/c>/)?.[0];
}

const number = (value: string) => `<c r="A2"><v>${value}</v></c>`;
const text = (value: string) => `<c r="A2" t="inlineStr"><is><t xml:space="preserve">${value}</t></is></c>`;

test.each([
  // [column type, value, the cell Excel gets]
  ["integer", 123456789012345, number("123456789012345")],
  ["integer", 1234567890123456, text("1234567890123456")],
  ["integer", -1234567890123456, text("-1234567890123456")],
  ["float", 0.123456789012345, number("0.123456789012345")],
  ["float", 0.1234567890123456, text("0.1234567890123456")],
  ["float", 1.5e-7, number("1.5e-7")],
  ["float", 1e21, number("1e+21")],
  ["float", 1.234567890123456e25, text("1.234567890123456e+25")],
  ["decimal", "123456789012345", number("123456789012345")],
  ["decimal", "1234567890123456", text("1234567890123456")],
  ["decimal", "-0.100000000000000", number("-0.100000000000000")],
  ["decimal", "0.0000000000000001234567890123456", text("0.0000000000000001234567890123456")],
])("a %s value %p becomes %s", (type, value, expected) => {
  expect(cell(type, value)).toBe(expected);
});
