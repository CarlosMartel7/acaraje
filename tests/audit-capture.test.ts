/**
 * Audit Logs' capture triggers (the panel's lib/audit/triggers.ts): what they record for each operation and
 * capture mode, run against a real SQLite database. tests/audit-db runs the same scenarios on
 * PostgreSQL and MySQL (opt-in).
 */
import path from "path";

import { AUDIT_LOG_COLUMNS } from "../src/shared/audit-log";
import { auditTableFromModel, auditTriggerSql, isCapturable, isCredentialColumn } from "./helpers/audit-triggers";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { cleanupProjects, generatedProject, SAMPLE_DBS } from "./helpers/generated-project";
import { loadGeneratedModule } from "./helpers/generated-module";
import { CAPTURE_SCENARIOS, DETAILED, PRODUCT } from "./helpers/audit-capture";
import { openSqlite, stopDatabases, tempDir } from "./audit-db/databases";

const dir = generatedProject({ orm: "pure-sql" });
const contract = loadGeneratedModule(dir, "lib/audit/contract.ts");
const duplication = loadGeneratedModule(dir, "lib/crud/duplication.ts", { "@/lib/parsed-schema": { parsedSchema: { models: [], enums: [], relations: [] } } });

afterAll(() => {
  cleanupProjects();
  stopDatabases();
});

describe("capture on SQLite", () => {
  test.each(CAPTURE_SCENARIOS)("%s", async (_, run) => {
    const db = openSqlite(path.join(tempDir("capture"), "test.db"));
    try {
      await run(db, contract);
    } finally {
      await db.close();
    }
  });
});

describe("auditTableFromModel", () => {
  test("reads a Prisma model's table, columns and key, without relation fields", () => {
    const schema = prismaParser(path.join(SAMPLE_DBS, "schema.prisma"));
    const product = schema.models.find((model) => model.name === "Product")!;
    const table = auditTableFromModel(product, schema.models.map((model) => model.name));
    expect(table.table).toBe(product.mapName ?? "Product");
    expect(table.primaryKey).toEqual(["id"]);
    const names = table.columns.map((column) => column.name);
    expect(names).toContain("sellerId");
    expect(names).not.toContain("seller");
    expect(table.columns.find((column) => column.name === "price")?.kind).toBe("exact");
  });

  test("reads a SQL table, its exact-number and binary columns", () => {
    const schema = sqlParser(path.join(SAMPLE_DBS, "schema.postgresql.sql"), "PostgreSql");
    for (const model of schema.models) {
      const table = auditTableFromModel(model, schema.models.map((m) => m.name));
      expect(table.table).toBe(model.name);
      expect(table.primaryKey.length).toBeGreaterThan(0);
      expect(table.columns.map((column) => column.name)).toEqual(model.fields.map((field) => field.name));
    }
    const model = { name: "Blob", indexes: [], fields: [
      { name: "id", type: "BIGSERIAL", isId: true, isRelation: false, attributes: [] },
      { name: "amount", type: "NUMERIC(12,2)", isId: false, isRelation: false, attributes: [] },
      { name: "data", type: "BYTEA", isId: false, isRelation: false, attributes: [] },
    ] } as unknown as PrismaSchema.PrismaModel;
    expect(auditTableFromModel(model, ["Blob"]).columns.map((column) => column.kind)).toEqual(["exact", "exact", "binary"]);
  });

  test("uses @map column names and a composite @@id", () => {
    const model = {
      name: "Membership",
      mapName: "memberships",
      indexes: ["@@id([userId, teamId])"],
      fields: [
        { name: "userId", type: "String", isId: false, isRelation: false, attributes: ['@map("user_id")'] },
        { name: "teamId", type: "String", isId: false, isRelation: false, attributes: ['@map("team_id")'] },
        { name: "role", type: "String", isId: false, isRelation: false, attributes: [] },
      ],
    } as unknown as PrismaSchema.PrismaModel;
    expect(auditTableFromModel(model, ["Membership"])).toEqual({
      table: "memberships",
      columns: [
        { name: "user_id", kind: "value" },
        { name: "team_id", kind: "value" },
        { name: "role", kind: "value" },
      ],
      primaryKey: ["user_id", "team_id"],
    });
  });

  test("refuses a table without a primary key", () => {
    const model = { name: "Log", indexes: [], fields: [{ name: "line", type: "TEXT", isId: false, isRelation: false, attributes: [] }] } as unknown as PrismaSchema.PrismaModel;
    expect(() => auditTableFromModel(model, ["Log"])).toThrow("Log has no primary key");
  });
});

describe("auditTriggerSql", () => {
  test.each(["postgresql", "mysql", "sqlite"] as const)("never captures the audit table itself (%s)", (dialect) => {
    const auditTable = { table: "AuditLogs", columns: AUDIT_LOG_COLUMNS.map((name) => ({ name, kind: "value" as const })), primaryKey: ["id"] };
    expect(() => auditTriggerSql(dialect, auditTable, { ...DETAILED, fields: ["id"] })).toThrow("AuditLogs is the audit table itself");
  });

  test("refuses a column the table doesn't have", () => {
    expect(() => auditTriggerSql("sqlite", PRODUCT, { ...DETAILED, fields: ["name", "colour"] })).toThrow('Product has no column "colour"');
  });

  test.each(["postgresql", "mysql", "sqlite"] as const)("drops every operation's trigger, whatever is enabled (%s)", (dialect) => {
    const { create, drop } = auditTriggerSql(dialect, PRODUCT, { ...DETAILED, operations: ["DELETE"] });
    expect(create.filter((statement) => statement.startsWith("CREATE TRIGGER"))).toHaveLength(1);
    expect(drop.filter((statement) => statement.startsWith("DROP TRIGGER"))).toHaveLength(3);
  });

  test("keeps object names within PostgreSQL's and MySQL's identifier limits, distinct per table", () => {
    const long = (suffix: string) => ({ ...PRODUCT, table: `${"VeryLongTableName".repeat(4)}${suffix}` });
    const names = (sql: string[]) => sql.map((statement) => statement.match(/CREATE (?:OR REPLACE FUNCTION|TRIGGER) "([^"]+)"/)?.[1]).filter(Boolean) as string[];
    const a = names(auditTriggerSql("postgresql", long("A"), DETAILED).create);
    const b = names(auditTriggerSql("postgresql", long("B"), DETAILED).create);
    expect([...a, ...b].every((name) => name.length <= 63)).toBe(true);
    expect(new Set([...a, ...b]).size).toBe(a.length + b.length);
  });

  test("quotes identifiers and literals", () => {
    const odd = { table: `Odd"Table'`, columns: [{ name: "id", kind: "value" as const }, { name: `we"ird'`, kind: "value" as const }], primaryKey: ["id"] };
    const { create } = auditTriggerSql("sqlite", odd, { ...DETAILED, fields: [`we"ird'`] });
    expect(create[0]).toContain(`ON "Odd""Table'"`);
    expect(create[0]).toContain(`'Odd"Table'''`);
    expect(create[0]).toContain(`NEW."we""ird'"`);
  });
});

describe("what can be captured", () => {
  test("recognizes credentials with the same rule as record duplication", () => {
    for (const name of ["password", "passwordHash", "userPasswd", "apiSecret", "refresh_token", "accessToken", "hash", "pinHash", "email", "status", "hashtag", "tokenize"]) {
      expect({ name, credential: isCredentialColumn(name) }).toEqual({ name, credential: duplication.isCredentialField({ name }) });
    }
  });

  test("binary columns and credentials never keep values", () => {
    expect(isCapturable({ name: "photo", kind: "binary" })).toBe(false);
    expect(isCapturable({ name: "passwordHash", kind: "value" })).toBe(false);
    expect(isCapturable({ name: "price", kind: "exact" })).toBe(true);
  });
});
