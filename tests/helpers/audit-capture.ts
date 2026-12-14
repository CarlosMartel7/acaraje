import { auditLogSql } from "../../src/shared/audit-log";
import { AuditCapture, AuditTable, auditTriggerSql } from "./audit-triggers";
import type { TestDatabase } from "../audit-db/databases";

// Capture checks written once and run on every database: tests/audit-capture.test.ts on SQLite,
// tests/audit-db on PostgreSQL, MySQL and SQLite. Each scenario gets a fresh database with the
// README's AuditLogs table and a Product table, installs triggers through auditTriggerSql and
// writes the way any database client would.

const PRODUCT_DDL = {
  postgresql: `CREATE TABLE "Product" (
  "id" SERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "status" TEXT,
  "price" NUMERIC(10, 2),
  "stock" INTEGER NOT NULL DEFAULT 0,
  "passwordHash" TEXT,
  "photo" BYTEA
)`,
  mysql: `CREATE TABLE \`Product\` (
  \`id\` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  \`name\` VARCHAR(255) NOT NULL,
  \`status\` VARCHAR(32),
  \`price\` DECIMAL(10, 2),
  \`stock\` INT NOT NULL DEFAULT 0,
  \`passwordHash\` VARCHAR(255),
  \`photo\` BLOB
) ENGINE=InnoDB`,
  sqlite: `CREATE TABLE "Product" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL,
  "status" TEXT,
  "price" DECIMAL(10, 2),
  "stock" INTEGER NOT NULL DEFAULT 0,
  "passwordHash" TEXT,
  "photo" BLOB
)`,
};

export const PRODUCT: AuditTable = {
  table: "Product",
  columns: [
    { name: "id", kind: "value" },
    { name: "name", kind: "value" },
    { name: "status", kind: "value" },
    { name: "price", kind: "exact" },
    { name: "stock", kind: "value" },
    { name: "passwordHash", kind: "value" },
    { name: "photo", kind: "binary" },
  ],
  primaryKey: ["id"],
};

// Everything selected except stock: the credential and the binary column must still be left out.
export const DETAILED: AuditCapture = {
  operations: ["INSERT", "UPDATE", "DELETE"],
  fields: ["id", "name", "status", "price", "passwordHash", "photo"],
  mode: "Detailed",
  summaryKeys: false,
};

const q = (db: TestDatabase, name: string) => (db.dialect === "mysql" ? `\`${name}\`` : `"${name}"`);

/** Creates AuditLogs (unless `auditLogs` is false: it already exists) and Product, with Product's triggers. */
export async function prepare(db: TestDatabase, capture: AuditCapture = DETAILED, { auditLogs = true } = {}): Promise<void> {
  if (auditLogs) await db.exec(auditLogSql(db.dialect));
  await db.exec(PRODUCT_DDL[db.dialect]);
  for (const statement of auditTriggerSql(db.dialect, PRODUCT, capture).create) await db.exec(statement);
}

export async function dropTriggers(db: TestDatabase): Promise<void> {
  for (const statement of auditTriggerSql(db.dialect, PRODUCT, DETAILED).drop) await db.exec(statement);
}

/** Every event, oldest first, read through the panel's contract. */
export async function events(db: TestDatabase, contract: any): Promise<any[]> {
  const columns = contract.AUDIT_LOG_COLUMNS.map((column: string) =>
    column === "occurredAt" ? `${contract.AUDIT_OCCURRED_AT_SQL[db.dialect]} AS ${q(db, "occurredAt")}` : q(db, column),
  );
  const rows = await db.query(`SELECT ${columns.join(", ")} FROM ${q(db, "AuditLogs")} ORDER BY ${q(db, "id")}`);
  return rows.map((row) => contract.readAuditEvent(row));
}

export async function insertProduct(db: TestDatabase, values: Record<string, unknown>): Promise<void> {
  const names = Object.keys(values);
  await db.query(
    `INSERT INTO ${q(db, "Product")} (${names.map((name) => q(db, name)).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
    Object.values(values),
  );
}

export async function updateProducts(db: TestDatabase, set: Record<string, unknown>, where = ""): Promise<void> {
  const assignments = Object.keys(set).map((name) => `${q(db, name)} = ?`);
  await db.query(`UPDATE ${q(db, "Product")} SET ${assignments.join(", ")}${where ? ` WHERE ${where}` : ""}`, Object.values(set));
}

export async function deleteProducts(db: TestDatabase, where = ""): Promise<void> {
  await db.query(`DELETE FROM ${q(db, "Product")}${where ? ` WHERE ${where}` : ""}`);
}

export async function products(db: TestDatabase): Promise<Record<string, unknown>[]> {
  return db.query(`SELECT ${q(db, "id")}, ${q(db, "name")}, ${q(db, "status")} FROM ${q(db, "Product")} ORDER BY ${q(db, "id")}`);
}

const LAMP = { name: "Lamp", status: null, price: "19.90", stock: 4, passwordHash: "secret-hash", photo: Buffer.from([1, 2, 3]) };

/** The metadata every event written without panel context has. */
const EXTERNAL = { action: null, actor: null, source: null, affectedCount: 1 };

// The price as the event stores it: text, whatever form the database gives its decimal.
const priceOf = (values: Record<string, unknown>) => {
  expect(typeof values.price).toBe("string");
  return Number(values.price);
};

export type CaptureScenario = [name: string, run: (db: TestDatabase, contract: any) => Promise<void>];

export const CAPTURE_SCENARIOS: CaptureScenario[] = [
  [
    "an insert keeps the captured initial values, explicit nulls included, never credentials or binary values",
    async (db, contract) => {
      await prepare(db);
      await insertProduct(db, LAMP);
      const [event] = await events(db, contract);
      expect(event).toMatchObject({ tableName: "Product", operation: "INSERT", captureMode: "Detailed", ...EXTERNAL });
      const payload = event.payload.payload;
      expect(payload.fields).toEqual(["id", "name", "status", "price"]);
      expect(payload.records).toHaveLength(1);
      const [record] = payload.records;
      expect(record.key).toEqual({ id: "1" });
      expect(record.before).toBeUndefined();
      expect(Object.keys(record.after).sort()).toEqual(["id", "name", "price", "status"]);
      expect(record.after).toMatchObject({ id: 1, name: "Lamp", status: null });
      expect(priceOf(record.after)).toBe(19.9);
      expect(contract.capturedValue(record.after, "status")).toEqual({ captured: true, value: null });
      expect(contract.capturedValue(record.after, "stock")).toEqual({ captured: false });
      expect(contract.capturedValue(record.after, "passwordHash")).toEqual({ captured: false });
      expect(JSON.stringify(event.payload)).not.toContain("secret-hash");
    },
  ],
  [
    "an update keeps the before and after of each captured column that changed",
    async (db, contract) => {
      await prepare(db);
      await insertProduct(db, LAMP);
      await updateProducts(db, { status: "PUBLISHED", price: "21.50", stock: 9 });
      const [, event] = await events(db, contract);
      expect(event).toMatchObject({ operation: "UPDATE", ...EXTERNAL });
      const [record] = event.payload.payload.records;
      expect(event.payload.payload.fields).toEqual(["status", "price"]);
      expect(record.key).toEqual({ id: "1" });
      expect(Object.keys(record.before).sort()).toEqual(["price", "status"]);
      expect(record.before.status).toBeNull();
      expect(record.after.status).toBe("PUBLISHED");
      expect(record.uncapturedFields).toEqual(["stock"]);
      expect(priceOf(record.before)).toBe(19.9);
      expect(priceOf(record.after)).toBe(21.5);
    },
  ],
  [
    "an update of unmonitored columns only is recorded with no values",
    async (db, contract) => {
      await prepare(db);
      await insertProduct(db, LAMP);
      await updateProducts(db, { stock: 10, passwordHash: "other-hash", photo: Buffer.from([9]) });
      const all = await events(db, contract);
      expect(all).toHaveLength(2);
      expect(all[1]).toMatchObject({ operation: "UPDATE", ...EXTERNAL });
      expect(all[1].payload.payload).toEqual({
        version: 1, fields: [], records: [{ key: { id: "1" }, before: {}, after: {}, uncapturedFields: expect.arrayContaining(["stock", "passwordHash", "photo"]) }],
      });
      expect(JSON.stringify(all[1].payload)).not.toContain("other-hash");
    },
  ],
  [
    "an update that changes nothing is not recorded",
    async (db, contract) => {
      await prepare(db);
      await insertProduct(db, LAMP);
      await updateProducts(db, { name: "Lamp", status: null, stock: 4 });
      expect((await events(db, contract)).map((event) => event.operation)).toEqual(["INSERT"]);
    },
  ],
  [
    "a delete keeps the captured last values",
    async (db, contract) => {
      await prepare(db);
      await insertProduct(db, { ...LAMP, status: "DRAFT" });
      await deleteProducts(db);
      const [, event] = await events(db, contract);
      expect(event).toMatchObject({ operation: "DELETE", ...EXTERNAL });
      const [record] = event.payload.payload.records;
      expect(event.payload.payload.fields).toEqual(["id", "name", "status", "price"]);
      expect(record.after).toBeUndefined();
      expect(record.before).toMatchObject({ id: 1, name: "Lamp", status: "DRAFT" });
      expect(priceOf(record.before)).toBe(19.9);
    },
  ],
  [
    "a statement changing several rows outside the panel records one event per row",
    async (db, contract) => {
      await prepare(db);
      for (const name of ["A", "B", "C"]) await insertProduct(db, { name });
      await updateProducts(db, { status: "SOLD" });
      const updates = (await events(db, contract)).filter((event) => event.operation === "UPDATE");
      expect(updates.map((event) => event.payload.payload.records[0].key.id).sort()).toEqual(["1", "2", "3"]);
      expect(updates.every((event) => event.affectedCount === 1 && event.actor === null)).toBe(true);
    },
  ],
  [
    "Summary keeps the changed column names and no records without keys",
    async (db, contract) => {
      await prepare(db, { ...DETAILED, mode: "Summary", summaryKeys: false });
      await insertProduct(db, LAMP);
      await updateProducts(db, { status: "PUBLISHED", stock: 1 });
      await deleteProducts(db);
      const all = await events(db, contract);
      expect(all.map((event) => [event.operation, event.captureMode, event.payload.payload])).toEqual([
        ["INSERT", "Summary", { version: 1, fields: ["id", "name", "status", "price"] }],
        ["UPDATE", "Summary", { version: 1, fields: ["status"] }],
        ["DELETE", "Summary", { version: 1, fields: ["id", "name", "status", "price"] }],
      ]);
    },
  ],
  [
    "Summary with keys keeps each record's key and no values",
    async (db, contract) => {
      await prepare(db, { ...DETAILED, mode: "Summary", summaryKeys: true });
      await insertProduct(db, LAMP);
      await updateProducts(db, { status: "PUBLISHED" });
      const all = await events(db, contract);
      expect(all.map((event) => event.payload.payload)).toEqual([
        { version: 1, fields: ["id", "name", "status", "price"], records: [{ key: { id: "1" } }] },
        { version: 1, fields: ["status"], records: [{ key: { id: "1" } }] },
      ]);
    },
  ],
  [
    "only the enabled operations are captured",
    async (db, contract) => {
      await prepare(db, { ...DETAILED, operations: ["UPDATE"] });
      await insertProduct(db, LAMP);
      await updateProducts(db, { status: "PUBLISHED" });
      await deleteProducts(db);
      expect((await events(db, contract)).map((event) => event.operation)).toEqual(["UPDATE"]);
    },
  ],
  [
    "a failed audit write rolls the change back",
    async (db, contract) => {
      await prepare(db);
      await insertProduct(db, LAMP);
      // The audit table refuses every new event.
      await db.exec(
        db.dialect === "sqlite"
          ? `CREATE TRIGGER "refuse_audit" BEFORE INSERT ON "AuditLogs" BEGIN SELECT RAISE(ABORT, 'audit storage full'); END`
          : db.dialect === "postgresql"
            ? `ALTER TABLE "AuditLogs" ADD CONSTRAINT "refuse_audit" CHECK ("affectedCount" < 0) NOT VALID`
            : "CREATE TRIGGER `refuse_audit` BEFORE INSERT ON `AuditLogs` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit storage full'",
      );
      await expect(updateProducts(db, { status: "PUBLISHED" })).rejects.toThrow();
      await expect(insertProduct(db, { name: "Desk" })).rejects.toThrow();
      await expect(deleteProducts(db)).rejects.toThrow();
      expect(await products(db)).toEqual([{ id: 1, name: "Lamp", status: null }]);
      expect(await events(db, contract)).toHaveLength(1);
    },
  ],
  [
    "removing the triggers stops capture and keeps the recorded events",
    async (db, contract) => {
      await prepare(db);
      await insertProduct(db, LAMP);
      await dropTriggers(db);
      await updateProducts(db, { status: "PUBLISHED" });
      await deleteProducts(db);
      expect((await events(db, contract)).map((event) => event.operation)).toEqual(["INSERT"]);
    },
  ],
];
