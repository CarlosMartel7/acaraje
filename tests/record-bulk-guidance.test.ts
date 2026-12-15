/**
 * After a bulk update, the toast points to History → Revert only when the update's audit event
 * kept the changed values (lib/crud/bulk-records.ts's revertible): a Detailed UPDATE event, which
 * Record History can revert one record's part of. Run as generated (REST PATCH /api/crud/<Model>)
 * against a real in-memory SQLite database with the AuditLogs table and capture triggers.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { generateCRUD } from "../src/steps/generate-crud";
import { sqlParser } from "../src/steps/sql-parser";
import { auditLogSql } from "../src/shared/audit-log";
import { auditTableFromModel, auditTriggerSql } from "./helpers/audit-triggers";
import { loadGeneratedModule, nextServerStub } from "./helpers/generated-module";
import { createSqliteKysely } from "./helpers/sqlite-kysely";

jest.setTimeout(120000);

const SQL_SCHEMA = `
CREATE TABLE "Employee" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "salary" DECIMAL NOT NULL
);
`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-bulk-guidance-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const schemaFile = path.join(dir, "schema.sql");
fs.writeFileSync(schemaFile, SQL_SCHEMA);
const schema = sqlParser(schemaFile, "Sqlite");
generateCRUD(schema, "pure-sql", "rest", dir);

const json = (body: unknown) => ({ json: async () => body, headers: new Headers() }) as any;

/** Opens the database with Employee captured in `mode`, or not audited at all. */
async function open(mode: "Detailed" | "Summary" | null, fields = ["name", "salary"]) {
  let sql = SQL_SCHEMA;
  if (mode) {
    const table = auditTableFromModel(schema.models[0], ["Employee"]);
    const triggers = auditTriggerSql("sqlite", table, { operations: ["INSERT", "UPDATE", "DELETE"], fields, mode, summaryKeys: true });
    sql += `\n${auditLogSql("sqlite")};\n${triggers.create.join(";\n")};`;
  }
  const { db, close } = createSqliteKysely(sql);
  await db.insertInto("Employee").values([{ name: "Ana", salary: 1000 }, { name: "Bea", salary: 1000 }]).execute();
  const route = loadGeneratedModule(dir, "app/api/crud/Employee/route.ts", { "next/server": nextServerStub, "@/lib/db": { db }, "@/lib/parsed-schema": { parsedSchema: schema } });
  const request = {
    target: { mode: "selected", ids: ["1", "2"] },
    changes: [{ field: "name", action: "set", value: "Alex" }, { field: "salary", action: "set", value: 1200 }],
  };
  const preview = await route.PATCH(json({ intent: "preview", ...request }));
  const review = preview.body.review;
  const commit = await route.PATCH(
    json({ intent: "commit", ...request, reviewed: { ids: review.ids, current: Object.fromEntries(review.rows.map((row: any) => [row.id, row.current])) } }),
  );
  close();
  return commit.body;
}

test("a Detailed audit event lets History revert a record's part, so the toast says so", async () => {
  expect(await open("Detailed")).toMatchObject({ status: "updated", counts: { updated: 2 }, revertible: true });
});

test("a Summary event keeps no values to revert", async () => {
  expect(await open("Summary")).toMatchObject({ status: "updated", revertible: false });
});

test("Detailed capture that omits a written field does not promise a reversal", async () => {
  expect(await open("Detailed", ["name"])).toMatchObject({ status: "updated", revertible: false });
});

test("without Audit Logs there is no history to point to", async () => {
  const result = await open(null);
  expect(result.status).toBe("updated");
  expect(result).not.toHaveProperty("revertible");
});
