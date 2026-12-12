/**
 * Resolving a paused Bulk Update: records' own values (overrides), leaving a field of a record
 * unchanged, excluding records, Update remaining, and retries that stay within the first review's
 * ids and are checked again. Run through the generated REST route against a real in-memory SQLite
 * database, plus the tRPC router's input and the panel's draft rules.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { sqlParser } from "../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub, trpcRouterStub, TRPCErrorStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

jest.setTimeout(120000);

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tmpDir(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-bulk-retry-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

const SQL_SCHEMA = `
CREATE TABLE "Employee" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "nickname" TEXT,
  "salary" DECIMAL NOT NULL,
  "grade" TEXT NOT NULL DEFAULT 'TIER_1' -- @enum TIER_1 | TIER_2
);
`;

const schemaFile = path.join(tmpDir("schema"), "schema.sql");
fs.writeFileSync(schemaFile, SQL_SCHEMA);
const schema = sqlParser(schemaFile, "Sqlite");
const restDir = tmpDir("rest");
generateCRUD(schema, "pure-sql", "rest", restDir);
const trpcDir = tmpDir("trpc");
generateCRUD(schema, "pure-sql", "trpc", trpcDir);

const json = (body: unknown) => ({ json: async () => body }) as any;
const salaryFilter = (value: string) => ({ type: "group", combinator: "and", children: [{ field: "salary", operator: "equals", value }] });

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

describe("resolving a paused attempt", () => {
  let db: any;
  let close: () => void;
  let patch: (body: Record<string, unknown>) => Promise<{ status: number; body: any }>;

  const preview = async (request: Record<string, unknown>) => (await patch({ intent: "preview", ...request })).body;
  const commit = async (request: Record<string, unknown>, review: any) => (await patch({ intent: "commit", ...confirm(request, review) })).body;
  const employees = async () => db.selectFrom("Employee").selectAll().orderBy("id").execute();

  beforeEach(async () => {
    ({ db, close } = createSqliteKysely(SQL_SCHEMA));
    const stubs = { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema } };
    patch = (body) => loadGeneratedModule(restDir, "app/api/crud/Employee/route.ts", stubs).PATCH(json(body));
    await db
      .insertInto("Employee")
      .values(Array.from({ length: 4 }, (_, i) => ({ name: `Employee ${i + 1}`, email: `e${i + 1}@x.io`, salary: 1000 })))
      .execute();
  });
  afterEach(() => close());

  test("a record's own value replaces the shared one, and the review shows it", async () => {
    const request = {
      target: { mode: "selected", ids: ["1", "2", "3"] },
      changes: [{ field: "salary", action: "set", value: 1200 }, { field: "nickname", action: "set", value: "team" }],
      overrides: { "2": [{ field: "salary", action: "set", value: 1300 }], "3": [{ field: "nickname", action: "keep" }] },
    };
    const review = (await preview(request)).review;
    expect(review.rows.map((row: any) => [row.id, row.proposed, row.changes])).toEqual([
      ["1", { salary: "1200", nickname: "team" }, ["salary", "nickname"]],
      ["2", { salary: "1300", nickname: "team" }, ["salary", "nickname"]],
      ["3", { salary: "1200" }, ["salary"]],
    ]);

    expect(await commit(request, review)).toMatchObject({ status: "updated", updated: ["1", "2", "3"] });
    expect((await employees()).map((r: any) => [Number(r.salary), r.nickname])).toEqual([
      [1200, "team"],
      [1300, "team"],
      [1200, null],
      [1000, null],
    ]);
  });

  test("a field a record keeps isn't checked for concurrent changes, nor written", async () => {
    const request = {
      target: { mode: "selected", ids: ["1", "2"] },
      changes: [{ field: "salary", action: "set", value: 1500 }, { field: "grade", action: "set", value: "TIER_2" }],
      overrides: { "2": [{ field: "salary", action: "keep" }] },
    };
    const review = (await preview(request)).review;
    await db.updateTable("Employee").set({ salary: 1111 }).where("id", "=", 2).execute();
    expect(await commit(request, review)).toMatchObject({ status: "updated", updated: ["1", "2"] });
    expect((await employees()).slice(0, 2).map((r: any) => [Number(r.salary), r.grade])).toEqual([
      [1500, "TIER_2"],
      [1111, "TIER_2"],
    ]);
  });

  test("fixing a collision with a record's own value lets the retry through", async () => {
    const shared = { target: { mode: "selected", ids: ["1", "2"] }, changes: [{ field: "email", action: "set", value: "team@x.io" }] };
    const first = await commit(shared, (await preview(shared)).review);
    expect(first.conflicts.map((c: any) => [c.id, c.reason])).toEqual([
      ["1", "collision"],
      ["2", "collision"],
    ]);

    const fixed = { ...shared, overrides: { "2": [{ field: "email", action: "set", value: "team-2@x.io" }] } };
    expect(await commit(fixed, (await preview(fixed)).review)).toMatchObject({ status: "updated", updated: ["1", "2"] });
    expect((await employees()).slice(0, 2).map((r: any) => r.email)).toEqual(["team@x.io", "team-2@x.io"]);
  });

  test("a record that keeps a unique value another record would get collides with it", async () => {
    const request = {
      target: { mode: "selected", ids: ["1", "2"] },
      changes: [{ field: "email", action: "set", value: "e2@x.io" }],
      overrides: { "2": [{ field: "email", action: "keep" }] },
    };
    const result = await commit(request, (await preview(request)).review);
    expect(result.conflicts.map((c: any) => [c.id, c.reason, c.with])).toEqual([
      ["1", "collision", ["2"]],
      ["2", "collision", ["1"]],
    ]);
  });

  test("Update remaining leaves the conflicting records unchanged, and a retry finds new conflicts", async () => {
    const request = { target: { mode: "filter", filters: salaryFilter("1000") }, changes: [{ field: "nickname", action: "set", value: "x" }] };
    const review = (await preview(request)).review;
    expect(review.ids).toEqual(["1", "2", "3", "4"]);
    await db.updateTable("Employee").set({ nickname: "changed" }).where("id", "=", 2).execute();
    const paused = await commit(request, review);
    expect(paused.conflicts.map((c: any) => c.id)).toEqual(["2"]);
    expect((await employees()).map((r: any) => r.nickname)).toEqual([null, "changed", null, null]);

    // Update remaining: within the first review's ids, without the conflicting record. Meanwhile
    // Employee 3 changes too, and Employee 5 starts matching the filter.
    const remaining = { ...request, target: { ...request.target, within: ["1", "3", "4"] } };
    const retryReview = (await preview(remaining)).review;
    await db.updateTable("Employee").set({ nickname: "also changed" }).where("id", "=", 3).execute();
    await db.insertInto("Employee").values({ name: "Employee 5", email: "e5@x.io", salary: 1000 }).execute();
    const retry = await commit(remaining, retryReview);
    expect(retry.conflicts.map((c: any) => [c.id, c.reason])).toEqual([["3", "changed"]]);

    const last = { ...request, target: { ...request.target, within: ["1", "4"] } };
    expect(await commit(last, (await preview(last)).review)).toMatchObject({ status: "updated", updated: ["1", "4"] });
    expect((await employees()).map((r: any) => r.nickname)).toEqual(["x", "changed", "also changed", "x", null]);
  });

  test("overrides are checked like shared values, naming the record", async () => {
    const result = await preview({
      target: { mode: "selected", ids: ["1", "2"] },
      changes: [{ field: "salary", action: "set", value: 1200 }],
      overrides: {
        "1": [{ field: "salary", action: "set", value: "lots" }],
        "2": [{ field: "name", action: "set", value: "x" }, { field: "salary", action: "clear" }],
      },
    });
    expect(result.status).toBe("invalid");
    expect(result.issues).toEqual([
      { id: "1", field: "salary", message: 'Record 1: Salary: "lots" isn\'t a number' },
      { id: "2", field: "name", message: "Record 2: name isn't part of this update" },
      { id: "2", field: "salary", message: "Record 2: Salary requires a value, so it can't be cleared" },
    ]);
  });
});

test("the tRPC router passes a retry's overrides and review to the handlers", async () => {
  const seen: unknown[] = [];
  const handlers = {
    bulkPreview: async (request: unknown) => (seen.push(request), { status: "unavailable", reason: "test" }),
    bulkUpdate: async (request: unknown) => (seen.push(request), { status: "failed", message: "test" }),
  };
  const { crudRouter } = loadGeneratedModule(trpcDir, "server/trpc/routers/crud/index.ts", {
    "@/server/trpc/init": trpcRouterStub(),
    "@trpc/server": { TRPCError: TRPCErrorStub },
    "./models/Employee": { handlers },
  });
  const request = {
    target: { mode: "filter", filters: salaryFilter("1000"), within: ["1"] },
    changes: [{ field: "salary", action: "set", value: 1 }],
    timeZone: "UTC",
    overrides: { "1": [{ field: "salary", action: "keep" }] },
  };
  await crudRouter.bulkPreview.call({ model: "Employee", ...request });
  await crudRouter.bulkUpdate.call({ model: "Employee", ...request, reviewed: { ids: ["1"], current: {} } });
  expect(seen).toEqual([request, { ...request, reviewed: { ids: ["1"], current: {} } }]);
});

describe("the panel's retry draft", () => {
  const stubs = { "@/lib/parsed-schema": { parsedSchema: schema } };
  const bulk = loadGeneratedModule(restDir, "lib/crud/bulk-update.ts", stubs);
  const draft = loadGeneratedModule(restDir, "lib/crud/bulk-draft.ts", stubs);
  const fields = bulk.findBulkModel(bulk.buildBulkSchema(schema), "Employee").fields;

  test("sends overrides only for records still in the update and fields the draft still changes", () => {
    const overrides = {
      "1": { salary: { action: "set", text: "1300" }, nickname: { action: "keep", text: "" } },
      "2": { nickname: { action: "clear", text: "" } },
      "3": { salary: { action: "keep", text: "" } },
    };
    const shared = [{ field: "salary", action: "set", text: "1200" }];
    expect(draft.bulkOverrideAssignments(fields, shared, overrides, new Set(["3"]))).toEqual({ "1": [{ field: "salary", action: "set", value: "1300" }] });
    expect(draft.bulkOverrideAssignments(fields, shared, {}, new Set())).toBeUndefined();
  });

  test("removing a shared field discards its overrides and keeps the others", () => {
    const overrides = { "1": { salary: { action: "keep", text: "" }, nickname: { action: "clear", text: "" } }, "2": { salary: { action: "keep", text: "" } } };
    expect(draft.withoutFieldOverrides(overrides, "salary")).toEqual({ "1": { nickname: { action: "clear", text: "" } } });
    expect(draft.remainingIds(["1", "2", "3"], new Set(["2"]))).toEqual(["1", "3"]);
  });
});

describe("the panel", () => {
  test("offers fixing, excluding and Update remaining, and keeps retries within the first review", () => {
    const { generateComponents } = require("../src/steps/generate-components");
    const dir = tmpDir("panel");
    generateComponents("Acaraje", "rest", dir);
    const view = fs.readFileSync(path.join(dir, "components/routes/crud/[model]/bulk-update-panel.tsx"), "utf-8").replace(/\s+/g, " ");
    for (const text of ["Exclude this record", "Its own value", "Leave unchanged", "Shared value", "Update remaining", "Review again", "Edit shared values", ": reviewed", ", now", ", proposed"]) {
      expect(view).toContain(text);
    }
    expect(view).toContain("within: remainingIds(fixedIds, excluded)");
    expect(view).toContain("setFixedIds(fixedIds ?? review.ids);");
    // A changed filter is a new target review.
    expect(view).toMatch(/const changeFilter = \(next: Crud\.FilterGroup\) => \{ setFilterDraft\(next\); setFixedIds\(null\);/);
  });
});
