/**
 * Regression (PR #37 audit, finding 5): the batch limit left some filtered reads unbounded.
 * - A filtered retry carries the first review's ids (`within`). When few still matched, the
 *   small count passed the limit, and every remaining id was then looked up, however many the
 *   request sent.
 * - A filtered read loaded every matching row and checked the limit only afterwards, so rows that
 *   started matching between the count and the read were all loaded first.
 *
 * A retry's id list is checked against the limit before any query, and the filtered read is bounded
 * in the database (one row past the limit, to tell an oversized target). Run on the generated
 * lib/crud/bulk-records.ts with a reader that records its calls, through the REST route on a real
 * in-memory SQLite database, and on Prisma (an in-memory stand-in).
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { sqlParser } from "../../src/steps/sql-parser";
import { fakePrisma } from "../helpers/fake-prisma";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

jest.setTimeout(120000);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-bulk-bounded-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const TABLE = `CREATE TABLE "Employee" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "salary" DECIMAL NOT NULL
);`;
const schemaFile = path.join(dir, "schema.sql");
fs.writeFileSync(schemaFile, TABLE);
const schema = sqlParser(schemaFile, "Sqlite");
generateCRUD(schema, "pure-sql", "rest", dir);

const records = loadGeneratedModule(dir, "lib/crud/bulk-records.ts", { "@/lib/parsed-schema": { parsedSchema: schema } });
const config = records.bulkModel("Employee");
const nameContains = (value: string) => ({ type: "group", combinator: "and", children: [{ field: "name", operator: "contains", value }] });
const salaryIs = (value: string) => ({ type: "group", combinator: "and", children: [{ field: "salary", operator: "equals", value }] });

/** A reader over `rows` that records every call; `count` answers what the test says. */
function recordingReader(rows: Record<string, unknown>[], count: number) {
  const calls: { kind: "count" | "read"; ids?: unknown[]; limit?: number }[] = [];
  return {
    calls,
    reader: {
      count: async (where: any) => (calls.push({ kind: "count", ids: where.ids }), count),
      read: async (where: any, _columns: string[], limit?: number) => {
        calls.push({ kind: "read", ids: where.ids, limit });
        const matching = where.ids ? rows.filter((row) => where.ids.map(String).includes(String(row.id))) : rows;
        return limit === undefined ? matching : matching.slice(0, limit);
      },
    },
  };
}

test("a retry whose id list is over the limit is refused before any query", async () => {
  const { reader, calls } = recordingReader([{ id: 1 }], 1);
  const within = Array.from({ length: 10 }, (_, i) => String(i + 1));
  const result = await records.readTarget(config, { mode: "filter", filters: salaryIs("1000"), within }, reader, ["id"], 3);
  expect(result).toMatchObject({ status: "oversized", count: 10, limit: 3 });
  expect(calls).toEqual([]);
});

test("a filter that gains matches between the count and the read is read only one row past the limit", async () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ id: i + 1 }));
  const { reader, calls } = recordingReader(rows, 3);
  const result = await records.readTarget(config, { mode: "filter", filters: salaryIs("1000") }, reader, ["id"], 3);
  expect(result).toMatchObject({ status: "oversized", limit: 3 });
  expect(calls.filter((call) => call.kind === "read")).toEqual([{ kind: "read", ids: undefined, limit: 4 }]);
});

describe("through the REST route on SQLite", () => {
  const previous = process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS;
  let db: any;
  let close: () => void;
  beforeEach(() => {
    process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS = "3";
    ({ db, close } = createSqliteKysely(TABLE));
  });
  afterEach(() => {
    close();
    if (previous === undefined) delete process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS;
    else process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS = previous;
  });

  test("an oversized retry id list is refused, though few of its records still match", async () => {
    await db
      .insertInto("Employee")
      .values(Array.from({ length: 10 }, (_, i) => ({ name: `Employee ${i + 1}`, salary: i === 0 ? 1000 : 2000 })))
      .execute();
    const { PATCH } = loadGeneratedModule(dir, "app/api/crud/Employee/route.ts", { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema } });
    const within = Array.from({ length: 10 }, (_, i) => String(i + 1));
    const res = await PATCH({
      json: async () => ({ intent: "preview", target: { mode: "filter", filters: salaryIs("1000"), within }, changes: [{ field: "name", action: "set", value: "x" }] }),
    });
    expect(res.body).toMatchObject({ status: "oversized", count: 10, limit: 3 });
  });
});

describe("on Prisma", () => {
  const prismaDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-bulk-bounded-prisma-"));
  afterAll(() => fs.rmSync(prismaDir, { recursive: true, force: true }));
  const prismaFile = path.join(prismaDir, "schema.prisma");
  fs.writeFileSync(
    prismaFile,
    `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Employee {
  id     Int     @id @default(autoincrement())
  name   String
  salary Decimal
}
`,
  );
  const prismaSchema = prismaParser(prismaFile);
  generateCRUD(prismaSchema, "prisma", "rest", prismaDir);

  test("the filtered read asks the database for one row past the limit", async () => {
    const previous = process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS;
    process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS = "3";
    try {
      const fake = fakePrisma({ employee: Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: `Employee ${i + 1}`, salary: "1000" })) }, { withLedger: false });
      // Only 3 matched when counted; 10 match by the time they are read.
      fake.prisma.employee.count = async () => 3;
      const findMany = fake.prisma.employee.findMany;
      const takes: unknown[] = [];
      fake.prisma.employee.findMany = (args: any) => (takes.push(args.take), findMany(args));
      const { PATCH } = loadGeneratedModule(prismaDir, "app/api/crud/Employee/route.ts", {
        "next/server": nextServerStub,
        "@/lib/prisma": { prisma: fake.prisma },
        "@prisma/client": { Prisma: {} },
        "@/lib/parsed-schema": { parsedSchema: prismaSchema },
      });
      const res = await PATCH({ json: async () => ({ intent: "preview", target: { mode: "filter", filters: nameContains("Employee") }, changes: [{ field: "name", action: "set", value: "x" }] }) });
      expect(res.body).toMatchObject({ status: "oversized", count: 4, limit: 3 });
      expect(takes).toEqual([4]);
    } finally {
      if (previous === undefined) delete process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS;
      else process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS = previous;
    }
  });
});
