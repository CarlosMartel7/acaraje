/**
 * The CSV and JSON export serializers (lib/export/csv.ts, json.ts and the shared value
 * normalization in values.ts), loaded from a freshly generated app.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { loadGeneratedModule } from "./helpers/generated-module";

const SAMPLE_DBS = path.join(__dirname, "sampleDBs");
const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-export-text-formats-"));
afterAll(() => fs.rmSync(appDir, { recursive: true, force: true }));

const schema = prismaParser(path.join(SAMPLE_DBS, "schema.prisma"));
generateCRUD(schema, "prisma", "rest", appDir);
const load = (file: string) => loadGeneratedModule(appDir, file, { "@/lib/parsed-schema": { parsedSchema: schema } });
const { serializeCsv } = load("lib/export/csv.ts");
const { serializeJson } = load("lib/export/json.ts");
const { uuidSuffix } = load("lib/export/values.ts");

type Column = { key: string; label: string; type: string; visible: boolean };
const col = (key: string, type: string, label = key): Column => ({ key, label, type, visible: true });

const BOM = "﻿";
const SUFFIX = { uuidSuffix: true, maxBytes: Infinity };
const FULL = { uuidSuffix: false, maxBytes: Infinity };

/** CSV lines without the BOM and the trailing line break. */
function csvLines(columns: Column[], rows: Record<string, unknown>[], options = SUFFIX): string[] {
  const csv: string = serializeCsv({ columns, rows }, options);
  expect(csv.startsWith(BOM)).toBe(true);
  expect(csv.endsWith("\r\n")).toBe(true);
  return csv.slice(1, -2).split("\r\n");
}

describe("empty selections", () => {
  const columns = [col("id", "uuid"), col("name", "string", "Full name")];

  test("CSV holds the header only", () => {
    expect(serializeCsv({ columns, rows: [] }, SUFFIX)).toBe(`${BOM}id,Full name\r\n`);
  });

  test("JSON is an empty array", () => {
    expect(serializeJson({ columns, rows: [] }, SUFFIX)).toBe("[]");
  });
});

describe("UUIDs", () => {
  const id = "3f2b8c1e-9d4a-4e7b-b6a1-0c5d000000ab";
  const columns = [col("id", "uuid"), col("note", "string")];
  const rows = [{ id, note: id }];

  test("typed UUID columns export their last 8 hex characters, leading zeros kept", () => {
    expect(csvLines(columns, rows)).toEqual(["id,note", `000000ab,${id}`]);
    expect(JSON.parse(serializeJson({ columns, rows }, SUFFIX))).toEqual([{ id: "000000ab", note: id }]);
  });

  test("full UUIDs when the option is off", () => {
    expect(csvLines(columns, rows, FULL)).toEqual(["id,note", `${id},${id}`]);
    expect(JSON.parse(serializeJson({ columns, rows }, FULL))).toEqual([{ id, note: id }]);
  });

  test("different UUIDs can share a suffix; both are exported as is", () => {
    const sameEnd = [{ id: "aaaaaaaa-0000-4000-8000-000012345678" }, { id: "bbbbbbbb-1111-4111-9111-111112345678" }];
    expect(csvLines([col("id", "uuid")], sameEnd)).toEqual(["id", "12345678", "12345678"]);
  });

  test("values in a UUID column that aren't UUIDs are left alone", () => {
    expect(uuidSuffix("not-a-uuid")).toBe("not-a-uuid");
    expect(uuidSuffix("3F2B8C1E9D4A4E7BB6A10C5D1234ABCD")).toBe("1234ABCD");
  });
});

describe("CSV", () => {
  test("escapes separators, quotes and line breaks", () => {
    const rows = [{ text: 'say "hi", then\r\nleave' }, { text: "plain" }, { text: "a\nb" }];
    expect(serializeCsv({ columns: [col("text", "string")], rows }, SUFFIX)).toBe(
      `${BOM}text\r\n"say ""hi"", then\r\nleave"\r\nplain\r\n"a\nb"\r\n`,
    );
  });

  test("keeps text that starts like a formula from running, but not negative numbers", () => {
    const columns = [col("text", "string"), col("n", "integer"), col("f", "float")];
    const rows = [
      { text: "=HYPERLINK(\"http://x\")", n: -5, f: -1.5 },
      { text: "+1", n: 0, f: 0 },
      { text: "-2", n: 1, f: 2 },
      { text: "@cmd", n: 2, f: 3 },
    ];
    expect(csvLines(columns, rows)).toEqual([
      "text,n,f",
      `"'=HYPERLINK(""http://x"")",-5,-1.5`,
      "'+1,0,0",
      "'-2,1,2",
      "'@cmd,2,3",
    ]);
  });

  test("represents every type: ISO dates, empty nulls, compact JSON, exact numbers", () => {
    const columns = [
      col("code", "string"),
      col("createdAt", "datetime"),
      col("loggedAt", "datetime"),
      col("missing", "string"),
      col("tags", "json"),
      col("meta", "json"),
      col("big", "bigint"),
      col("price", "decimal"),
      col("tiny", "decimal"),
      col("active", "boolean"),
      col("flag", "boolean"),
      col("avatar", "bytes"),
      col("role", "enum"),
    ];
    const rows = [
      {
        code: "00123",
        createdAt: new Date("2026-03-10T14:30:00.000Z"),
        // SQLite's CURRENT_TIMESTAMP text gets the ISO separator, no zone is invented.
        loggedAt: "2026-03-10 14:30:00",
        missing: null,
        tags: ["a", "b,c"],
        // JSON arrives decoded from every client (the SQLite adapter decodes SQLite's text).
        meta: { k: [1, 2] },
        big: BigInt("9007199254740993"),
        price: "12.50",
        // Prisma's Decimal (decimal.js): exact text, never exponent notation.
        tiny: { toFixed: () => "0.0000001", toString: () => "1e-7" },
        active: true,
        flag: 0,
        avatar: Buffer.from([0, 255, 16]),
        role: "ADMIN",
      },
    ];
    expect(csvLines(columns, rows)).toEqual([
      "code,createdAt,loggedAt,missing,tags,meta,big,price,tiny,active,flag,avatar,role",
      '00123,2026-03-10T14:30:00.000Z,2026-03-10T14:30:00,,"[""a"",""b,c""]","{""k"":[1,2]}",9007199254740993,12.50,0.0000001,true,false,AP8Q,ADMIN',
    ]);
  });

  test("uses the labels and column order for the header", () => {
    const columns = [col("b", "string", "Second, really"), col("a", "string", "First")];
    expect(csvLines(columns, [{ a: "1", b: "2" }])).toEqual(['"Second, really",First', "2,1"]);
  });
});

describe("JSON", () => {
  test("uses stable keys in column order and keeps nulls, arrays and objects native", () => {
    const columns = [
      col("id", "integer"),
      col("createdAt", "datetime"),
      col("note", "string", "A label JSON doesn't use"),
      col("tags", "json"),
      col("meta", "json"),
      col("big", "bigint"),
      col("ratio", "float"),
      col("nan", "float"),
      col("active", "boolean"),
    ];
    const rows = [
      {
        active: 1,
        id: 7,
        createdAt: new Date("2026-01-02T03:04:05.006Z"),
        note: null,
        tags: [1, "two", null],
        meta: { nested: { big: BigInt(5) } },
        big: "123456789012345678901234567890",
        ratio: 0.25,
        nan: Number.NaN,
      },
    ];

    const json = serializeJson({ columns, rows }, SUFFIX);

    expect(json).toBe(
      '[{"id":7,"createdAt":"2026-01-02T03:04:05.006Z","note":null,"tags":[1,"two",null],"meta":{"nested":{"big":"5"}},' +
        '"big":"123456789012345678901234567890","ratio":0.25,"nan":"NaN","active":true}]',
    );
  });

  test("a column named like an Object.prototype member is a plain key", () => {
    // JSON.parse makes "__proto__" an own property, as a database row with that column would have.
    const rows = [JSON.parse('{"__proto__":"x","constructor":"y"}')];
    const json = serializeJson({ columns: [col("__proto__", "string"), col("constructor", "string")], rows }, SUFFIX);
    expect(json).toBe('[{"__proto__":"x","constructor":"y"}]');
  });
});
