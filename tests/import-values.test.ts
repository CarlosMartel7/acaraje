/**
 * Data Import's value rules (lib/import/values.ts): how a CSV cell or a JSON value is read for each
 * kind of column, what is refused rather than coerced, and the keys duplicates are compared by.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { loadGeneratedModule } from "./helpers/generated-module";

const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-import-values-"));
afterAll(() => fs.rmSync(appDir, { recursive: true, force: true }));
generateCRUD(prismaParser(path.join(__dirname, "sampleDBs", "schema.prisma")), "prisma", "rest", appDir);
const values = loadGeneratedModule(appDir, "lib/import/values.ts");

const column = (kind: string, extra: Record<string, unknown> = {}) => ({
  name: "c",
  label: "C",
  kind,
  nullable: false,
  hasDefault: false,
  required: true,
  ...extra,
});
const csv = (kind: string, raw: unknown, extra?: Record<string, unknown>) => values.readValue(raw, column(kind, extra), true);
const json = (kind: string, raw: unknown, extra?: Record<string, unknown>) => values.readValue(raw, column(kind, extra), false);

describe("leaving a column out, and null", () => {
  test("a blank CSV cell leaves the column out so its default applies", () => {
    expect(csv("int", "")).toEqual({ omit: true });
    expect(csv("string", "")).toEqual({ omit: true });
  });

  test("an empty JSON string is a value, not a blank", () => {
    expect(json("string", "")).toEqual({ value: "" });
    expect(json("int", "").error).toBeDefined();
  });

  test("explicit JSON null is written only to a nullable column", () => {
    expect(json("string", null, { nullable: true })).toEqual({ value: null });
    expect(json("string", null)).toEqual({ error: "null isn't allowed: the column requires a value" });
  });
});

describe.each([
  // kind, CSV accepted [raw, value], CSV refused, JSON accepted [raw, value], JSON refused
  ["string", [["Ada", "Ada"]], [], [["Ada", "Ada"]], [12, true, ["a"]]],
  [
    "uuid",
    [[" 3F1C2A9E-0B7D-4C55-9A51-0D8F6C1E2B3A ", "3F1C2A9E-0B7D-4C55-9A51-0D8F6C1E2B3A"]],
    ["3f1c2a9e", "3f1c2a9e-0b7d-4c55-9a51", "not-a-uuid"],
    [["3f1c2a9e-0b7d-4c55-9a51-0d8f6c1e2b3a", "3f1c2a9e-0b7d-4c55-9a51-0d8f6c1e2b3a"]],
    ["3f1c2a9e", 42],
  ],
  ["int", [["42", 42], [" -7 ", -7]], ["4.2", "1e3", "abc", "2147483648"], [[42, 42]], ["42", 4.2, 2147483648, true]],
  [
    "bigint",
    [["9007199254740993", "9007199254740993"]],
    ["1.5", "9223372036854775808"],
    [[12, "12"], ["9223372036854775807", "9223372036854775807"]],
    [1.5, true],
  ],
  ["float", [["1.5", 1.5], ["-2e3", -2000], [".5", 0.5]], ["1,5", "NaN", "Infinity"], [[1.5, 1.5]], ["1.5", false]],
  ["decimal", [["10.50", "10.50"]], ["10,50", "ten"], [[10.5, "10.5"], ["10.50", "10.50"]], [true, {}]],
  ["boolean", [["true", true], ["FALSE", false]], ["yes", "1", "0", "t"], [[true, true]], ["true", 1]],
  [
    "datetime",
    [["2024-05-31", "2024-05-31T00:00:00.000Z"], ["2024-05-31T14:30:00+02:00", "2024-05-31T12:30:00.000Z"], ["2024-05-31 14:30", "2024-05-31T14:30:00.000Z"]],
    ["2024-02-30", "31/05/2024", "1717171717", "2024-05-31T25:00"],
    [["2024-05-31T14:30:00.123Z", "2024-05-31T14:30:00.123Z"]],
    [1717171717000],
  ],
  ["json", [['{"a":[1,2]}', { a: [1, 2] }], ["3", 3]], ["{a:1}"], [[{ a: [1] }, { a: [1] }], [["x"], ["x"]], [3, 3]], []],
] as const)("%s columns", (kind, csvOk, csvBad, jsonOk, jsonBad) => {
  test.each(csvOk as unknown as [string, unknown][])("CSV %p reads as %p", (raw, expected) => {
    expect(csv(kind, raw)).toEqual({ value: expected });
  });
  if (csvBad.length) {
    test.each(csvBad as unknown as string[])("CSV %p is refused", (raw) => {
      expect(csv(kind, raw).error).toEqual(expect.any(String));
    });
  }
  test.each(jsonOk as unknown as [unknown, unknown][])("JSON %p reads as %p", (raw, expected) => {
    expect(json(kind, raw)).toEqual({ value: expected });
  });
  if (jsonBad.length) {
    test.each(jsonBad as unknown as unknown[])("JSON %p is refused", (raw) => {
      expect(json(kind, raw).error).toEqual(expect.any(String));
    });
  }
});

test("enum values must match exactly, and the message lists them", () => {
  const extra = { enumValues: ["ADMIN", "BUYER"] };
  expect(csv("enum", "BUYER", extra)).toEqual({ value: "BUYER" });
  expect(csv("enum", "buyer", extra)).toEqual({ error: '"buyer" isn\'t one of ADMIN, BUYER' });
});

test("refusals quote the value and say what was expected", () => {
  expect(csv("int", "4.2")).toEqual({ error: '"4.2" isn\'t a whole number' });
  expect(csv("uuid", "3f1c2a9e")).toEqual({ error: '"3f1c2a9e" isn\'t a full UUID' });
  expect(json("boolean", "true")).toEqual({ error: '"true" isn\'t true or false' });
});

test("comparison keys agree between file values and what databases return", () => {
  expect(values.valueKey("int", "7")).toBe(values.valueKey("int", 7));
  expect(values.valueKey("bigint", BigInt(12))).toBe(values.valueKey("bigint", "12"));
  expect(values.valueKey("decimal", "10.50")).toBe(values.valueKey("decimal", "10.5"));
  expect(values.valueKey("decimal", "-0.0")).toBe("0");
  expect(values.valueKey("boolean", 1)).toBe(values.valueKey("boolean", true));
  expect(values.valueKey("datetime", new Date("2024-05-31T00:00:00Z"))).toBe(values.valueKey("datetime", "2024-05-31T00:00:00.000Z"));
  expect(values.valueKey("uuid", "ABC")).toBe(values.valueKey("uuid", "abc"));
});
