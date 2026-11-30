/**
 * Regression (PR #12 audit): while a filter is still being entered, the list must stay as it was.
 * The request helper dropped the unfinished condition but kept its now-empty group, and an empty
 * group compiled to "true": under OR it showed every row, under NOT it hid every row.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule, nextServerStub, trpcInitStub, TRPCErrorStub } from "../helpers/generated-module";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

const SCHEMA_SQL = `
CREATE TABLE "Owner" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL
);

CREATE TABLE "Item" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "ownerId" INTEGER NOT NULL REFERENCES "Owner"("id"),
  "price" INTEGER NOT NULL
);
`;
const ROWS_SQL = `
INSERT INTO "Owner" ("name") VALUES ('ann'), ('bob'), ('cid');
INSERT INTO "Item" ("ownerId", "price") VALUES (1, 10), (2, 50);
`;

const group = (combinator: "and" | "or", children: unknown[], not = false) => ({ type: "group", combinator, not, children });
const condition = (field: string, operator: string, value: string) => ({ field, operator, value });
const relation = (name: string, mode: string, where?: unknown) => ({ type: "relation", relation: name, mode, ...(where ? { where } : {}) });

const dirs: string[] = [];
const schemaDir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-unfinished-schema-"));
dirs.push(schemaDir);
const schemaFile = path.join(schemaDir, "schema.sql");
fs.writeFileSync(schemaFile, SCHEMA_SQL);
const schema = sqlParser(schemaFile, "Sqlite");

function generate(api: "rest" | "trpc") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-unfinished-${api}-`));
  dirs.push(dir);
  generateCRUD(schema, "pure-sql", api, dir);
  return dir;
}
const restDir = generate("rest");
const trpcDir = generate("trpc");
const { db, close } = createSqliteKysely(SCHEMA_SQL + ROWS_SQL);

afterAll(() => {
  close();
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

const stubs = {
  "@/lib/db": { db },
  "@/lib/parsed-schema": { parsedSchema: schema },
  "next/server": nextServerStub,
  "@/server/trpc/init": trpcInitStub,
  "@trpc/server": { TRPCError: TRPCErrorStub },
};
const rules = loadGeneratedModule(trpcDir, "lib/crud/resolve-filters.ts");

describe("the request helper (completeFilters)", () => {
  test("omits groups left with nothing but unfinished conditions", () => {
    const blankInOr = group("and", [condition("name", "equals", "ann"), group("or", [condition("name", "contains", "")])]);
    expect(rules.completeFilters(blankInOr)).toEqual(group("and", [condition("name", "equals", "ann")]));

    const blankUnderNot = group("and", [group("and", [condition("name", "equals", "")], true)]);
    expect(rules.completeFilters(blankUnderNot)).toBeNull();
    expect(rules.completeFilters(group("and", [group("or", [], true)]))).toBeNull();
  });

  test("keeps deliberate relation checks, and a relation whose conditions are unfinished stays a plain check", () => {
    const deliberate = group("and", [relation("Item.ownerId", "none")]);
    expect(rules.completeFilters(deliberate)).toEqual(deliberate);

    const unfinishedInside = group("and", [relation("Item.ownerId", "some", group("and", [condition("price", "gt", "")]))]);
    expect(rules.completeFilters(unfinishedInside)).toEqual(group("and", [relation("Item.ownerId", "some")]));
  });

  test("keeps completed filters untouched", () => {
    const complete = group("or", [condition("name", "equals", "ann"), group("and", [condition("name", "equals", "bob")], true)]);
    expect(rules.completeFilters(complete)).toEqual(complete);
  });
});

describe.each(["rest", "trpc"] as const)("the %s list endpoint", (api) => {
  async function ids(filters: unknown) {
    if (api === "trpc") {
      const handlers = loadGeneratedModule(trpcDir, "server/trpc/routers/crud/models/Owner.ts", stubs).handlers;
      const page = await handlers.list({ page: 1, pageSize: 20, search: "", filters, sortField: "id", sortOrder: "asc" });
      return page.records.map((r: any) => r.id);
    }
    const route = loadGeneratedModule(restDir, "app/api/crud/Owner/route.ts", stubs);
    const query = new URLSearchParams({ filters: JSON.stringify(filters), sortField: "id", sortOrder: "asc" });
    const res = await route.GET({ url: `http://localhost/api/crud/Owner?${query}` });
    expect(res.status).toBe(200);
    return res.body.records.map((r: any) => r.id);
  }

  test("an empty group neither widens an OR nor empties a NOT", async () => {
    expect(await ids(group("or", [condition("name", "equals", "ann"), group("and", [])]))).toEqual([1]);
    expect(await ids(group("and", [group("or", [], true)]))).toEqual([1, 2, 3]);
    expect(await ids(group("and", [condition("name", "equals", "bob"), group("and", [group("or", [])], true)]))).toEqual([2]);
  });

  test("completed filters and deliberate relation checks still apply", async () => {
    expect(await ids(group("or", [condition("name", "equals", "ann"), condition("name", "equals", "cid")]))).toEqual([1, 3]);
    expect(await ids(group("and", [relation("Item.ownerId", "none")]))).toEqual([3]);
    expect(await ids(group("and", [relation("Item.ownerId", "some", group("and", [condition("price", "gt", "20")]))]))).toEqual([2]);
  });
});
