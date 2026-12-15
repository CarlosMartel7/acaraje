/**
 * Bulk Update's workflow (lib/crud/bulk-records.ts and its Prisma/Kysely adapters), run as the
 * generator writes it: the REST PATCH /api/crud/<Model> route and the tRPC bulk procedures,
 * against a real in-memory SQLite database (pure SQL) and an in-memory stand-in for Prisma.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { cleanupProjects } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub, trpcInitStub, trpcRouterStub, TRPCErrorStub } from "./helpers/generated-module";
import { fakePrisma } from "./helpers/fake-prisma";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

jest.setTimeout(120000);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  cleanupProjects();
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-bulk-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

const SQL_SCHEMA = `
CREATE TABLE "Team" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL
);
CREATE TABLE "Employee" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "nickname" TEXT,
  "salary" DECIMAL NOT NULL,
  "grade" TEXT NOT NULL DEFAULT 'TIER_1', -- @enum TIER_1 | TIER_2
  "active" BOOLEAN NOT NULL DEFAULT 1,
  "reviewedOn" DATE,
  "teamId" INTEGER REFERENCES "Team"("id")
);
CREATE TABLE "Pair" (
  "a" INTEGER NOT NULL,
  "b" INTEGER NOT NULL,
  PRIMARY KEY ("a", "b")
);
`;

const PRISMA_SCHEMA = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Employee {
  id         Int       @id @default(autoincrement())
  name       String
  email      String    @unique
  nickname   String?
  salary     Decimal   @db.Decimal(10, 2)
  reviewedOn DateTime? @db.Date
}
`;

function parse(name: string, text: string): PrismaSchema.ParsedSchema {
  const file = path.join(tmpDir("schema"), name);
  fs.writeFileSync(file, text);
  return name.endsWith(".sql") ? sqlParser(file, "Sqlite") : prismaParser(file);
}

const json = (body: unknown) => ({ json: async () => body }) as any;

const EMPLOYEES = Array.from({ length: 30 }, (_, i) => ({
  name: `Employee ${i + 1}`,
  email: `e${i + 1}@x.io`,
  salary: i < 25 ? 1000 : 1200,
  grade: i % 2 === 0 ? "TIER_1" : "TIER_2",
}));

describe("preview on pure SQL (SQLite), REST and tRPC", () => {
  const schema = parse("schema.sql", SQL_SCHEMA);
  const restDir = tmpDir("sql-rest");
  generateCRUD(schema, "pure-sql", "rest", restDir);
  const trpcDir = tmpDir("sql-trpc");
  generateCRUD(schema, "pure-sql", "trpc", trpcDir);

  let db: any;
  let close: () => void;
  let preview: (model: string, request: Record<string, unknown>) => Promise<{ status: number; body: any }>;
  let trpcPreview: (model: string, request: Record<string, unknown>) => Promise<any>;

  beforeEach(async () => {
    ({ db, close } = createSqliteKysely(SQL_SCHEMA));
    const stubs = { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema } };
    preview = (model, request) => loadGeneratedModule(restDir, `app/api/crud/${model}/route.ts`, stubs).PATCH(json({ intent: "preview", ...request }));
    trpcPreview = (model, request) =>
      loadGeneratedModule(trpcDir, `server/trpc/routers/crud/models/${model}.ts`, {
        ...stubs,
        "@/server/trpc/init": trpcInitStub,
        "@trpc/server": { TRPCError: TRPCErrorStub },
      }).handlers.bulkPreview(request);
    await db.insertInto("Employee").values(EMPLOYEES).execute();
  });
  afterEach(() => close());

  const salaryTo = (value: number) => [{ field: "salary", action: "set", value }];
  const salaryFilter = (value: string) => ({ type: "group", combinator: "and", children: [{ field: "salary", operator: "equals", value }] });

  test("a filter matching records across pages is reviewed in full, with change and no-op counts", async () => {
    const res = await preview("Employee", {
      target: { mode: "filter", filters: { type: "group", combinator: "or", children: [{ field: "salary", operator: "equals", value: "1000" }, { field: "name", operator: "equals", value: "Employee 30" }] } },
      changes: [{ field: "salary", action: "set", value: 1200 }, { field: "grade", action: "set", value: "TIER_2" }],
    });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ready");
    const review = res.body.review;
    expect(review.ids).toEqual([...Array.from({ length: 25 }, (_, i) => String(i + 1)), "30"]);
    // Employee 30 already earns 1200 and is TIER_2; the others change.
    expect(review.counts).toEqual({ target: 26, change: 26 - 1, match: 1, excluded: 0 });
    expect(review.rows[0]).toEqual({
      id: "1",
      label: "Employee 1",
      current: { salary: "1000", grade: "TIER_1" },
      changes: ["salary", "grade"],
      proposed: { salary: "1200", grade: "TIER_2" },
    });
    expect(review.rows[1].changes).toEqual(["salary"]);
    expect(review.rows.at(-1)).toMatchObject({ id: "30", changes: [] });
    expect(review.changes).toEqual([
      { field: "salary", label: "Salary", action: "set", value: "1200" },
      { field: "grade", label: "Grade", action: "set", value: "TIER_2" },
    ]);
    expect(review.matchesAll).toBe(false);
    expect(review.limit).toBe(100);
  });

  test("tRPC answers the same review", async () => {
    const request = { target: { mode: "filter", filters: salaryFilter("1200") }, changes: salaryTo(1300) };
    const viaTrpc = await trpcPreview("Employee", request);
    const viaRest = await preview("Employee", request);
    expect(viaTrpc).toEqual(viaRest.body);
    expect(viaTrpc.review.ids).toEqual(["26", "27", "28", "29", "30"]);
  });

  test("a valid filter matching the whole table is flagged for the normal confirmation", async () => {
    const res = await preview("Employee", { target: { mode: "filter", filters: { type: "group", combinator: "and", children: [{ field: "salary", operator: "gt", value: "0" }] } }, changes: salaryTo(1) });
    expect(res.body.review).toMatchObject({ matchesAll: true, counts: { target: 30 } });
  });

  test("a filtered target needs an effective condition", async () => {
    for (const filters of [undefined, { type: "group", combinator: "and", children: [] }, { type: "group", combinator: "and", children: [{ type: "group", combinator: "or", children: [] }] }]) {
      const res = await preview("Employee", { target: { mode: "filter", filters }, changes: salaryTo(1) });
      expect(res.body).toEqual({ status: "invalid", issues: [{ message: "Add at least one filter condition. To change every record, use a condition every record meets." }] });
    }
    const bad = await preview("Employee", { target: { mode: "filter", filters: salaryFilter("lots") }, changes: salaryTo(1) });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/Invalid number value: lots/);
  });

  test("a selection is reviewed in the order it was made; a deleted record is excluded as missing", async () => {
    await db.deleteFrom("Employee").where("id", "=", 4).execute();
    const res = await preview("Employee", { target: { mode: "selected", ids: ["7", "4", "26"] }, changes: salaryTo(1200) });
    expect(res.body.review.ids).toEqual(["7", "26"]);
    expect(res.body.review.excluded).toEqual([{ id: "4", reason: "missing" }]);
    expect(res.body.review.counts).toEqual({ target: 2, change: 1, match: 1, excluded: 1 });
  });

  test("a filtered retry stays within the reviewed ids and excludes records that stopped matching", async () => {
    await db.updateTable("Employee").set({ salary: 900 }).where("id", "=", 2).execute();
    await db.deleteFrom("Employee").where("id", "=", 3).execute();
    // Employee 26 starts matching after the first review, but isn't one of its ids.
    await db.updateTable("Employee").set({ salary: 1000 }).where("id", "=", 26).execute();
    const res = await preview("Employee", { target: { mode: "filter", filters: salaryFilter("1000"), within: ["1", "2", "3"] }, changes: salaryTo(1200) });
    expect(res.body.review.ids).toEqual(["1"]);
    expect(res.body.review.excluded).toEqual([{ id: "2", reason: "not-matching" }, { id: "3", reason: "missing" }]);
    expect(res.body.review.matchesAll).toBe(false);
  });

  test("oversized and empty targets are explained", async () => {
    const many = await preview("Employee", { target: { mode: "filter", filters: salaryFilter("1000") }, changes: salaryTo(1) });
    expect(many.body.status).toBe("ready");
    process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS = "10";
    try {
      const filtered = await preview("Employee", { target: { mode: "filter", filters: salaryFilter("1000") }, changes: salaryTo(1) });
      expect(filtered.body).toEqual({ status: "oversized", count: 25, limit: 10, message: "25 records match, but one update can change at most 10. Narrow the filter." });
      const selected = await preview("Employee", { target: { mode: "selected", ids: Array.from({ length: 11 }, (_, i) => String(i + 1)) }, changes: salaryTo(1) });
      expect(selected.body).toMatchObject({ status: "oversized", count: 11, limit: 10 });
    } finally {
      delete process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS;
    }
    const none = await preview("Employee", { target: { mode: "filter", filters: salaryFilter("5") }, changes: salaryTo(1) });
    expect(none.body.review.counts).toEqual({ target: 0, change: 0, match: 0, excluded: 0 });
    const nothingSelected = await preview("Employee", { target: { mode: "selected", ids: [] }, changes: salaryTo(1) });
    expect(nothingSelected.body).toEqual({ status: "invalid", issues: [{ message: "Select at least one record to update" }] });
  });

  test("an already-matching batch reports every record as matching", async () => {
    const res = await preview("Employee", { target: { mode: "filter", filters: salaryFilter("1200") }, changes: salaryTo(1200) });
    expect(res.body.review.counts).toEqual({ target: 5, change: 0, match: 5, excluded: 0 });
  });

  test("invalid shared values, forbidden fields and malformed requests are refused before reading", async () => {
    const invalid = await preview("Employee", {
      target: { mode: "selected", ids: ["1"] },
      changes: [{ field: "salary", action: "set", value: "x" }, { field: "teamId", action: "set", value: 1 }, { field: "name", action: "clear" }],
    });
    expect(invalid.body.status).toBe("invalid");
    expect(invalid.body.issues.map((i: any) => i.field)).toEqual(["salary", "teamId", "name"]);

    expect((await preview("Employee", { target: { mode: "selected", ids: ["x"] }, changes: salaryTo(1) })).status).toBe(400);
    expect((await preview("Employee", { changes: salaryTo(1) })).status).toBe(400);
    expect((await preview("Employee", { target: { mode: "selected", ids: ["1"] } })).status).toBe(400);
  });

  test("empty strings, NULL clears and Current date are reviewed as distinct values", async () => {
    await db.updateTable("Employee").set({ nickname: "" }).where("id", "=", 1).execute();
    const now = new Date();
    const res = await preview("Employee", {
      target: { mode: "selected", ids: ["1", "2"] },
      changes: [{ field: "nickname", action: "clear" }, { field: "reviewedOn", action: "today" }],
      timeZone: "Pacific/Kiritimati",
    });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Kiritimati" }).format(now);
    expect(res.body.review.today).toBe(today);
    expect(res.body.review.changes.find((c: any) => c.field === "reviewedOn")).toMatchObject({ action: "today", value: today });
    expect(res.body.review.rows[0]).toMatchObject({ current: { nickname: "", reviewedOn: null }, changes: ["nickname", "reviewedOn"] });
    expect(res.body.review.rows[1]).toMatchObject({ current: { nickname: null }, changes: ["reviewedOn"] });

    const noZone = await preview("Employee", { target: { mode: "selected", ids: ["1"] }, changes: [{ field: "reviewedOn", action: "today" }] });
    expect(noZone.body.status).toBe("invalid");
  });

  test("a model without a supported identity explains why it is unavailable", async () => {
    const res = await preview("Pair", { target: { mode: "selected", ids: ["1"] }, changes: [] });
    expect(res.body).toEqual({ status: "unavailable", reason: "Pair has no id column, which the panel identifies records by" });
  });

  test("nothing is written by a preview", async () => {
    const before = await db.selectFrom("Employee").selectAll().execute();
    await preview("Employee", { target: { mode: "filter", filters: salaryFilter("1000") }, changes: salaryTo(1200) });
    expect(await db.selectFrom("Employee").selectAll().execute()).toEqual(before);
  });
});

describe("preview on Prisma", () => {
  const schema = parse("schema.prisma", PRISMA_SCHEMA);
  const dir = tmpDir("prisma-rest");
  generateCRUD(schema, "prisma", "rest", dir);

  test("filters, selections and Prisma's value types are reviewed like on SQL", async () => {
    const decimal = (text: string) => ({ toString: () => text, toJSON: () => text });
    const fake = fakePrisma(
      {
        employee: Array.from({ length: 30 }, (_, i) => ({
          id: i + 1,
          name: `Employee ${i + 1}`,
          email: `e${i + 1}@x.io`,
          nickname: null,
          salary: decimal(i < 25 ? "1000.00" : "1200.00"),
          reviewedOn: i === 0 ? new Date("2024-05-31T00:00:00Z") : null,
        })),
      },
      { withLedger: false },
    );
    const route = loadGeneratedModule(dir, "app/api/crud/Employee/route.ts", {
      "next/server": nextServerStub,
      "@/lib/prisma": { prisma: fake.prisma },
      "@prisma/client": { Prisma: {} },
      "@/lib/parsed-schema": { parsedSchema: schema },
    });

    const filtered = await route.PATCH(json({
      intent: "preview",
      target: { mode: "filter", filters: { type: "group", combinator: "and", children: [{ field: "name", operator: "startsWith", value: "employee 2" }] } },
      changes: [{ field: "salary", action: "set", value: "1200" }],
    }));
    expect(filtered.status).toBe(200);
    // Case-insensitive on PostgreSQL: "Employee 2" and "Employee 20" to "Employee 29".
    expect(filtered.body.review.ids).toEqual(["2", ...Array.from({ length: 10 }, (_, i) => String(20 + i))]);
    // 2 and 20 to 25 earn 1000; 26 to 29 already earn 1200.
    expect(filtered.body.review.counts).toMatchObject({ change: 7, match: 4 });
    expect(filtered.body.review.rows[0].current).toEqual({ salary: "1000.00" });

    const selected = await route.PATCH(json({
      intent: "preview",
      target: { mode: "selected", ids: [1, "2", "99"] },
      changes: [{ field: "reviewedOn", action: "set", value: "2024-05-31" }],
    }));
    expect(selected.body.review.rows.map((r: any) => [r.id, r.current.reviewedOn, r.changes])).toEqual([
      ["1", "2024-05-31", []],
      ["2", null, ["reviewedOn"]],
    ]);
    expect(selected.body.review.excluded).toEqual([{ id: "99", reason: "missing" }]);
  });

  test("an unknown intent is refused", async () => {
    const route = loadGeneratedModule(dir, "app/api/crud/Employee/route.ts", {
      "next/server": nextServerStub,
      "@/lib/prisma": { prisma: fakePrisma({ employee: [] }).prisma },
      "@/lib/parsed-schema": { parsedSchema: schema },
    });
    const res = await route.PATCH(json({ intent: "nope" }));
    expect(res.status).toBe(400);
  });
});

describe("the tRPC router", () => {
  const schema = parse("schema.sql", SQL_SCHEMA);
  const dir = tmpDir("sql-router");
  generateCRUD(schema, "pure-sql", "trpc", dir);

  test("explains that a protected handler file written before Bulk Update doesn't support it", async () => {
    const legacy = { handlers: { list: async () => ({}) } };
    const { crudRouter } = loadGeneratedModule(dir, "server/trpc/routers/crud/index.ts", {
      "@/server/trpc/init": trpcRouterStub(),
      "@trpc/server": { TRPCError: TRPCErrorStub },
      "./models/Team": legacy,
      "./models/Employee": legacy,
      "./models/Pair": legacy,
    });
    await expect(crudRouter.bulkPreview.call({ model: "Employee", target: {}, changes: [] })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "Bulk Update isn't available for Employee: its protected handlers predate Bulk Update",
    });
  });
});
