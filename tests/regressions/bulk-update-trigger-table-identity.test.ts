/**
 * Regression (PR #37 audit, finding 4): Bulk Update could name a trigger from the wrong PostgreSQL
 * table. The lookup matched table names case-insensitively and ignored schemas, so with a verified
 * catalog holding only an update trigger on "employee", a stored-value report for "Employee"
 * named that trigger. PostgreSQL treats those as two tables, and a table of the same name can exist
 * in another schema.
 *
 * Triggers are named only for the table the update wrote, as the database identifies it: on
 * PostgreSQL its schema (resolved like the panel's own queries) and its exact name. When the table
 * can't be identified, none are named. Run through the generated REST route on Prisma over
 * PostgreSQL (a stand-in client whose writes a trigger rewrites).
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../../src/steps/generate-crud";
import { prismaParser } from "../../src/steps/prisma-parser";
import { fakePrisma } from "../helpers/fake-prisma";
import { loadGeneratedModule, nextServerStub } from "../helpers/generated-module";

jest.setTimeout(120000);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-bulk-trigger-table-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const schemaFile = path.join(dir, "schema.prisma");
fs.writeFileSync(
  schemaFile,
  `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Employee {
  id   Int    @id @default(autoincrement())
  name String
}
`,
);
const schema = prismaParser(schemaFile);
generateCRUD(schema, "prisma", "rest", dir);

const trigger = (name: string, table: string, schemaName: string | null) => ({
  id: name,
  name,
  schema: schemaName,
  table,
  timing: "BEFORE",
  events: ["UPDATE"],
  level: "ROW",
  enabled: true,
  definition: null,
  function: null,
  ownership: { managed: false },
  missing: [],
});
const verified = (triggers: unknown[]) => ({
  status: "verified",
  inspectedAt: "2026-12-01T00:00:00.000Z",
  catalog: { dialect: "postgresql", triggers, capabilities: [], unidentified: 0 },
});

/**
 * Commits a rename the database stores upper-cased, with `triggers` in the verified catalog and
 * the database resolving the model's table to `resolvedSchema` (null: it can't).
 */
async function commitWithCatalog(triggers: unknown[], resolvedSchema: string | null) {
  const fake = fakePrisma({ employee: [{ id: 1, name: "Ana" }] }, { withLedger: false });
  fake.hooks.beforeUpdate = (_model, _where, data) => {
    if (typeof data.name === "string") data.name = data.name.toUpperCase();
  };
  fake.hooks.queryRaw = (sql) => (/to_regclass/.test(sql) ? (resolvedSchema === null ? [] : [{ db_schema: resolvedSchema }]) : undefined);
  const { PATCH } = loadGeneratedModule(dir, "app/api/crud/Employee/route.ts", {
    "next/server": nextServerStub,
    "@/lib/prisma": { prisma: fake.prisma },
    "@prisma/client": { Prisma: {} },
    "@/lib/parsed-schema": { parsedSchema: schema },
    "@/lib/parsed-triggers": { parsedTriggers: verified(triggers) },
  });
  const request = { target: { mode: "selected", ids: ["1"] }, changes: [{ field: "name", action: "set", value: "renamed" }] };
  const review = (await PATCH({ json: async () => ({ intent: "preview", ...request }) })).body.review;
  const reviewed = { ids: review.ids, current: Object.fromEntries(review.rows.map((row: any) => [row.id, row.current])) };
  const result = (await PATCH({ json: async () => ({ intent: "commit", ...request, reviewed }) })).body;
  expect(result).toMatchObject({ status: "updated", stored: [{ id: "1", fields: [{ field: "name", submitted: "renamed", stored: "RENAMED" }] }] });
  return result;
}

test("a trigger on a table whose name differs only in case isn't named", async () => {
  const result = await commitWithCatalog([trigger("upper_name", "employee", "public")], "public");
  expect(result).not.toHaveProperty("triggers");
});

test("of same-named tables in several schemas, only the one the update wrote has its triggers named", async () => {
  const result = await commitWithCatalog([trigger("archive_rule", "Employee", "archive"), trigger("upper_name", "Employee", "public")], "public");
  expect(result.triggers).toEqual(["upper_name"]);
});

test("no trigger is named when the database can't identify the table", async () => {
  const result = await commitWithCatalog([trigger("upper_name", "Employee", "public")], null);
  expect(result).not.toHaveProperty("triggers");
});
