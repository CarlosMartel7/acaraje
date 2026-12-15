/**
 * The AuditLogs event contract: the schema templates the README documents, the parsers leaving a
 * compatible audit table out of the panel, and the generated lib/audit/contract.ts reading events
 * the way each driver returns them. The SQLite template runs against a real SQLite database here;
 * tests/audit-db runs the PostgreSQL and MySQL templates and the Prisma models (opt-in).
 */
import fs from "fs";
import os from "os";
import path from "path";

import { AUDIT_LOG_COLUMNS, auditLogPrismaModel, auditLogSql, isPrismaAuditLog, isSqlAuditLog } from "../src/shared/audit-log";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { cleanupProjects, generatedProject } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";
import { AuditRow, DETAILED_INSERT, DETAILED_UPDATE, REPRESENTATIVE_EVENTS, SUMMARY_WITHOUT_KEYS } from "./helpers/audit-fixtures";

const PROVIDERS = ["postgresql", "mysql", "sqlite"] as const;
const SQL_TYPES = { postgresql: "PostgreSql", mysql: "Mysql", sqlite: "Sqlite" } as const;
const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf-8");

afterAll(cleanupProjects);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-audit-contract-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function writeTemp(name: string, content: string): string {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, content);
  return file;
}

const PRODUCT_PRISMA = 'model Product {\n  id   Int    @id @default(autoincrement())\n  name String\n}\n';
const PRODUCT_SQL = {
  postgresql: 'CREATE TABLE "Product" (\n  "id" SERIAL PRIMARY KEY,\n  "name" TEXT NOT NULL\n);\n',
  mysql: "CREATE TABLE `Product` (\n  `id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,\n  `name` VARCHAR(255) NOT NULL\n);\n",
  sqlite: 'CREATE TABLE "Product" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT,\n  "name" TEXT NOT NULL\n);\n',
};

describe("README schema templates", () => {
  test.each(PROVIDERS)("documents the %s Prisma model and SQL template exactly as the code defines them", (provider) => {
    expect(readme).toContain("```prisma\n" + auditLogPrismaModel(provider) + "\n```");
    expect(readme).toContain("```sql\n" + auditLogSql(provider) + "\n```");
  });

  test("tells the developer to migrate the table before configuring audit triggers", () => {
    expect(readme).toMatch(/apply the migration[\s\S]{0,120}before configuring audit triggers/);
  });

  test.each(PROVIDERS)("the %s templates declare every contract column", (provider) => {
    for (const column of AUDIT_LOG_COLUMNS) {
      expect(auditLogPrismaModel(provider)).toMatch(new RegExp(`\\n  ${column}\\s`));
      expect(auditLogSql(provider)).toMatch(new RegExp(`["\`]${column}["\`] `));
    }
  });

  test("Prisma's SQLite model stores the payload as text, the others as Json", () => {
    expect(auditLogPrismaModel("sqlite")).toMatch(/payload\s+String\n/);
    expect(auditLogPrismaModel("postgresql")).toMatch(/payload\s+Json\n/);
    expect(auditLogPrismaModel("mysql")).toMatch(/payload\s+Json\n/);
  });
});

describe("the parsers leave the audit table out of the panel", () => {
  test.each(PROVIDERS)("a Prisma %s project's AuditLog model is not a panel model", (provider) => {
    const file = writeTemp(`audit-${provider}.prisma`, `${PRODUCT_PRISMA}\n${auditLogPrismaModel(provider)}\n`);
    expect(prismaParser(file).models.map((model) => model.name)).toEqual(["Product"]);
  });

  test.each(PROVIDERS)("a raw SQL %s project's AuditLogs table is not a panel model", (provider) => {
    const file = writeTemp(`audit-${provider}.sql`, `${PRODUCT_SQL[provider]}\n${auditLogSql(provider)}\n`);
    expect(sqlParser(file, SQL_TYPES[provider]).models.map((model) => model.name)).toEqual(["Product"]);
  });

  test("a project table that only takes the name stays project data", () => {
    const prisma = writeTemp("taken.prisma", 'model AuditLog {\n  id      Int    @id\n  message String\n\n  @@map("AuditLogs")\n}\n');
    expect(prismaParser(prisma).models.map((model) => model.name)).toEqual(["AuditLog"]);
    const sql = writeTemp("taken.sql", 'CREATE TABLE "AuditLogs" (\n  "id" INTEGER PRIMARY KEY,\n  "message" TEXT\n);\n');
    expect(sqlParser(sql, "Sqlite").models.map((model) => model.name)).toEqual(["AuditLogs"]);
  });

  test("an audit table with extra columns is still the audit table", () => {
    const columns = [...AUDIT_LOG_COLUMNS, "tenantId"];
    expect(isSqlAuditLog({ name: "AuditLogs", columnNames: columns })).toBe(true);
    expect(isPrismaAuditLog({ name: "Audit", mapName: "AuditLogs", fieldNames: columns })).toBe(true);
    expect(isSqlAuditLog({ name: "AuditLogs", columnNames: columns.filter((c) => c !== "payload") })).toBe(false);
    expect(isSqlAuditLog({ name: "auditlogs", columnNames: columns })).toBe(false);
  });
});

describe("lib/audit/contract.ts", () => {
  const dir = generatedProject({ orm: "pure-sql" });
  const contract = loadGeneratedModule(dir, "lib/audit/contract.ts");

  test("is generated with the table, columns and payload limit the CLI defines", () => {
    expect(contract.AUDIT_LOG_TABLE).toBe("AuditLogs");
    expect(contract.AUDIT_LOG_COLUMNS).toEqual([...AUDIT_LOG_COLUMNS]);
    expect(contract.MAX_AUDIT_PAYLOAD_BYTES).toBe(4 * 1024 * 1024);
  });

  test("checks a table's columns against the contract, ignoring extra ones", () => {
    expect(contract.checkAuditLogColumns([...AUDIT_LOG_COLUMNS, "tenantId"])).toEqual({ ok: true });
    expect(contract.checkAuditLogColumns(["id", "occurredAt", "tableName", "operation", "payload"])).toEqual({
      ok: false,
      missing: ["action", "actor", "source", "captureMode", "affectedCount", "originalEventId"],
    });
  });

  // pg and mysql2 return JSON columns parsed and timestamps as Dates; SQLite drivers return the
  // payload as its JSON text and the time as the column's text.
  const asDriverRow = (event: AuditRow, driver: "pg" | "mysql2" | "sqlite" | "prisma-sqlite") => ({
    id: driver === "pg" ? 12 : driver === "mysql2" ? 12 : 12n,
    occurredAt:
      driver === "sqlite" ? "2026-03-01T10:20:30.456Z" : driver === "prisma-sqlite" ? "2026-03-01 10:20:30" : new Date("2026-03-01T10:20:30.456Z"),
    ...event,
    payload: driver === "pg" || driver === "mysql2" ? event.payload : JSON.stringify(event.payload),
    originalEventId: null,
  });

  describe.each(["pg", "mysql2", "sqlite", "prisma-sqlite"] as const)("rows as %s returns them", (driver) => {
    test.each(REPRESENTATIVE_EVENTS)("reads %s", (_, event) => {
      const read = contract.readAuditEvent(asDriverRow(event, driver));
      expect(read).toEqual({
        id: 12,
        occurredAt: driver === "prisma-sqlite" ? "2026-03-01T10:20:30.000Z" : "2026-03-01T10:20:30.456Z",
        tableName: event.tableName,
        operation: event.operation,
        action: event.action,
        actor: event.actor,
        source: event.source,
        captureMode: event.captureMode,
        affectedCount: event.affectedCount,
        payload: { ok: true, payload: event.payload },
        originalEventId: null,
      });
    });
  });

  test("tells an explicit null from a value that wasn't captured", () => {
    const record = contract.readAuditEvent(asDriverRow(DETAILED_INSERT, "sqlite")).payload.payload.records[0];
    expect(contract.capturedValue(record.after, "name")).toEqual({ captured: true, value: "Lamp" });
    expect(contract.capturedValue(record.after, "description")).toEqual({ captured: true, value: null });
    expect(contract.capturedValue(record.after, "price")).toEqual({ captured: false });
    expect(contract.capturedValue(record.before, "name")).toEqual({ captured: false });
  });

  test("keeps an unknown actor and source as null, never a guess", () => {
    const read = contract.readAuditEvent(asDriverRow(DETAILED_UPDATE, "pg"));
    expect(read.actor).toBeNull();
    expect(read.source).toBeNull();
    expect(read.action).toBeNull();
    expect(contract.readAuditEvent({ ...asDriverRow(DETAILED_UPDATE, "pg"), actor: "" }).actor).toBeNull();
  });

  test("Summary events without keys have no records", () => {
    const read = contract.readAuditEvent(asDriverRow(SUMMARY_WITHOUT_KEYS, "mysql2"));
    expect(read.payload).toEqual({ ok: true, payload: { version: 1, fields: ["status", "role"] } });
  });

  test("reads every timestamp form the drivers return", () => {
    expect(contract.readAuditTimestamp(new Date("2026-03-01T10:20:30.456Z"))).toBe("2026-03-01T10:20:30.456Z");
    expect(contract.readAuditTimestamp("2026-03-01T10:20:30.456Z")).toBe("2026-03-01T10:20:30.456Z");
    expect(contract.readAuditTimestamp("2026-03-01T13:20:30.456+03:00")).toBe("2026-03-01T10:20:30.456Z");
    expect(contract.readAuditTimestamp("2026-03-01 10:20:30")).toBe("2026-03-01T10:20:30.000Z");
    expect(contract.readAuditTimestamp("2026-03-01 10:20:30.456")).toBe("2026-03-01T10:20:30.456Z");
    expect(contract.readAuditTimestamp(Date.UTC(2026, 2, 1, 10, 20, 30, 456))).toBe("2026-03-01T10:20:30.456Z");
    expect(contract.readAuditTimestamp(String(Date.UTC(2026, 2, 1)))).toBe("2026-03-01T00:00:00.000Z");
    expect(contract.readAuditTimestamp("yesterday")).toBeNull();
    expect(contract.readAuditTimestamp(null)).toBeNull();
  });

  test.each([
    ["text that isn't JSON", "{not json", "the payload is not valid JSON"],
    ["a JSON array", [], "the payload is not a JSON object"],
    ["another version", { version: 2, fields: [] }, "the payload's version is 2, not 1"],
    ["no version", { fields: [] }, "the payload's version is null, not 1"],
    ["fields that aren't names", { version: 1, fields: [1] }, "the payload's fields are not a list of column names"],
    ["records that aren't a list", { version: 1, fields: [], records: {} }, "the payload's records are not a list"],
    ["a record without a key", { version: 1, fields: [], records: [{ after: {} }] }, "a record in the payload has no valid key"],
    ["a key that isn't text", { version: 1, fields: [], records: [{ key: { id: 7 } }] }, "a record in the payload has no valid key"],
    ["values that aren't an object", { version: 1, fields: [], records: [{ key: { id: "7" }, after: [] }] }, "a record in the payload has invalid values"],
    ["invalid capture coverage", { version: 1, fields: [], records: [{ key: { id: "7" }, uncapturedFields: [42] }] }, "a record in the payload has an invalid list of uncaptured fields"],
  ])("reports a payload with %s instead of guessing", (_, payload, reason) => {
    expect(contract.readAuditPayload(payload)).toEqual({ ok: false, reason });
    // The event's metadata stays readable.
    const read = contract.readAuditEvent({ ...asDriverRow(DETAILED_INSERT, "pg"), payload });
    expect(read).toMatchObject({ id: 12, tableName: "Product", payload: { ok: false, reason } });
  });

  test("refuses a row without the contract's metadata", () => {
    const row = asDriverRow(DETAILED_INSERT, "pg");
    for (const column of ["id", "occurredAt", "tableName", "operation", "captureMode", "affectedCount"]) {
      expect(() => contract.readAuditEvent({ ...row, [column]: null })).toThrow("doesn't follow the AuditLogs contract");
    }
  });
});

describe("the SQLite template on a real SQLite database", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite");
  const dir = generatedProject({ orm: "pure-sql" });
  const contract = loadGeneratedModule(dir, "lib/audit/contract.ts");

  function openDatabase() {
    const db = new DatabaseSync(":memory:");
    db.exec(auditLogSql("sqlite"));
    return db;
  }

  test("creates a table that provides the contract", () => {
    const db = openDatabase();
    const columns = db.prepare('PRAGMA table_info("AuditLogs")').all().map((column: { name: string }) => column.name);
    expect(contract.checkAuditLogColumns(columns)).toEqual({ ok: true });
    expect(isSqlAuditLog({ name: "AuditLogs", columnNames: columns })).toBe(true);
    db.close();
  });

  test("reads occurredAt with the contract's SQLite selection", () => {
    const db = openDatabase();
    db.exec(`INSERT INTO "AuditLogs" ("tableName", "operation", "captureMode", "affectedCount", "payload") VALUES ('T', 'INSERT', 'Summary', 1, '{"version":1,"fields":[]}')`);
    const row = db.prepare(`SELECT ${contract.AUDIT_OCCURRED_AT_SQL.sqlite} AS "occurredAt" FROM "AuditLogs"`).get();
    expect(Math.abs(Date.parse(contract.readAuditTimestamp(row.occurredAt)) - Date.now())).toBeLessThan(60_000);
    db.close();
  });

  test.each(REPRESENTATIVE_EVENTS)("stores and reads back %s", (_, event) => {
    const db = openDatabase();
    db.prepare(
      'INSERT INTO "AuditLogs" ("tableName", "operation", "action", "actor", "source", "captureMode", "affectedCount", "payload") VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(event.tableName, event.operation, event.action, event.actor, event.source, event.captureMode, event.affectedCount, JSON.stringify(event.payload));
    const row = db.prepare('SELECT * FROM "AuditLogs"').get();
    const read = contract.readAuditEvent(row);
    expect(read).toMatchObject({ id: 1, actor: event.actor, affectedCount: event.affectedCount, payload: { ok: true, payload: event.payload } });
    expect(read.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    db.close();
  });

  test("refuses a payload that isn't JSON", () => {
    const db = openDatabase();
    expect(() =>
      db.prepare(`INSERT INTO "AuditLogs" ("tableName", "operation", "captureMode", "affectedCount", "payload") VALUES ('T', 'INSERT', 'Detailed', 1, 'nope')`).run(),
    ).toThrow(/CHECK constraint failed/);
    db.close();
  });

  test("orders events newest first with the id as tie-breaker", () => {
    const db = openDatabase();
    const insert = db.prepare(
      `INSERT INTO "AuditLogs" ("occurredAt", "tableName", "operation", "captureMode", "affectedCount", "payload") VALUES (?, 'T', 'INSERT', 'Summary', 1, '{"version":1,"fields":[]}')`,
    );
    insert.run("2026-03-01T10:00:00.000Z");
    insert.run("2026-03-01T11:00:00.000Z");
    insert.run("2026-03-01T10:00:00.000Z");
    const ids = db.prepare('SELECT "id" FROM "AuditLogs" ORDER BY "occurredAt" DESC, "id" DESC').all().map((row: { id: number }) => row.id);
    expect(ids).toEqual([2, 3, 1]);
    db.close();
  });
});
