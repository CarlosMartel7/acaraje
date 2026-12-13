// The AuditLogs table: where database triggers record captured changes, and what the panel's
// Audit Logs viewer reads. The developer creates it from one of the schema templates below and
// migrates it before configuring audit triggers; Acaraje never creates or migrates it. Without it,
// the panel works as before and Audit Logs reports that capture isn't set up.
//
// Like the Data Import ledger, the table is never a CRUD table, a seeder target or a schema change
// for update-schema: both parsers leave it out. Only a table that provides the whole event
// contract is left out, recognized by its table name and columns: a project table that merely
// takes the name stays project data, and Audit Logs reports it as incompatible.
//
// The contract, in every database:
//   id               event id; with occurredAt, the newest-first order's tie-breaker
//   occurredAt       when the event was recorded, an absolute instant
//   tableName        the changed table, as the panel names it (its model's table)
//   operation        the database operation: INSERT, UPDATE or DELETE
//   action           the panel action (Create, Update, Delete, Duplicate, Import, Restore, Undo), when known
//   actor            who performed it, when verified (null: unknown)
//   source           where the change came from (panel), when known (null: unknown)
//   captureMode      Detailed or Summary, fixed on the event when it is recorded
//   affectedCount    how many records the event changed (at least 1)
//   payload          JSON: what was captured (see AUDIT_PAYLOAD_VERSION in lib/audit/contract.ts)
//   originalEventId  a reversal's (Restore, Undo) link to the event it reverses, when known

/** The audit table's name, in every database. */
export const AUDIT_LOG_TABLE = "AuditLogs";

/** Where the README explains how to create the AuditLogs table, for the panel to link to. */
export const AUDIT_SETUP_GUIDE = "https://github.com/CarlosMartel7/acaraje#create-the-auditlogs-table-first";

/**
 * On MySQL, the session variable naming the id of the panel transaction's context marker. MySQL
 * locks what a write's triggers read, so they look up their own marker by its key instead of
 * searching for markers (which would lock, and wait on, every concurrent transaction's). A value
 * a pooled connection keeps after its transaction names a marker that no longer exists, so it
 * attributes nothing.
 */
export const AUDIT_MARKER_VARIABLE = "@acaraje_audit_marker";

/**
 * The prefix of every capture trigger's name (and, on PostgreSQL, its function's). Audit Logs
 * reports a table as captured when the database has a trigger of this name on it.
 */
export const AUDIT_TRIGGER_PREFIX = "acaraje_audit_";

/** The columns every compatible audit table has. Extra columns are allowed and ignored. */
export const AUDIT_LOG_COLUMNS = [
  "id",
  "occurredAt",
  "tableName",
  "operation",
  "action",
  "actor",
  "source",
  "captureMode",
  "affectedCount",
  "payload",
  "originalEventId",
] as const;

/**
 * The largest payload one event may hold, in UTF-8 bytes of its JSON. Every dialect stores far
 * more (PostgreSQL jsonb 255 MB, SQLite 1 GB per value), but MySQL sends a value in one packet
 * (max_allowed_packet: 64 MB by default on MySQL 8), and the viewer reads an event's payload to
 * page its records. A bulk change whose event would be larger is rolled back and has to be retried
 * in smaller batches.
 */
export const MAX_AUDIT_PAYLOAD_BYTES = 4 * 1024 * 1024;

type Provider = "postgresql" | "mysql" | "sqlite";

const hasEveryColumn = (names: string[]) => AUDIT_LOG_COLUMNS.every((column) => names.includes(column));

/** Whether a Prisma model is the audit table: mapped (or named) AuditLogs, with every contract field. */
export function isPrismaAuditLog(model: { name: string; mapName?: string; fieldNames: string[] }): boolean {
  return (model.mapName ?? model.name) === AUDIT_LOG_TABLE && hasEveryColumn(model.fieldNames);
}

/** Whether a SQL table is the audit table: named AuditLogs, with every contract column. */
export function isSqlAuditLog(table: { name: string; columnNames: string[] }): boolean {
  return table.name === AUDIT_LOG_TABLE && hasEveryColumn(table.columnNames);
}

// Both indexes matter: (occurredAt, id) serves the viewer's newest-first pages, and operation
// lets every capture trigger find the panel's context marker (operation 'CONTEXT') without
// scanning the log.
//
// The templates the README documents (tests/audit-contract.test.ts keeps them in step). Prisma's
// differ by provider: Prisma 5 has no Json type on SQLite, and occurredAt is mapped to a column
// type that stores an absolute instant (PostgreSQL TIMESTAMPTZ, MySQL TIMESTAMP), whatever time
// zone the session writing the event uses.

const prismaModel = (provider: Provider): string => {
  const occurredAt = { postgresql: " @db.Timestamptz(3)", mysql: " @db.Timestamp(3)", sqlite: "" }[provider];
  const actor = provider === "mysql" ? " @db.Text" : "";
  const payload = provider === "sqlite" ? "String" : "Json  ";
  return [
    "model AuditLog {",
    "  id              Int      @id @default(autoincrement())",
    `  occurredAt      DateTime @default(now())${occurredAt}`,
    "  tableName       String",
    "  operation       String",
    "  action          String?",
    `  actor           String?${actor}`,
    "  source          String?",
    "  captureMode     String",
    "  affectedCount   Int",
    `  payload         ${payload}`.trimEnd(),
    "  originalEventId Int?",
    "",
    '  @@index([occurredAt, id], map: "audit_logs_occurred_at_id_idx")',
    '  @@index([operation], map: "audit_logs_operation_idx")',
    '  @@map("AuditLogs")',
    "}",
  ].join("\n");
};

const SQL_TEMPLATES: Record<Provider, string> = {
  postgresql: `CREATE TABLE "AuditLogs" (
  "id" INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "tableName" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "action" TEXT,
  "actor" TEXT,
  "source" TEXT,
  "captureMode" TEXT NOT NULL,
  "affectedCount" INTEGER NOT NULL,
  "payload" JSONB NOT NULL,
  "originalEventId" INTEGER
);

CREATE INDEX audit_logs_occurred_at_id_idx
  ON "AuditLogs" ("occurredAt", "id");

CREATE INDEX audit_logs_operation_idx
  ON "AuditLogs" ("operation");`,
  mysql: `CREATE TABLE \`AuditLogs\` (
  \`id\` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  \`occurredAt\` TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`tableName\` VARCHAR(255) NOT NULL,
  \`operation\` VARCHAR(16) NOT NULL,
  \`action\` VARCHAR(64),
  \`actor\` TEXT,
  \`source\` VARCHAR(64),
  \`captureMode\` VARCHAR(16) NOT NULL,
  \`affectedCount\` INT NOT NULL,
  \`payload\` JSON NOT NULL,
  \`originalEventId\` INT,
  INDEX audit_logs_occurred_at_id_idx (\`occurredAt\`, \`id\`),
  INDEX audit_logs_operation_idx (\`operation\`)
) ENGINE=InnoDB;`,
  sqlite: `CREATE TABLE "AuditLogs" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "occurredAt" TEXT NOT NULL DEFAULT
    (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  "tableName" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "action" TEXT,
  "actor" TEXT,
  "source" TEXT,
  "captureMode" TEXT NOT NULL,
  "affectedCount" INTEGER NOT NULL,
  "payload" TEXT NOT NULL CHECK (json_valid("payload")),
  "originalEventId" INTEGER
);

CREATE INDEX audit_logs_occurred_at_id_idx
  ON "AuditLogs" ("occurredAt", "id");

CREATE INDEX audit_logs_operation_idx
  ON "AuditLogs" ("operation");`,
};

/** The Prisma model a project adds for the audit table, for its datasource provider. */
export function auditLogPrismaModel(provider: Provider): string {
  return prismaModel(provider);
}

/** The SQL that creates the audit table, for the project's database. */
export function auditLogSql(provider: Provider): string {
  return SQL_TEMPLATES[provider];
}
