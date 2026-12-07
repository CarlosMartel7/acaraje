/**
 * Data Import's file reading (lib/import/parse.ts): UTF-8 CSV with a header row and UTF-8 JSON
 * arrays of records, the configurable size and row limits, and an actionable error for every
 * malformed, unsupported or empty input. The generated module is loaded and run.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { loadGeneratedModule } from "./helpers/generated-module";

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-parse-"));
afterAll(() => fs.rmSync(appDir, { recursive: true, force: true }));
generateCRUD(prismaParser(path.join(__dirname, "sampleDBs", "schema.prisma")), "prisma", "rest", appDir);
const parse = loadGeneratedModule(appDir, "lib/import/parse.ts");

const LIMITS = { maxBytes: 2 * 1024 * 1024, maxRows: 10_000 };
const bytes = (text: string) => new TextEncoder().encode(text);
const read = (fileName: string, text: string, limits = LIMITS) => parse.parseImportFile(fileName, bytes(text), limits);

/** The ImportFileError a parse throws, as { code, message }. */
function failure(run: () => unknown): { code: string; message: string } {
  try {
    run();
  } catch (err: any) {
    expect(err).toBeInstanceOf(parse.ImportFileError);
    return { code: err.code, message: err.message };
  }
  throw new Error("expected the file to be refused");
}

describe("CSV", () => {
  test("reads the header and rows, numbering each row by the line it starts on", () => {
    const file = read("users.csv", "email,name\r\nada@example.com,Ada\r\n\r\ngrace@example.com,Grace\r\n");

    expect(file).toEqual({
      format: "csv",
      rowLabel: "Row",
      columns: ["email", "name"],
      rows: [
        { number: 2, values: { email: "ada@example.com", name: "Ada" } },
        { number: 4, values: { email: "grace@example.com", name: "Grace" } },
      ],
    });
  });

  test("understands quoted cells with commas, doubled quotes and line breaks", () => {
    const file = read("notes.csv", 'title,body\n"Hello, world","She said ""hi""\nthen left"\nNext,""\n');

    expect(file.rows).toEqual([
      { number: 2, values: { title: "Hello, world", body: 'She said "hi"\nthen left' } },
      // The quoted cell spans two lines, so the next row starts on line 4.
      { number: 4, values: { title: "Next", body: "" } },
    ]);
  });

  test("keeps blank cells as empty strings and strips a byte-order mark", () => {
    const file = read("users.csv", "﻿email,name\nada@example.com,\n");
    expect(file.columns).toEqual(["email", "name"]);
    expect(file.rows[0].values).toEqual({ email: "ada@example.com", name: "" });
  });

  test("a header named __proto__ stays an ordinary column", () => {
    const file = read("odd.csv", "__proto__,name\nx,Ada\n");
    expect(Object.keys(file.rows[0].values)).toEqual(["__proto__", "name"]);
    expect(Object.getPrototypeOf(file.rows[0].values)).toBe(Object.prototype);
  });

  test.each([
    ["an unclosed quote", 'a,b\n1,"open\n', /Row 2 has a quoted cell that is never closed/],
    ["text after a closing quote", 'a,b\n"x"y,1\n', /Row 2 has text after a closing quote/],
    ["a stray quote", 'a,b\nx"y,1\n', /Row 2 has a quote inside an unquoted cell/],
    ["a row with extra cells", "a,b\n1,2\n1,2,3\n", /Row 3 has 3 cells, but the header row has 2/],
    ["a row with missing cells", "a,b\n1\n", /Row 2 has 1 cells, but the header row has 2/],
    ["an unnamed header", "a,,c\n1,2,3\n", /Column 2 of the header row has no name/],
    ["a duplicated header", "a,b,a\n1,2,3\n", /names the column "a" more than once/],
  ])("refuses %s", (_label, text, message) => {
    const error = failure(() => read("bad.csv", text));
    expect(error.code).toBe("MALFORMED");
    expect(error.message).toMatch(message);
  });

  test("refuses a header without rows", () => {
    expect(failure(() => read("empty.csv", "email,name\n\n"))).toEqual({
      code: "NO_ROWS",
      message: "The file has a header row but no rows to import.",
    });
  });
});

describe("JSON", () => {
  test("reads an array of records, collecting every top-level key in order of first appearance", () => {
    const file = read("users.json", '[{"email":"ada@example.com"},{"name":"Grace","email":"grace@example.com"}]');

    expect(file.format).toBe("json");
    expect(file.rowLabel).toBe("Record");
    expect(file.columns).toEqual(["email", "name"]);
    expect(file.rows.map((r: any) => r.number)).toEqual([1, 2]);
    expect(file.rows[0].values).toEqual({ email: "ada@example.com" });
  });

  test("keeps arrays, objects, numbers, booleans and null as they are", () => {
    const file = read("docs.json", '[{"meta":{"tags":["a","b"]},"list":[1,2],"n":1.5,"ok":true,"gone":null}]');
    expect(file.rows[0].values).toEqual({ meta: { tags: ["a", "b"] }, list: [1, 2], n: 1.5, ok: true, gone: null });
  });

  test("keeps the exact text of each top-level number a JavaScript number doesn't reproduce", () => {
    const file = read(
      "numbers.json",
      `[ { "big" : 9007199254740993.01, "same": 1.5, "exp": 1e2, "scale": 10.50, "nested": {"n": 0.10}, "text": "1.10 \\" ]}", "dup": 1.10, "dup": 2 },
        {"__proto__": 12345678901234567890, "list": [1.10]} ]`,
    );

    expect(file.rows[0].values).toMatchObject({ big: 9007199254740994, same: 1.5, exp: 100, scale: 10.5, dup: 2 });
    expect(file.rows[0].numberText).toEqual({ big: "9007199254740993.01", exp: "1e2", scale: "10.50" });
    expect(file.rows[1].numberText).toEqual({ ["__proto__"]: "12345678901234567890" });
    expect(Object.keys(file.rows[1].numberText)).toEqual(["__proto__"]);
  });

  test("leaves numberText out when every number is exact", () => {
    expect(read("users.json", '[{"n":1,"x":"9007199254740993.01"}]').rows[0]).not.toHaveProperty("numberText");
  });

  test.each([
    ["invalid JSON", "[{", /isn't valid JSON/],
    ["an object instead of an array", '{"email":"x"}', /must hold an array of records/],
    ["a non-object record", '[{"a":1}, 2]', /Record 2 isn't an object/],
    ["an array record", "[[1]]", /Record 1 isn't an object/],
    ["a null record", "[null]", /Record 1 isn't an object/],
  ])("refuses %s", (_label, text, message) => {
    const error = failure(() => read("bad.json", text));
    expect(error.code).toBe("MALFORMED");
    expect(error.message).toMatch(message);
  });

  test("refuses an empty array", () => {
    expect(failure(() => read("empty.json", "[]")).code).toBe("NO_ROWS");
  });
});

describe("any file", () => {
  test("only .csv and .json files are accepted", () => {
    expect(failure(() => read("users.xlsx", "x")).code).toBe("UNSUPPORTED_FORMAT");
    expect(failure(() => read("users", "x")).code).toBe("UNSUPPORTED_FORMAT");
    expect(read("USERS.CSV", "a\n1\n").format).toBe("csv");
  });

  test("refuses text that isn't UTF-8", () => {
    const latin1 = new Uint8Array([0x6e, 0x61, 0x6d, 0x65, 0x0a, 0x4a, 0x6f, 0xe3, 0x6f, 0x0a]); // "name\nJo\xe3o\n"
    const error = failure(() => parse.parseImportFile("people.csv", latin1, LIMITS));
    expect(error).toEqual({ code: "NOT_UTF8", message: "The file isn't valid UTF-8 text. Save it as UTF-8 and upload it again." });
  });

  test("refuses an empty or blank file", () => {
    expect(failure(() => read("users.csv", "")).code).toBe("EMPTY_FILE");
    expect(failure(() => read("users.json", "  \n ")).code).toBe("EMPTY_FILE");
  });
});

describe("limits", () => {
  test("refuses a file over the byte limit, naming the limit", () => {
    const error = failure(() => read("big.csv", "a\n" + "x\n".repeat(600), { maxBytes: 1024, maxRows: 10_000 }));
    expect(error).toEqual({ code: "FILE_TOO_LARGE", message: "The file is larger than 1 KB, the import limit. Split it into smaller files." });
  });

  test("stops reading a CSV once it has more rows than the limit", () => {
    const error = failure(() => read("many.csv", "a\n1\n2\n3\n", { maxBytes: LIMITS.maxBytes, maxRows: 2 }));
    expect(error).toEqual({ code: "TOO_MANY_ROWS", message: "The file has more than 2 rows, the import limit. Split it into smaller files." });
    // Exactly at the limit is fine.
    expect(read("many.csv", "a\n1\n2\n", { maxBytes: LIMITS.maxBytes, maxRows: 2 }).rows).toHaveLength(2);
  });

  test("a CSV over the row limit is refused before a malformed row after the limit is reached", () => {
    const error = failure(() => read("many.csv", "a\n1\n2\n3\n\"never closed", { maxBytes: LIMITS.maxBytes, maxRows: 2 }));
    expect(error.code).toBe("TOO_MANY_ROWS");
  });

  test("refuses a JSON array with more records than the limit", () => {
    const error = failure(() => read("many.json", "[{},{},{}]", { maxBytes: LIMITS.maxBytes, maxRows: 2 }));
    expect(error.message).toBe("The file has more than 2 records, the import limit. Split it into smaller files.");
  });

  test("defaults to 2 MB and 10,000 rows, and reads both limits from the server's environment", () => {
    expect(parse.readImportLimits({})).toEqual({ maxBytes: 2097152, maxRows: 10000 });
    expect(parse.readImportLimits({ ACARAJE_IMPORT_MAX_BYTES: "1048576", ACARAJE_IMPORT_MAX_ROWS: " 500 " })).toEqual({
      maxBytes: 1048576,
      maxRows: 500,
    });
  });

  test.each(["0", "-5", "1.5", "lots", "1e6"])("refuses the configured limit %p instead of ignoring it", (value) => {
    expect(() => parse.readImportLimits({ ACARAJE_IMPORT_MAX_ROWS: value })).toThrow(
      `ACARAJE_IMPORT_MAX_ROWS must be a positive whole number, got "${value}"`,
    );
  });

  test("formats limits for messages", () => {
    expect(parse.formatBytes(2 * 1024 * 1024)).toBe("2 MB");
    expect(parse.formatBytes(1536 * 1024)).toBe("1.5 MB");
    expect(parse.formatBytes(2048)).toBe("2 KB");
    expect(parse.formatBytes(900)).toBe("900 bytes");
  });
});
