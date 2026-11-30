/**
 * Regression (PR #12 audit): an "all match" (every) relation filter must require each related
 * record to satisfy the condition. The pure-SQL adapter compiled it as "no related record fails
 * the condition", and a blank value makes the condition unknown rather than false, so an owner
 * whose item had no status still counted as "all items paid".
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule, trpcInitStub, TRPCErrorStub } from "../helpers/generated-module";
import { createSqliteKysely } from "../helpers/sqlite-kysely";

const SCHEMA_SQL = `
CREATE TABLE "Owner" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL
);

CREATE TABLE "Item" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "ownerId" INTEGER NOT NULL REFERENCES "Owner"("id"),
  "status" TEXT -- @enum PAID | UNPAID
);
`;
const ROWS_SQL = `
INSERT INTO "Owner" ("name") VALUES ('all paid'), ('one unpaid'), ('one blank'), ('no items');
INSERT INTO "Item" ("ownerId", "status") VALUES
  (1, 'PAID'), (1, 'PAID'),
  (2, 'PAID'), (2, 'UNPAID'),
  (3, 'PAID'), (3, NULL);
`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-every-nulls-"));
const schemaFile = path.join(dir, "schema.sql");
fs.writeFileSync(schemaFile, SCHEMA_SQL);
const schema = sqlParser(schemaFile, "Sqlite");
generateCRUD(schema, "pure-sql", "trpc", dir);
const { db, close } = createSqliteKysely(SCHEMA_SQL + ROWS_SQL);

afterAll(() => {
  close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const handlers = loadGeneratedModule(dir, "server/trpc/routers/crud/models/Owner.ts", {
  "@/lib/db": { db },
  "@/lib/parsed-schema": { parsedSchema: schema },
  "@/server/trpc/init": trpcInitStub,
  "@trpc/server": { TRPCError: TRPCErrorStub },
}).handlers;

async function owners(mode: string, status: string) {
  const filters = {
    type: "group",
    combinator: "and",
    children: [
      {
        type: "relation",
        relation: "Item.ownerId",
        mode,
        where: { type: "group", combinator: "and", children: [{ field: "status", operator: "equals", value: status }] },
      },
    ],
  };
  const page = await handlers.list({ page: 1, pageSize: 20, search: "", filters, sortField: "id", sortOrder: "asc" });
  return page.records.map((r: any) => r.id);
}

test("all match: a blank value doesn't satisfy the condition; an owner with no items does", async () => {
  expect(await owners("every", "PAID")).toEqual([1, 4]);
  expect(await owners("every", "UNPAID")).toEqual([4]);
});

test("has any / has none are unaffected by blank values", async () => {
  expect(await owners("some", "PAID")).toEqual([1, 2, 3]);
  expect(await owners("none", "UNPAID")).toEqual([1, 3, 4]);
});
