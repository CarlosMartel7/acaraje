import fs from "fs";
import os from "os";
import path from "path";

import writeAuditContract from "../../templates/lib/audit/contract";
import { writeAuditQueries } from "../../templates/lib/audit/queries";
import writeAuditTriggers from "../../templates/lib/audit/triggers";
import writeTriggerSql from "../../templates/lib/triggers/sql";
import writeDuplication from "../../templates/lib/crud/duplication";
import writeParsedSchema from "../../templates/lib/parsed-schema";
import { SQL_DB_TYPES, sqlParser } from "../../src/steps/sql-parser";
import { loadGeneratedModule } from "./generated-module";

// The panel's lib/audit/triggers.ts, as generated, for tests that install or inspect capture
// triggers. It is written once per test file, with the two panel modules it imports, into a
// temporary directory removed when the process exits. The types mirror the generated module's.

export type AuditDialect = "postgresql" | "mysql" | "sqlite";
export type AuditOperation = "INSERT" | "UPDATE" | "DELETE";
export type CaptureMode = "Detailed" | "Summary";
export type AuditColumnKind = "value" | "exact" | "binary";

export interface AuditColumn {
  name: string;
  kind: AuditColumnKind;
}

export interface AuditTable {
  table: string;
  columns: AuditColumn[];
  primaryKey: string[];
}

export interface AuditCapture {
  operations: AuditOperation[];
  fields: string[];
  mode: CaptureMode;
  summaryKeys: boolean;
}

export interface AuditTriggerSql {
  create: string[];
  drop: string[];
}

interface AuditTriggersModule {
  AUDIT_TRIGGER_PREFIX: string;
  AUDIT_TRIGGER_VERSION: number;
  isCapturable(column: AuditColumn): boolean;
  auditTableFromModel(model: PrismaSchema.PrismaModel, modelNames: Iterable<string>): AuditTable;
  auditTriggerSql(dialect: AuditDialect, table: AuditTable, capture: AuditCapture): AuditTriggerSql;
}

let loaded: AuditTriggersModule | undefined;

/** The generated lib/audit/triggers.ts, loaded from a panel directory holding only what it imports. */
export function auditTriggersModule(): AuditTriggersModule {
  if (loaded) return loaded;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-audit-triggers-"));
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [file, write] of [
    ["lib/audit/contract.ts", writeAuditContract],
    ["lib/audit/triggers.ts", writeAuditTriggers],
    ["lib/triggers/sql.ts", writeTriggerSql],
    ["lib/crud/duplication.ts", writeDuplication],
  ] as const) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), write().toString());
  }
  loaded = loadGeneratedModule(dir, "lib/audit/triggers.ts") as AuditTriggersModule;
  return loaded;
}

export const AUDIT_OPERATIONS: AuditOperation[] = ["INSERT", "UPDATE", "DELETE"];

export const auditTriggerSql: AuditTriggersModule["auditTriggerSql"] = (...args) => auditTriggersModule().auditTriggerSql(...args);
export const auditTableFromModel: AuditTriggersModule["auditTableFromModel"] = (...args) => auditTriggersModule().auditTableFromModel(...args);
export const isCapturable: AuditTriggersModule["isCapturable"] = (...args) => auditTriggersModule().isCapturable(...args);

/** Whether a column holds credentials: the panel's rule, isCredentialField in lib/crud/duplication.ts. */
export const isCredentialColumn = (name: string): boolean => !isCapturable({ name, kind: "value" });

/**
 * Writes, into a panel directory, what the Audit Triggers page's server code reads besides
 * lib/triggers/*: lib/audit/{contract,triggers,queries}.ts, lib/crud/duplication.ts and a
 * lib/parsed-schema.ts parsed from `schemaSql` (pure-SQL DDL for `dialect`). lib/audit/database.ts
 * is left out: stub "@/lib/audit/database" with auditDatabaseStub. Returns the parsed schema.
 */
export function writeAuditPanelLib(dir: string, dialect: AuditDialect, schemaSql: string): PrismaSchema.ParsedSchema {
  const schemaPath = path.join(dir, "database", "schema.sql");
  fs.mkdirSync(path.dirname(schemaPath), { recursive: true });
  fs.writeFileSync(schemaPath, schemaSql);
  const schema = sqlParser(schemaPath, SQL_DB_TYPES[dialect]);
  for (const [file, text] of [
    ["lib/audit/contract.ts", writeAuditContract().toString()],
    ["lib/audit/triggers.ts", writeAuditTriggers().toString()],
    ["lib/triggers/sql.ts", writeTriggerSql().toString()],
    ["lib/audit/queries.ts", writeAuditQueries(dialect).toString()],
    ["lib/crud/duplication.ts", writeDuplication().toString()],
    ["lib/parsed-schema.ts", writeParsedSchema(schema).toString()],
  ] as const) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  return schema;
}

/**
 * "@/lib/audit/database" answering the AuditLogs setup check: the table's columns, as the given
 * list (none: no table), and no captured tables. Every statement it receives is recorded.
 */
export function auditDatabaseStub(columns: readonly string[]): { auditQuery: (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>; statements: string[] } {
  const statements: string[] = [];
  return {
    statements,
    auditQuery: async (sql) => {
      statements.push(sql);
      return /information_schema\.columns|pragma_table_info/i.test(sql) ? columns.map((name) => ({ name })) : [];
    },
  };
}
