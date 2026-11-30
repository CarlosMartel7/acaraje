/**
 * Regression (PR #12 audit): a relation filter must join on the columns the foreign key actually
 * links. The parsed schema kept the referencing column and the referenced table but not the
 * referenced column, so the filter guessed the primary key: an item with ownerCode = 7 was
 * compared against the owner whose id is 7 instead of the owner whose code is 7.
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
  "id" INTEGER PRIMARY KEY,
  "code" INTEGER NOT NULL UNIQUE,
  "name" TEXT NOT NULL
);

CREATE TABLE "Item" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "ownerCode" INTEGER REFERENCES "Owner"("code")
);

CREATE TABLE "Bin" (
  "warehouse" INTEGER NOT NULL,
  "code" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  PRIMARY KEY ("warehouse", "code")
);

CREATE TABLE "Shipment" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "warehouse" INTEGER NOT NULL,
  "binCode" TEXT NOT NULL,
  FOREIGN KEY ("warehouse", "binCode") REFERENCES "Bin"("warehouse", "code")
);
`;
// Owner 1 has code 7; owner 7 (the decoy) has code 99. Bins A1/B2 exist in both warehouses.
const ROWS_SQL = `
INSERT INTO "Owner" ("id", "code", "name") VALUES (1, 7, 'by code'), (7, 99, 'decoy');
INSERT INTO "Item" ("name", "ownerCode") VALUES ('linked by code', 7), ('linked to decoy', 99);
INSERT INTO "Bin" ("warehouse", "code", "label") VALUES (1, 'A1', 'north'), (2, 'A1', 'south'), (2, 'B2', 'south');
INSERT INTO "Shipment" ("warehouse", "binCode") VALUES (1, 'A1'), (2, 'A1'), (2, 'B2');
`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-column-pairs-"));
const schemaFile = path.join(dir, "schema.sql");
fs.writeFileSync(schemaFile, SCHEMA_SQL);
const schema = sqlParser(schemaFile, "Sqlite");
generateCRUD(schema, "pure-sql", "trpc", dir);
const { db, close } = createSqliteKysely(SCHEMA_SQL + ROWS_SQL);

afterAll(() => {
  close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function handlers(model: string) {
  return loadGeneratedModule(dir, `server/trpc/routers/crud/models/${model}.ts`, {
    "@/lib/db": { db },
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/server/trpc/init": trpcInitStub,
    "@trpc/server": { TRPCError: TRPCErrorStub },
  }).handlers;
}

async function ids(model: string, relation: string, field: string, value: string) {
  const filters = {
    type: "group",
    combinator: "and",
    children: [
      {
        type: "relation",
        relation,
        mode: "some",
        where: { type: "group", combinator: "and", children: [{ field, operator: "equals", value }] },
      },
    ],
  };
  const page = await handlers(model).list({ page: 1, pageSize: 20, search: "", filters, sortField: "id", sortOrder: "asc" });
  return page.records.map((r: any) => r.id);
}

test("the parsed schema keeps the exact column pairs of every foreign key", () => {
  expect(schema.relations).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ from: "Item", to: "Owner", columnPairs: [{ from: "ownerCode", to: "code" }] }),
      expect.objectContaining({
        from: "Shipment",
        to: "Bin",
        columnPairs: [
          { from: "warehouse", to: "warehouse" },
          { from: "binCode", to: "code" },
        ],
      }),
    ]),
  );
});

test("an item finds its owner by code, not by id", async () => {
  expect(await ids("Item", "ownerCode", "name", "by code")).toEqual([1]);
  expect(await ids("Item", "ownerCode", "name", "decoy")).toEqual([2]);
});

test("an owner finds its items by code, not by id", async () => {
  expect(await ids("Owner", "Item.ownerCode", "name", "linked by code")).toEqual([1]);
  expect(await ids("Owner", "Item.ownerCode", "name", "linked to decoy")).toEqual([7]);
});

test("a link spanning two columns matches on both, in both directions", async () => {
  expect(await ids("Shipment", "warehouse+binCode", "label", "north")).toEqual([1]);
  expect(await ids("Shipment", "warehouse+binCode", "label", "south")).toEqual([2, 3]);

  const bins = handlers("Bin");
  const filters = {
    type: "group",
    combinator: "and",
    children: [{ type: "relation", relation: "Shipment.warehouse+binCode", mode: "none" }],
  };
  const page = await bins.list({ page: 1, pageSize: 20, search: "", filters });
  expect(page.records).toEqual([]);
});
