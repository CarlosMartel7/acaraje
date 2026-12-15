/**
 * Bulk Update's confirmed write (commitBulkUpdate in lib/crud/bulk-records.ts and its Prisma and
 * Kysely adapters), run as the generator writes it: the REST PATCH /api/crud/<Model> route with
 * intent "commit" and the tRPC bulkUpdate handler, against a real in-memory SQLite database (pure
 * SQL) and an in-memory stand-in for Prisma. Every attempt is all or nothing.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { cleanupProjects } from "./helpers/generated-project";
import { loadGeneratedModule, nextServerStub, trpcInitStub, TRPCErrorStub } from "./helpers/generated-module";
import { fakePrisma } from "./helpers/fake-prisma";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

jest.setTimeout(120000);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  cleanupProjects();
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-bulk-commit-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

const SQL_SCHEMA = `
CREATE TABLE "Employee" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "nickname" TEXT,
  "salary" DECIMAL NOT NULL CHECK ("salary" < 5000 OR "grade" = 'TIER_2'),
  "grade" TEXT NOT NULL DEFAULT 'TIER_1', -- @enum TIER_1 | TIER_2
  "active" BOOLEAN NOT NULL DEFAULT 1,
  "reviewedOn" DATE
);
`;

// Not part of the parsed schema: records every UPDATE, to show which rows an attempt touched.
const UPDATE_LOG = `
CREATE TABLE "UpdateLog" ("employeeId" INTEGER NOT NULL);
CREATE TRIGGER "employee_updates" AFTER UPDATE ON "Employee" BEGIN
  INSERT INTO "UpdateLog" ("employeeId") VALUES (NEW."id");
END;
`;

const PRISMA_SCHEMA = `
datasource db {
  provider = "mysql"
  url      = env("DATABASE_URL")
}

model Employee {
  id         Int       @id @default(autoincrement())
  name       String
  email      String    @unique
  salary     Decimal   @db.Decimal(10, 2)
  reviewedOn DateTime? @db.Date

  @@map("employees")
}
`;

function parse(name: string, text: string): PrismaSchema.ParsedSchema {
  const file = path.join(tmpDir("schema"), name);
  fs.writeFileSync(file, text);
  return name.endsWith(".sql") ? sqlParser(file, "Sqlite") : prismaParser(file);
}

const json = (body: unknown) => ({ json: async () => body }) as any;

const salaryFilter = (value: string) => ({ type: "group", combinator: "and", children: [{ field: "salary", operator: "equals", value }] });

/** A commit request confirming a ready review. */
function confirm(request: Record<string, unknown>, review: any): Record<string, unknown> {
  return {
    ...request,
    reviewed: {
      ids: review.ids,
      ...(review.today ? { today: review.today } : {}),
      current: Object.fromEntries(review.rows.map((row: any) => [row.id, row.current])),
    },
  };
}

describe("commit on pure SQL (SQLite)", () => {
  const schema = parse("schema.sql", SQL_SCHEMA);
  const restDir = tmpDir("sql-rest");
  generateCRUD(schema, "pure-sql", "rest", restDir);
  const trpcDir = tmpDir("sql-trpc");
  generateCRUD(schema, "pure-sql", "trpc", trpcDir);

  let db: any;
  let close: () => void;
  let stubs: Record<string, unknown>;
  let patch: (body: Record<string, unknown>) => Promise<{ status: number; body: any }>;
  let trpc: () => any;

  /** Reviews a request, then confirms that review as is. */
  async function reviewAndCommit(request: Record<string, unknown>, between?: () => Promise<void>) {
    const preview = await patch({ intent: "preview", ...request });
    expect(preview.body.status).toBe("ready");
    await between?.();
    return patch({ intent: "commit", ...confirm(request, preview.body.review) });
  }

  const employees = () => db.selectFrom("Employee").selectAll().orderBy("id").execute();
  const touched = async () => (await db.selectFrom("UpdateLog").select("employeeId").execute()).map((r: any) => r.employeeId);

  beforeEach(async () => {
    ({ db, close } = createSqliteKysely(SQL_SCHEMA + UPDATE_LOG));
    stubs = { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema } };
    patch = (body) => loadGeneratedModule(restDir, "app/api/crud/Employee/route.ts", stubs).PATCH(json(body));
    trpc = () =>
      loadGeneratedModule(trpcDir, "server/trpc/routers/crud/models/Employee.ts", {
        ...stubs,
        "@/server/trpc/init": trpcInitStub,
        "@trpc/server": { TRPCError: TRPCErrorStub },
      }).handlers;
    await db
      .insertInto("Employee")
      .values(
        Array.from({ length: 6 }, (_, i) => ({
          name: `Employee ${i + 1}`,
          email: `e${i + 1}@x.io`,
          salary: i < 4 ? 1000 : 1200,
          grade: i === 0 || i >= 4 ? "TIER_2" : "TIER_1",
        })),
      )
      .execute();
  });
  afterEach(() => close());

  test("a reviewed filter is committed in one attempt; records already matching are not touched", async () => {
    const request = {
      target: { mode: "filter", filters: { type: "group", combinator: "or", children: [{ field: "salary", operator: "equals", value: "1000" }, { field: "name", operator: "equals", value: "Employee 5" }] } },
      changes: [{ field: "salary", action: "set", value: 1200 }, { field: "grade", action: "set", value: "TIER_2" }],
    };
    const res = await reviewAndCommit(request);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: "updated",
      model: "Employee",
      updated: ["1", "2", "3", "4"],
      matching: ["5"],
      // Employee 1 was already TIER_2.
      written: { "1": ["salary"], "2": ["salary", "grade"], "3": ["salary", "grade"], "4": ["salary", "grade"] },
      counts: { updated: 4, match: 1 },
    });
    const rows = await employees();
    expect(rows.map((r: any) => [Number(r.salary), r.grade])).toEqual([
      [1200, "TIER_2"],
      [1200, "TIER_2"],
      [1200, "TIER_2"],
      [1200, "TIER_2"],
      [1200, "TIER_2"],
      [1200, "TIER_2"],
    ]);
    // Employee 5 already held both values; Employee 6 was never targeted.
    expect((await touched()).sort()).toEqual([1, 2, 3, 4]);
  });

  test("tRPC commits the same way", async () => {
    const request = { target: { mode: "selected", ids: ["2", "3"] }, changes: [{ field: "nickname", action: "set", value: "" }] };
    const preview = await trpc().bulkPreview(request);
    const result = await trpc().bulkUpdate(confirm(request, preview.review));
    expect(result).toEqual({ status: "updated", model: "Employee", updated: ["2", "3"], matching: [], written: { "2": ["nickname"], "3": ["nickname"] }, counts: { updated: 2, match: 0 } });
    // An empty string is a value, distinct from NULL.
    expect((await employees()).map((r: any) => r.nickname)).toEqual([null, "", "", null, null, null]);
  });

  test("a written field changed since the review stops the attempt, with nothing written", async () => {
    const request = { target: { mode: "selected", ids: ["1", "2", "3"] }, changes: [{ field: "salary", action: "set", value: 1500 }] };
    const res = await reviewAndCommit(request, async () => {
      await db.updateTable("Employee").set({ salary: 1100 }).where("id", "=", 2).execute();
    });
    expect(res.body).toEqual({
      status: "conflict",
      conflicts: [{ id: "2", reason: "changed", message: "Changed since the review: salary", fields: [{ field: "salary", reviewed: "1000", latest: "1100", proposed: "1500" }] }],
    });
    expect((await employees()).map((r: any) => Number(r.salary))).toEqual([1000, 1100, 1000, 1000, 1200, 1200]);
    expect(await touched()).toEqual([2]);
  });

  test("an unrelated field changed since the review doesn't stop the attempt", async () => {
    const request = { target: { mode: "selected", ids: ["1", "2"] }, changes: [{ field: "salary", action: "set", value: 1500 }] };
    const res = await reviewAndCommit(request, async () => {
      await db.updateTable("Employee").set({ name: "Renamed" }).where("id", "=", 2).execute();
    });
    expect(res.body.status).toBe("updated");
    expect((await employees())[1]).toMatchObject({ name: "Renamed", salary: 1500 });
  });

  test("a deleted record, and one that stopped matching, stop a filtered attempt; a newly matching one stays out", async () => {
    const request = { target: { mode: "filter", filters: salaryFilter("1000") }, changes: [{ field: "nickname", action: "set", value: "x" }] };
    const res = await reviewAndCommit(request, async () => {
      await db.deleteFrom("Employee").where("id", "=", 1).execute();
      await db.updateTable("Employee").set({ salary: 900 }).where("id", "=", 2).execute();
      await db.updateTable("Employee").set({ salary: 1000 }).where("id", "=", 5).execute();
    });
    expect(res.body.status).toBe("conflict");
    // In review order.
    expect(res.body.conflicts).toEqual([
      { id: "1", reason: "missing", message: "No longer exists" },
      { id: "2", reason: "not-matching", message: "No longer matches the filter" },
    ]);

    // Update remaining: a new review within the same ids, without the excluded records.
    const retry = { target: { mode: "filter", filters: salaryFilter("1000"), within: ["3", "4"] }, changes: request.changes };
    const done = await reviewAndCommit(retry);
    expect(done.body).toMatchObject({ status: "updated", updated: ["3", "4"] });
    expect((await employees()).find((r: any) => r.id === 5).nickname).toBeNull();
  });

  test("records that would share a unique value are all named, before anything is written", async () => {
    const request = { target: { mode: "selected", ids: ["1", "2"] }, changes: [{ field: "email", action: "set", value: "team@x.io" }] };
    const res = await reviewAndCommit(request);
    expect(res.body).toEqual({
      status: "conflict",
      conflicts: [
        { id: "1", reason: "collision", message: "Email must be unique, and records 2 would get the same value", with: ["2"] },
        { id: "2", reason: "collision", message: "Email must be unique, and records 1 would get the same value", with: ["1"] },
      ],
    });
    expect(await touched()).toEqual([]);
  });

  test("a constraint the database enforces names the record whose statement failed", async () => {
    const request = { target: { mode: "selected", ids: ["3"] }, changes: [{ field: "email", action: "set", value: "e6@x.io" }] };
    const res = await reviewAndCommit(request);
    expect(res.body).toEqual({ status: "conflict", conflicts: [{ id: "3", reason: "rejected", message: "Another record already has this Email" }] });
  });

  test("a refusal the database doesn't attribute fails the whole attempt; earlier writes roll back", async () => {
    // Employee 1 is TIER_2 and may earn 6000; the CHECK constraint refuses it for Employee 2.
    const errors = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const request = { target: { mode: "selected", ids: ["1", "2"] }, changes: [{ field: "salary", action: "set", value: 6000 }] };
      const res = await reviewAndCommit(request);
      expect(res.body).toEqual({ status: "failed", message: "The database refused the update, so nothing was changed. Try again, or cancel." });
      expect(errors).toHaveBeenCalledWith("Bulk update was refused", expect.anything());
    } finally {
      errors.mockRestore();
    }
    expect((await employees()).map((r: any) => Number(r.salary)).slice(0, 2)).toEqual([1000, 1000]);
    expect(await touched()).toEqual([]);
  });

  test("Current date asks for confirmation again when it changed after the review", async () => {
    const request = {
      target: { mode: "selected", ids: ["1"] },
      changes: [{ field: "reviewedOn", action: "today" }],
      timeZone: "UTC",
      reviewed: { ids: ["1"], today: "2000-01-01", current: { "1": { reviewedOn: null } } },
    };
    const res = await patch({ intent: "commit", ...request });
    const today = new Date().toISOString().slice(0, 10);
    expect(res.body).toEqual({ status: "date-changed", reviewed: "2000-01-01", today });
    expect(await touched()).toEqual([]);

    const fresh = await reviewAndCommit({ ...request, reviewed: undefined });
    expect(fresh.body).toMatchObject({ status: "updated", today, updated: ["1"] });
    expect((await employees())[0].reviewedOn).toBe(today);
  });

  test("the limit is enforced again on commit", async () => {
    process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS = "2";
    try {
      const res = await patch({
        intent: "commit",
        target: { mode: "selected", ids: ["1"] },
        changes: [{ field: "nickname", action: "clear" }],
        reviewed: { ids: ["1", "2", "3"], current: { "1": { nickname: null }, "2": { nickname: null }, "3": { nickname: null } } },
      });
      expect(res.body).toMatchObject({ status: "oversized", count: 3, limit: 2 });
    } finally {
      delete process.env.ACARAJE_BULK_UPDATE_MAX_RECORDS;
    }
  });

  test("a commit without the review it confirms is refused", async () => {
    const base = { intent: "commit", target: { mode: "selected", ids: ["1"] }, changes: [{ field: "nickname", action: "clear" }] };
    expect((await patch(base)).status).toBe(400);
    const partial = await patch({ ...base, reviewed: { ids: ["1"], current: { "1": { salary: "1000" } } } });
    expect(partial.status).toBe(400);
    expect(partial.body.error).toBe("Review the change again: the review doesn't show Nickname for record 1");
    expect(await touched()).toEqual([]);
  });

  test("custom rules run inside the transaction and can refuse records", async () => {
    const { commitKyselyBulkUpdate } = loadGeneratedModule(restDir, "lib/crud/kysely-bulk-update.ts", stubs);
    const seen: unknown[] = [];
    const rules = {
      async checkRow(tx: any, row: { id: string; before: Record<string, unknown>; changes: Record<string, unknown> }) {
        seen.push(row);
        // The rule reads through the attempt's own transaction.
        const { grade } = await tx.selectFrom("Employee").select("grade").where("id", "=", Number(row.id)).executeTakeFirstOrThrow();
        return grade === "TIER_1" && Number(row.changes.salary) > 1100 ? "Tier 1 salaries stop at 1100" : null;
      },
    };
    const request = {
      target: { mode: "selected", ids: ["1", "2"] },
      changes: [{ field: "salary", action: "set", value: 1150 }],
      reviewed: { ids: ["1", "2"], current: { "1": { salary: "1000" }, "2": { salary: "1000" } } },
    };
    const result = await commitKyselyBulkUpdate(db, { model: "Employee", request, limit: 100, dialect: "sqlite", rules, audit: { action: "Update", actor: "test" } });
    expect(result).toEqual({ status: "conflict", conflicts: [{ id: "2", reason: "rejected", message: "Tier 1 salaries stop at 1100" }] });
    expect(seen).toEqual([
      { id: "1", before: { salary: "1000" }, changes: { salary: "1150" } },
      { id: "2", before: { salary: "1000" }, changes: { salary: "1150" } },
    ]);
    expect(await touched()).toEqual([]);
  });
});

describe("a model whose record route is protected", () => {
  const schema = parse("schema.sql", SQL_SCHEMA);
  const dir = tmpDir("protected");
  generateCRUD(schema, "pure-sql", "rest", dir, [], ["Employee/[id]"]);

  test("keeps Bulk Update off until its custom update rules are added to BULK_RULES", async () => {
    const { db, close } = createSqliteKysely(SQL_SCHEMA);
    try {
      const route = loadGeneratedModule(dir, "app/api/crud/Employee/route.ts", { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema } });
      const reason = "Bulk Update is off for Employee until its custom update rules are added to its bulk handler (BULK_RULES)";
      for (const intent of ["preview", "commit"]) {
        const res = await route.PATCH(json({ intent, target: { mode: "selected", ids: ["1"] }, changes: [], reviewed: { ids: ["1"], current: {} } }));
        expect(res.body).toEqual({ status: "unavailable", reason });
      }
    } finally {
      close();
    }
    expect(fs.readFileSync(path.join(dir, "app/api/crud/Employee/route.ts"), "utf-8")).toContain("const BULK_RULES: BulkUpdateRules | null = null;");
  });
});

describe("commit on Prisma", () => {
  const schema = parse("schema.prisma", PRISMA_SCHEMA);
  const dir = tmpDir("prisma");
  generateCRUD(schema, "prisma", "rest", dir);

  function setup(engine = "InnoDB") {
    const fake = fakePrisma(
      {
        employee: [1, 2, 3].map((id) => ({ id, name: `Employee ${id}`, email: `e${id}@x.io`, salary: "1000.00", reviewedOn: null })),
      },
      { withLedger: false, uniques: { employee: ["email"] } },
    );
    const queryRaw = fake.prisma.$queryRawUnsafe;
    const engineQueries: unknown[][] = [];
    fake.prisma.$queryRawUnsafe = async (sql: string, ...params: unknown[]) => {
      if (/information_schema\.TABLES/.test(sql)) {
        engineQueries.push(params);
        return [{ engine }];
      }
      return queryRaw(sql, ...params);
    };
    const route = loadGeneratedModule(dir, "app/api/crud/Employee/route.ts", {
      "next/server": nextServerStub,
      "@/lib/prisma": { prisma: fake.prisma },
      "@prisma/client": { Prisma: {} },
      "@/lib/parsed-schema": { parsedSchema: schema },
    });
    const patch = (body: Record<string, unknown>) => route.PATCH(json(body));
    return { fake, patch, engineQueries };
  }

  const request = { target: { mode: "selected", ids: ["1", "2", "3"] }, changes: [{ field: "salary", action: "set", value: "1200.50" }, { field: "reviewedOn", action: "set", value: "2024-05-31" }] };

  test("writes each record with a guarded update in one interactive transaction", async () => {
    const { fake, patch, engineQueries } = setup();
    const preview = await patch({ intent: "preview", ...request });
    const res = await patch({ intent: "commit", ...confirm(request, preview.body.review) });

    expect(res.body).toEqual({
      status: "updated",
      model: "Employee",
      updated: ["1", "2", "3"],
      matching: [],
      written: { "1": ["salary", "reviewedOn"], "2": ["salary", "reviewedOn"], "3": ["salary", "reviewedOn"] },
      counts: { updated: 3, match: 0 },
    });
    expect(fake.tables().employee[0]).toMatchObject({ salary: "1200.50", reviewedOn: new Date("2024-05-31T00:00:00.000Z") });
    expect(fake.transactions).toEqual([{ maxWait: 10_000, timeout: 60_000 }]);
    // The storage engine of the mapped table is checked on MySQL.
    expect(engineQueries).toEqual([["employees"]]);
  });

  test("a table that can't roll back makes Bulk Update unavailable", async () => {
    const { fake, patch } = setup("MyISAM");
    const preview = await patch({ intent: "preview", ...request });
    const res = await patch({ intent: "commit", ...confirm(request, preview.body.review) });
    expect(res.body).toEqual({
      status: "unavailable",
      reason: "Bulk Update needs a transactional table, and employees uses the MyISAM storage engine, which can't roll back a failed update",
    });
    expect(fake.tables().employee[0].salary).toBe("1000.00");
  });

  test("a record changed while the attempt writes rolls the attempt back and is explained", async () => {
    const { fake, patch } = setup();
    const preview = await patch({ intent: "preview", ...request });
    fake.hooks.beforeUpdate = (_model, _where, _data, rows) => {
      // Another transaction commits a new salary for Employee 2 after this attempt read it.
      const changed = rows.find((row) => row.id === 2);
      if (changed && changed.salary === "1000.00") {
        changed.salary = "999.00";
        fake.tables().employee[1].salary = "999.00";
      }
    };
    const res = await patch({ intent: "commit", ...confirm(request, preview.body.review) });
    expect(res.body).toEqual({
      status: "conflict",
      conflicts: [{ id: "2", reason: "changed", message: "Changed since the review: salary", fields: [{ field: "salary", reviewed: "1000.00", latest: "999.00", proposed: "1200.50" }] }],
    });
    // Employee 1 was written first, and rolled back with the rest.
    expect(fake.tables().employee[0].salary).toBe("1000.00");
  });

  test("a unique violation on a later record rolls back the earlier ones and names it", async () => {
    const { fake, patch } = setup();
    const preview = await patch({ intent: "preview", ...request });
    fake.hooks.beforeUpdate = (_model, where) => {
      if (JSON.stringify(where).includes('"in":[3]')) throw Object.assign(new Error("Unique constraint failed"), { code: "P2002", meta: { target: ["salary"] } });
    };
    const res = await patch({ intent: "commit", ...confirm(request, preview.body.review) });
    expect(res.body).toEqual({ status: "conflict", conflicts: [{ id: "3", reason: "rejected", message: "Another record already has this Salary" }] });
    expect(fake.tables().employee.map((row) => row.salary)).toEqual(["1000.00", "1000.00", "1000.00"]);
  });
});
