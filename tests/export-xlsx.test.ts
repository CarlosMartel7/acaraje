/**
 * The XLSX export serializer (lib/export/xlsx.ts), loaded from a freshly generated app. Workbooks
 * are unzipped and their sheet XML inspected cell by cell.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { strFromU8, unzipSync } from "fflate";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { loadGeneratedModule } from "./helpers/generated-module";

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-export-xlsx-"));
afterAll(() => fs.rmSync(appDir, { recursive: true, force: true }));

const schema = prismaParser(path.join(__dirname, "sampleDBs", "schema.prisma"));
generateCRUD(schema, "prisma", "rest", appDir);
const { serializeXlsx, XLSX_MAX_CELL_LENGTH } = loadGeneratedModule(appDir, "lib/export/xlsx.ts", {
  "@/lib/parsed-schema": { parsedSchema: schema },
});

type Column = { key: string; label: string; type: string; visible: boolean };
const col = (key: string, type: string, label = key): Column => ({ key, label, type, visible: true });
const OPTIONS = { uuidSuffix: true, sheetName: "Product", maxBytes: Infinity };

function workbook(columns: Column[], rows: Record<string, unknown>[], options = OPTIONS) {
  const files = unzipSync(serializeXlsx({ columns, rows }, options));
  const text = (name: string) => strFromU8(files[name]);
  const sheet = text("xl/worksheets/sheet1.xml");
  return {
    files,
    text,
    sheet,
    /** The <c> element at 'ref' ("B2"), or undefined when the cell is empty. */
    cell: (ref: string) => sheet.match(new RegExp(`<c r="${ref}"[^>]*>.*?</c>`))?.[0],
  };
}

const textCell = (ref: string, text: string, style = "") =>
  `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
const numberCell = (ref: string, value: string, style = "") => `<c r="${ref}"${style}><v>${value}</v></c>`;

test("is a complete one-sheet workbook with a bold, frozen header of labels in column order", () => {
  const wb = workbook([col("name", "string", "Product name"), col("stock", "integer")], []);

  expect(Object.keys(wb.files).sort()).toEqual([
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/_rels/workbook.xml.rels",
    "xl/styles.xml",
    "xl/workbook.xml",
    "xl/worksheets/sheet1.xml",
  ]);
  expect(wb.text("xl/workbook.xml")).toContain('<sheet name="Product" sheetId="1" r:id="rId1"/>');
  expect(wb.sheet).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
  // An empty selection is the header row alone.
  expect(wb.sheet).toContain(
    `<sheetData><row r="1">${textCell("A1", "Product name", ' s="1"')}${textCell("B1", "stock", ' s="1"')}</row></sheetData>`,
  );
});

test("the same rows always give the same bytes", () => {
  const columns = [col("name", "string")];
  const rows = [{ name: "a" }, { name: "b" }];
  expect(Buffer.from(serializeXlsx({ columns, rows }, OPTIONS)).equals(Buffer.from(serializeXlsx({ columns, rows }, OPTIONS)))).toBe(true);
});

describe("cell types", () => {
  const columns = [
    col("id", "uuid"),
    col("code", "string"),
    col("stock", "integer"),
    col("ratio", "float"),
    col("price", "decimal"),
    col("precise", "decimal"),
    col("small", "bigint"),
    col("huge", "bigint"),
    col("active", "boolean"),
    col("createdAt", "datetime"),
    col("birthday", "datetime"),
    col("localTime", "datetime"),
    col("withOffset", "datetime"),
    col("ancient", "datetime"),
    col("tags", "json"),
    col("note", "string"),
    col("nan", "float"),
  ];
  const row = {
    id: "3f2b8c1e-9d4a-4e7b-b6a1-0c5d000000ab",
    code: "000123",
    stock: -42,
    ratio: 0.1,
    price: "12.50",
    precise: "1234567890.123456789",
    small: BigInt(12345),
    huge: BigInt("9007199254740993"),
    active: false,
    createdAt: new Date("2026-03-10T12:00:00.000Z"),
    birthday: "2026-03-10",
    localTime: "2026-03-10 18:00:00",
    withOffset: "2026-03-10T12:00:00+02:00",
    ancient: new Date("1850-06-01T00:00:00.000Z"),
    tags: ["a", { b: 1 }],
    note: null,
    nan: Number.POSITIVE_INFINITY,
  };
  const wb = workbook(columns, [row]);

  test("UUIDs and identifiers with leading zeros are text", () => {
    expect(wb.cell("A2")).toBe(textCell("A2", "000000ab"));
    expect(wb.cell("B2")).toBe(textCell("B2", "000123"));
  });

  test("numbers are native when Excel holds them exactly, text otherwise", () => {
    expect(wb.cell("C2")).toBe(numberCell("C2", "-42"));
    expect(wb.cell("D2")).toBe(numberCell("D2", "0.1"));
    expect(wb.cell("E2")).toBe(numberCell("E2", "12.50"));
    // 19 significant digits: an Excel number would round it.
    expect(wb.cell("F2")).toBe(textCell("F2", "1234567890.123456789"));
    expect(wb.cell("G2")).toBe(numberCell("G2", "12345"));
    expect(wb.cell("H2")).toBe(textCell("H2", "9007199254740993"));
    expect(wb.cell("Q2")).toBe(textCell("Q2", "Infinity"));
  });

  test("booleans are native", () => {
    expect(wb.cell("I2")).toBe('<c r="I2" t="b"><v>0</v></c>');
  });

  test("dates are native date cells when Excel can show them faithfully", () => {
    // 2026-03-10 is day 46091 after Excel's epoch; noon is half a day.
    expect(wb.cell("J2")).toBe(numberCell("J2", "46091.5", ' s="2"'));
    expect(wb.cell("K2")).toBe(numberCell("K2", "46091", ' s="3"'));
    expect(wb.cell("L2")).toBe(numberCell("L2", "46091.75", ' s="2"'));
    // Excel has no time zones, and the 1900 date system starts too late for 1850.
    expect(wb.cell("M2")).toBe(textCell("M2", "2026-03-10T12:00:00+02:00"));
    expect(wb.cell("N2")).toBe(textCell("N2", "1850-06-01T00:00:00.000Z"));
  });

  test("arrays and objects are compact JSON text; nulls are empty", () => {
    expect(wb.cell("O2")).toBe(textCell("O2", "[&quot;a&quot;,{&quot;b&quot;:1}]"));
    expect(wb.cell("P2")).toBeUndefined();
  });
});

test("escapes XML and characters XML can't hold, keeping the original text", () => {
  const wb = workbook([col("text", "string")], [{ text: 'a<b & "c"\u0001_x0041_\uD800' }]);
  expect(wb.cell("A2")).toBe(textCell("A2", "a&lt;b &amp; &quot;c&quot;_x0001__x005F_x0041__xD800_"));
});

test("refuses a value larger than an Excel cell, naming its column, before producing a file", () => {
  const columns = [col("name", "string"), col("bio", "string", "Biography")];
  const rows = [{ name: "ok", bio: "short" }, { name: "ok", bio: "x".repeat(XLSX_MAX_CELL_LENGTH + 1) }];

  expect(() => serializeXlsx({ columns, rows }, OPTIONS)).toThrow(
    expect.objectContaining({
      name: "ExportError",
      code: "cell-too-large",
      details: { column: "Biography", row: 3, length: XLSX_MAX_CELL_LENGTH + 1 },
      message: expect.stringMatching(/"Biography".*CSV or JSON/),
    }),
  );
  // Exactly the limit fits.
  expect(() => serializeXlsx({ columns, rows: [{ bio: "x".repeat(XLSX_MAX_CELL_LENGTH) }] }, OPTIONS)).not.toThrow();
});

test("sheet names drop characters Excel forbids and fit 31 characters", () => {
  const wb = workbook([col("a", "string")], [], { ...OPTIONS, sheetName: "A/very:long*name?[with]brackets\\and more" });
  expect(wb.text("xl/workbook.xml")).toContain('<sheet name="A very long name  with brackets"');
});
