/**
 * Bulk Update rules (lib/crud/bulk-update.ts), run as the generator writes them against schemas
 * parsed by both parsers: which records can be addressed, which fields a bulk change may write,
 * how shared values are read, Current date, the per-attempt limit, and value comparison.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { loadGeneratedModule } from "./helpers/generated-module";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { typeCheckPanel } from "./helpers/type-check";

jest.setTimeout(120000);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  cleanupProjects();
});

function tmpFile(name: string, text: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-bulk-schema-"));
  tmpDirs.push(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

const PRISMA = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum Grade {
  TIER_1
  TIER_2
}

model Employee {
  id           Int       @id @default(autoincrement())
  name         String
  nickname     String?
  email        String    @unique
  salary       Decimal   @db.Decimal(10, 2)
  bonus        Float?
  level        BigInt    @default(1)
  active       Boolean   @default(true)
  grade        Grade     @default(TIER_1)
  hiredOn      DateTime  @db.Date
  reviewedOn   DateTime? @db.Date
  lastLogin    DateTime?
  badge        String?
  color        String?
  photo        String?
  token        String?
  passwordHash String?
  createdBy    String?
  settings     Json?
  team         Team?     @relation(fields: [teamId], references: [id])
  teamId       String?
  tags         String[]
  createdAt    DateTime  @default(now())
  updatedAt    DateTime  @updatedAt

  @@unique([badge])
}

model Team {
  id        String     @id @default(uuid())
  name      String
  employees Employee[]
}

model Membership {
  teamId   String
  userId   String
  role     String

  @@id([teamId, userId])
}

model Ledger {
  code  String @id
  note  String
}
`;

const SQL = `
CREATE TABLE "Team" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL
);

CREATE TABLE "Employee" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "salary" DECIMAL NOT NULL,
  "grade" TEXT NOT NULL DEFAULT 'TIER_1', -- @enum TIER_1 | TIER_2
  "reviewedOn" DATE,
  "seenAt" DATETIME,
  "total" INTEGER GENERATED ALWAYS AS ("id" * 2) STORED,
  "teamId" INTEGER REFERENCES "Team"("id"),
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Pair" (
  "a" INTEGER NOT NULL,
  "b" INTEGER NOT NULL,
  "label" TEXT,
  PRIMARY KEY ("a", "b")
);
`;

const prismaSchema = prismaParser(tmpFile("schema.prisma", PRISMA));
const sqlSchema = sqlParser(tmpFile("schema.sql", SQL), "Sqlite");

const prismaDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-bulk-"));
tmpDirs.push(prismaDir);
generateCRUD(prismaSchema, "prisma", "rest", prismaDir, [
  { model: "Employee", field: "color", kind: "color", format: "hex" },
  { model: "Employee", field: "photo", kind: "file", media: "image", multiple: false, allowExternalUrls: false },
]);
const bulk = loadGeneratedModule(prismaDir, "lib/crud/bulk-update.ts");
const prismaConfig = bulk.buildBulkSchema(prismaSchema);
const sqlConfig = bulk.buildBulkSchema(sqlSchema);

const fieldNames = (config: any) => config.fields.map((f: any) => f.name);
const exclusion = (config: any, name: string) => config.excluded.find((f: any) => f.name === name)?.reason;

describe("eligibility", () => {
  const employee = prismaConfig.models.Employee;

  test("Prisma: writable scalar and enum fields are offered, with their kinds", () => {
    expect(employee.available).toBe(true);
    expect(employee.idKind).toBe("int");
    expect(fieldNames(employee)).toEqual([
      "name", "nickname", "email", "salary", "bonus", "level", "active", "grade", "hiredOn", "reviewedOn", "lastLogin", "badge", "color",
    ]);
    const kinds = Object.fromEntries(employee.fields.map((f: any) => [f.name, f.kind]));
    expect(kinds).toMatchObject({
      name: "string", salary: "decimal", bonus: "float", level: "bigint", active: "boolean", grade: "enum",
      hiredOn: "date", reviewedOn: "date", lastLogin: "datetime", color: "string",
    });
    expect(employee.fields.find((f: any) => f.name === "grade").enumValues).toEqual(["TIER_1", "TIER_2"]);
    expect(employee.fields.find((f: any) => f.name === "color").color).toBe(true);
  });

  test("Prisma: nullability and uniqueness come from the schema, including @@unique([one])", () => {
    const byName = Object.fromEntries(employee.fields.map((f: any) => [f.name, f]));
    expect(byName.nickname.nullable).toBe(true);
    expect(byName.name.nullable).toBe(false);
    expect(byName.email.unique).toBe(true);
    expect(byName.badge.unique).toBe(true);
    expect(byName.name.unique).toBe(false);
  });

  test("Prisma: protected fields are excluded, each with its reason", () => {
    expect(exclusion(employee, "id")).toBe("The record's id");
    expect(exclusion(employee, "teamId")).toMatch(/foreign keys/);
    expect(exclusion(employee, "tags")).toMatch(/List columns/);
    expect(exclusion(employee, "createdAt")).toMatch(/Set automatically/);
    expect(exclusion(employee, "updatedAt")).toMatch(/Written by the database/);
    expect(exclusion(employee, "createdBy")).toMatch(/Audit fields/);
    expect(exclusion(employee, "token")).toMatch(/Credentials/);
    expect(exclusion(employee, "passwordHash")).toMatch(/Credentials/);
    expect(exclusion(employee, "photo")).toMatch(/File fields/);
    expect(exclusion(employee, "settings")).toMatch(/Unsupported column type Json/);
    // The relation field itself is not a column.
    expect(employee.excluded.some((f: any) => f.name === "team")).toBe(false);
  });

  test("pure SQL: DATE is date-only, generated columns and FK columns are excluded", () => {
    const sqlEmployee = sqlConfig.models.Employee;
    expect(sqlEmployee.available).toBe(true);
    expect(sqlEmployee.idKind).toBe("int");
    expect(fieldNames(sqlEmployee)).toEqual(["name", "email", "salary", "grade", "reviewedOn", "seenAt"]);
    expect(sqlEmployee.fields.find((f: any) => f.name === "reviewedOn").kind).toBe("date");
    expect(sqlEmployee.fields.find((f: any) => f.name === "seenAt").kind).toBe("datetime");
    expect(sqlEmployee.fields.find((f: any) => f.name === "grade")).toMatchObject({ kind: "enum", enumValues: ["TIER_1", "TIER_2"] });
    expect(exclusion(sqlEmployee, "total")).toMatch(/Written by the database/);
    expect(exclusion(sqlEmployee, "teamId")).toMatch(/foreign keys/);
  });

  test("record identity: the single id column, or the model is unavailable with a reason", () => {
    expect(prismaConfig.models.Team).toMatchObject({ available: true, idKind: "string" });
    expect(prismaConfig.models.Membership.available).toBe(false);
    expect(prismaConfig.models.Membership.reason).toBe("Membership has no id column, which the panel identifies records by");
    expect(prismaConfig.models.Ledger.reason).toBe("Ledger has no id column, which the panel identifies records by");
    expect(sqlConfig.models.Pair.available).toBe(false);
  });

  test("the sample schemas: every model is addressable by its id", () => {
    const SAMPLE = path.join(__dirname, "sampleDBs");
    for (const schema of [prismaParser(path.join(SAMPLE, "schema.prisma")), sqlParser(path.join(SAMPLE, "schema.sqlite.sql"), "Sqlite")]) {
      const config = bulk.buildBulkSchema(schema);
      for (const model of schema.models) expect([model.name, config.models[model.name].available]).toEqual([model.name, true]);
      expect(fieldNames(config.models.Product)).toEqual(["name", "price", "stock", "status"]);
    }
  });
});

describe("shared values", () => {
  const employee = prismaConfig.models.Employee;
  const parse = (patch: unknown, today: string | null = null) => bulk.parseBulkPatch(employee, patch, today);
  const values = (result: any) => Object.fromEntries(result.changes.map((c: any) => [c.field.name, c.value]));

  test("set, clear and leave unchanged are distinct; an empty string is a value", () => {
    const result = parse([
      { field: "name", action: "set", value: "" },
      { field: "nickname", action: "clear" },
      { field: "salary", action: "set", value: "1200.50" },
      { field: "level", action: "set", value: 3 },
      { field: "active", action: "set", value: false },
      { field: "grade", action: "set", value: "TIER_2" },
      { field: "lastLogin", action: "set", value: "2024-05-31T14:30:00+02:00" },
      { field: "hiredOn", action: "set", value: "2024-02-29" },
      { field: "color", action: "set", value: "#AABBCC" },
    ]);
    expect(result.ok).toBe(true);
    expect(values(result)).toEqual({
      name: "",
      nickname: null,
      salary: "1200.50",
      level: "3",
      active: false,
      grade: "TIER_2",
      lastLogin: "2024-05-31T12:30:00.000Z",
      hiredOn: "2024-02-29",
      color: "#aabbcc",
    });
    expect(result.changes.find((c: any) => c.field.name === "nickname").action).toBe("clear");
    // Fields that aren't listed stay unchanged.
    expect(Object.keys(values(result))).not.toContain("bonus");
  });

  test("invalid shared values are all reported, each on its field", () => {
    const result = parse([
      { field: "salary", action: "set", value: "lots" },
      { field: "level", action: "set", value: 1.5 },
      { field: "grade", action: "set", value: "TIER_9" },
      { field: "hiredOn", action: "set", value: "2023-02-29" },
      { field: "name", action: "clear" },
      { field: "active", action: "set", value: "yes" },
      { field: "color", action: "set", value: "red" },
      { field: "email", action: "set", value: null },
    ]);
    expect(result.ok).toBe(false);
    expect(result.issues.map((i: any) => i.field)).toEqual(["salary", "level", "grade", "hiredOn", "name", "active", "color", "email"]);
    expect(result.issues.find((i: any) => i.field === "name").message).toBe("Name requires a value, so it can't be cleared");
    expect(result.issues.find((i: any) => i.field === "hiredOn").message).toBe("Hired on: Write a date as YYYY-MM-DD");
    expect(result.issues.find((i: any) => i.field === "grade").message).toMatch(/one of TIER_1, TIER_2/);
  });

  test("forbidden, unknown and repeated fields, and empty changes, are refused", () => {
    expect(parse([]).issues).toEqual([{ message: "Choose at least one field to change" }]);
    expect(parse({}).ok).toBe(false);
    const result = parse([
      { field: "id", action: "set", value: 5 },
      { field: "teamId", action: "set", value: "x" },
      { field: "passwordHash", action: "set", value: "x" },
      { field: "nope", action: "set", value: "x" },
      { field: "name", action: "set", value: "A" },
      { field: "name", action: "set", value: "B" },
      { field: "bonus", action: "replace", value: 1 },
    ]);
    expect(result.issues.map((i: any) => i.message)).toEqual([
      "Id can't be changed in bulk: The record's id",
      "Team id can't be changed in bulk: Relationships and foreign keys are changed one record at a time",
      "Password hash can't be changed in bulk: Credentials are changed one record at a time",
      "Employee has no field nope that can be changed in bulk",
      "name is listed more than once",
      'Bonus: the action must be "set", "clear" or "today"',
    ]);
  });

  test("Current date is offered on date-only fields and needs the attempt's resolved date", () => {
    expect(values(parse([{ field: "reviewedOn", action: "today" }], "2024-06-01"))).toEqual({ reviewedOn: "2024-06-01" });
    expect(parse([{ field: "reviewedOn", action: "today" }], null).issues[0].message).toBe("Current date needs your browser's time zone");
    expect(parse([{ field: "lastLogin", action: "today" }], "2024-06-01").issues[0].message).toBe("Current date is only offered for date fields");
    expect(bulk.usesToday([{ field: "reviewedOn", action: "today" }])).toBe(true);
    expect(bulk.usesToday([{ field: "reviewedOn", action: "clear" }])).toBe(false);
  });
});

describe("Current date", () => {
  test("is the calendar date in the updater's time zone, not the server's", () => {
    const instant = new Date("2024-06-01T02:30:00Z");
    expect(bulk.resolveBulkToday("UTC", instant)).toBe("2024-06-01");
    expect(bulk.resolveBulkToday("America/Sao_Paulo", instant)).toBe("2024-05-31");
    expect(bulk.resolveBulkToday("Asia/Tokyo", new Date("2024-05-31T15:30:00Z"))).toBe("2024-06-01");
  });

  test("an unknown or missing time zone resolves nothing", () => {
    expect(bulk.resolveBulkToday("Mars/Olympus", new Date())).toBeNull();
    expect(bulk.resolveBulkToday("", new Date())).toBeNull();
  });
});

describe("the per-attempt limit", () => {
  test("defaults to 100 and is configurable", () => {
    expect(bulk.readBulkUpdateLimit(undefined)).toBe(100);
    expect(bulk.readBulkUpdateLimit(" 250 ")).toBe(250);
    expect(() => bulk.readBulkUpdateLimit("0")).toThrow("ACARAJE_BULK_UPDATE_MAX_RECORDS must be a positive whole number");
    expect(() => bulk.readBulkUpdateLimit("ten")).toThrow();
  });

  test("an oversized target is explained with its count", () => {
    expect(bulk.bulkLimitProblem(100, 100)).toBeNull();
    expect(bulk.bulkLimitProblem(1250, 100)).toBe("1,250 records match, but one update can change at most 100. Narrow the filter.");
    expect(bulk.bulkLimitProblem(101, 100, "selected")).toBe("101 records are selected, but one update can change at most 100. Deselect records.");
  });
});

describe("comparing values", () => {
  const kind = (k: string) => ({ kind: k });

  test("a database's own representation of a value isn't a difference", () => {
    expect(bulk.sameBulkValue(kind("decimal"), "1200.50", "1200.5")).toBe(true);
    expect(bulk.sameBulkValue(kind("bigint"), 3n, "3")).toBe(true);
    expect(bulk.sameBulkValue(kind("int"), "12", 12)).toBe(true);
    expect(bulk.sameBulkValue(kind("boolean"), 1, true)).toBe(true);
    expect(bulk.sameBulkValue(kind("datetime"), new Date("2024-05-31T12:30:00Z"), "2024-05-31T12:30:00.000Z")).toBe(true);
    expect(bulk.sameBulkValue(kind("datetime"), "2024-05-31 12:30:00", "2024-05-31T12:30:00.000Z")).toBe(true);
    expect(bulk.sameBulkValue(kind("date"), new Date("2024-05-31T00:00:00Z"), "2024-05-31")).toBe(true);
    expect(bulk.sameBulkValue(kind("date"), new Date(2024, 4, 31), "2024-05-31")).toBe(true);
    expect(bulk.sameBulkValue(kind("uuid"), "ABC", "abc")).toBe(true);
  });

  test("empty string and NULL are distinct values", () => {
    expect(bulk.sameBulkValue(kind("string"), "", null)).toBe(false);
    expect(bulk.sameBulkValue(kind("string"), null, undefined)).toBe(true);
    expect(bulk.sameBulkValue(kind("string"), "1", 1)).toBe(true);
  });

  test("effectiveChanges keeps only what a record doesn't already hold", () => {
    const employee = prismaConfig.models.Employee;
    const { changes } = bulk.parseBulkPatch(employee, [
      { field: "salary", action: "set", value: "1200" },
      { field: "nickname", action: "clear" },
    ], null);
    expect(bulk.effectiveChanges(changes, { salary: "1200.00", nickname: null })).toEqual([]);
    expect(bulk.effectiveChanges(changes, { salary: "1000", nickname: null }).map((c: any) => c.field.name)).toEqual(["salary"]);
    expect(bulk.effectiveChanges(changes, { salary: "1200", nickname: "" }).map((c: any) => c.field.name)).toEqual(["nickname"]);
  });
});

describe("record ids", () => {
  test("are converted to the id column's type, de-duplicated, or refused", () => {
    expect(bulk.parseBulkIds(["1", 2, "2", " 3 "], "int")).toEqual([1, 2, 3]);
    expect(bulk.parseBulkIds(["9007199254740993"], "bigint")).toEqual([9007199254740993n]);
    expect(bulk.parseBulkIds(["a", "a", "b"], "string")).toEqual(["a", "b"]);
    expect(bulk.parseBulkIds(["1.5"], "int")).toBeNull();
    expect(bulk.parseBulkIds("1", "int")).toBeNull();
    expect(bulk.bulkIdKey(5n)).toBe("5");
  });
});

describe("generated panels with Bulk Update type-check", () => {
  test.each([
    ["prisma", "rest"],
    ["prisma", "trpc"],
    ["pure-sql", "rest"],
    ["pure-sql", "trpc"],
  ] as const)("%s + %s", (orm, api) => {
    expect(typeCheckPanel(generatedProject({ orm, api }))).toBe("");
  });
});
