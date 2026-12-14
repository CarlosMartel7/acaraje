/**
 * Regression: Audit Logs' capture triggers (the panel's lib/audit/triggers.ts) were recognised only by their
 * acaraje_audit_ name, while Trigger Manager reads ownership only from the
 * `acaraje:managed-trigger` marker, never from a name. Without the marker every capture trigger
 * appeared on the general Triggers page, editable there, and the Audit Triggers page stayed empty.
 * The generated SQL must carry the marker where each dialect's catalog shows it.
 */
import { AUDIT_OPERATIONS, auditTriggerSql } from "../helpers/audit-triggers";
import { CATALOG_QUERIES, normalizeCatalog } from "../../src/triggers/catalog";
import { DETAILED, PRODUCT } from "../helpers/audit-capture";
import { auditLogSql } from "../../src/shared/audit-log";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite");

const AUDIT_OWNERSHIP = { managed: true, kind: "audit", version: 2 };
const triggerName = (statement: string) => statement.match(/^CREATE TRIGGER ["`]([^"`]+)["`]/)![1];

test("SQLite: the installed capture triggers are managed audit triggers in the catalog", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE "Product" (id INTEGER PRIMARY KEY, name TEXT, status TEXT, price TEXT, stock INTEGER, passwordHash TEXT, photo BLOB)`);
  for (const statement of auditTriggerSql("sqlite", PRODUCT, DETAILED).create) db.exec(statement);

  const catalog = normalizeCatalog("sqlite", db.prepare(CATALOG_QUERIES.sqlite).all());
  db.close();

  expect(catalog.triggers).toHaveLength(AUDIT_OPERATIONS.length);
  for (const trigger of catalog.triggers) expect(trigger.ownership).toMatchObject({ ...AUDIT_OWNERSHIP, evidence: "definition" });
});

test("PostgreSQL: the capture function carries the marker", () => {
  const [fn, ...triggers] = auditTriggerSql("postgresql", PRODUCT, DETAILED).create;
  const catalog = normalizeCatalog(
    "postgresql",
    triggers.map((statement) => ({
      name: triggerName(statement),
      schema_name: "public",
      table_name: "Product",
      type_bits: 1,
      enabled: "O",
      definition: statement,
      comment: null,
      function_schema: "public",
      function_name: "acaraje_audit_Product",
      // pg_get_functiondef keeps the body between the dollar quotes as written.
      function_definition: fn,
    })),
  );

  expect(catalog.triggers).toHaveLength(AUDIT_OPERATIONS.length);
  for (const trigger of catalog.triggers) expect(trigger.ownership).toMatchObject({ ...AUDIT_OWNERSHIP, evidence: "function" });
});

test("MySQL: each capture trigger's body carries the marker", () => {
  const statements = auditTriggerSql("mysql", PRODUCT, DETAILED).create;
  const catalog = normalizeCatalog(
    "mysql",
    statements.map((statement) => ({
      name: triggerName(statement),
      schema_name: "app",
      table_name: "Product",
      timing: "AFTER",
      event: statement.match(/ AFTER (\w+) ON /)![1],
      orientation: "ROW",
      // information_schema.TRIGGERS.ACTION_STATEMENT: the body after FOR EACH ROW.
      body: statement.slice(statement.indexOf("FOR EACH ROW\n") + "FOR EACH ROW\n".length),
    })),
  );

  expect(catalog.triggers).toHaveLength(AUDIT_OPERATIONS.length);
  for (const trigger of catalog.triggers) expect(trigger.ownership).toMatchObject({ ...AUDIT_OWNERSHIP, evidence: "definition" });
});

test.each([500, 501])("SQLite: a Detailed trigger records edits with %i unmonitored columns", (count) => {
  const db = new DatabaseSync(":memory:");
  const excluded = Array.from({ length: count }, (_, index) => ({ name: "field_" + index, kind: "value" as const }));
  const columns = [{ name: "id", kind: "value" as const }, { name: "name", kind: "value" as const }, ...excluded];
  try {
    db.exec(`CREATE TABLE "Wide" ("id" INTEGER PRIMARY KEY, "name" TEXT, ${excluded.map(({ name }) => name + " TEXT").join(", ")})`);
    db.exec(auditLogSql("sqlite"));
    const triggers = auditTriggerSql("sqlite", { table: "Wide", columns, primaryKey: ["id"] }, {
      operations: ["UPDATE"], fields: ["id", "name"], mode: "Detailed", summaryKeys: false,
    });
    for (const statement of triggers.create) db.exec(statement);
    db.exec(`INSERT INTO "Wide" ("id", "name") VALUES (1, 'old')`);
    const last = excluded[count - 1].name;
    db.exec(`UPDATE "Wide" SET "name" = 'new', "field_0" = 'first', "${last}" = 'last'`);
    const { payload } = db.prepare('SELECT payload FROM "AuditLogs"').get();
    expect(JSON.parse(payload).records).toEqual([
      { key: { id: "1" }, before: { name: "old" }, after: { name: "new" }, uncapturedFields: ["field_0", last] },
    ]);
  } finally {
    db.close();
  }
});
