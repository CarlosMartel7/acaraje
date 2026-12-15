import { code, imp } from "ts-poet";

import { AUDIT_MARKER_VARIABLE, AUDIT_TRIGGER_PREFIX } from "../../../src/shared/audit-log";
import { managedTriggerMarker } from "../../../src/triggers/catalog";

const AUDIT_LOG_TABLE = imp("AUDIT_LOG_TABLE@@/lib/audit/contract");
const AUDIT_OPERATIONS = imp("AUDIT_OPERATIONS@@/lib/audit/contract");
const tokenize = imp("tokenize@@/lib/triggers/sql");
const AuditDialect = imp("t:AuditDialect@@/lib/audit/contract");
const AuditOperation = imp("t:AuditOperation@@/lib/audit/contract");
const CaptureMode = imp("t:CaptureMode@@/lib/audit/contract");
const isCredentialField = imp("isCredentialField@@/lib/crud/duplication");

/** The version of the capture triggers this release writes, in their ownership marker. */
export const AUDIT_TRIGGER_VERSION = 2;

// Written to lib/audit/triggers.ts: the SQL of Audit Logs' capture triggers. For one table, the
// triggers that record every enabled operation into AuditLogs, following the event contract
// (lib/audit/contract.ts). The Audit Triggers page proposes them, the CLI migrates them and the
// Trigger Manager synchronizes them; this module only says what they are. It runs no SQL.
//
// Capture semantics, the same in every database:
// - Only the enabled operations are captured, and only the selected columns keep values. A
//   recognized credential or a binary column never does, even when selected, nor as part of a
//   record key: a table identified by one can only be captured in Summary mode without keys.
// - INSERT keeps the captured initial values, DELETE the captured last values, UPDATE the before
//   and after of each captured column whose value changed.
//   Detailed UPDATE also names changed columns whose values were omitted, for Revert eligibility.
// - An UPDATE that changes only unmonitored columns is still recorded, with no values. An UPDATE
//   that changes nothing at all is not recorded. Values are compared exactly, whatever the
//   column's collation: a change of letter case is a change.
// - Record keys are stored as text; Decimal and BigInt values as text too, so no digit is lost
//   when the panel parses the JSON. Other values keep the database's own JSON form.
// - The event is written by the statement that made the change, so it commits or rolls back with
//   it: if the audit write fails, the change fails too.
// - The audit table itself is never captured.
// - A change made through the panel carries its action, verified actor and source: the panel
//   inserts a context marker into AuditLogs (operation 'CONTEXT') for the length of its
//   transaction (see lib/audit/context.ts), and the triggers copy it onto the event. A marker is
//   visible only inside its own uncommitted transaction, so any other change, from a script, the
//   seeder or another client, has no action, an unknown actor and an unknown source. On MySQL the
//   triggers look the marker up by the key the panel keeps in AUDIT_MARKER_VARIABLE, since MySQL
//   locks what they read (see contextSql).

export const writeAuditTriggers = () => code`
import { createHash } from "crypto";

/** The prefix of every capture trigger's name (and, on PostgreSQL, its function's). */
export const AUDIT_TRIGGER_PREFIX = ${JSON.stringify(AUDIT_TRIGGER_PREFIX)};

// MySQL: the session variable naming the panel transaction's context marker (lib/audit/context.ts).
const AUDIT_MARKER_VARIABLE = ${JSON.stringify(AUDIT_MARKER_VARIABLE)};

/** How a column's value is captured: as-is, as text (exact numbers), or never (binary). */
export type AuditColumnKind = "value" | "exact" | "binary";

export interface AuditColumn {
  name: string;
  kind: AuditColumnKind;
}

/** The captured table, as the database names it. */
export interface AuditTable {
  table: string;
  /** Every column of the table, in table order. */
  columns: AuditColumn[];
  /** The primary-key columns: a captured record's identity. */
  primaryKey: string[];
}

/** What a table's triggers capture. */
export interface AuditCapture {
  operations: ${AuditOperation}[];
  /** The columns whose values are captured (monitored columns). */
  fields: string[];
  mode: ${CaptureMode};
  /** Summary only: also store each changed record's key, so record lookup finds the event. */
  summaryKeys: boolean;
}

export interface AuditTriggerSql {
  /** Statements that install the triggers, in order. Each is one complete statement. */
  create: string[];
  /** Statements that remove every Audit Logs trigger of the table, whatever was enabled. */
  drop: string[];
}

/** Whether a column can keep values in an event: not a credential and not binary. */
export function isCapturable(column: AuditColumn): boolean {
  return column.kind !== "binary" && !${isCredentialField}(column);
}

const EXACT_TYPE = /^(decimal|bigint|numeric|int8|bigserial|money)\\b/i;
const BINARY_TYPE = /^(bytes|bytea|blob|tinyblob|mediumblob|longblob|binary|varbinary)\\b/i;

const columnKind = (type: string): AuditColumnKind =>
  BINARY_TYPE.test(type) ? "binary" : EXACT_TYPE.test(type) ? "exact" : "value";

// A Prisma field's column: its @map name, or the field's own.
const columnName = (field: PrismaSchema.PrismaField): string =>
  field.attributes.map((attribute) => attribute.match(/^@map\\("([^"]+)"\\)$/)?.[1]).find(Boolean) ?? field.name;

/**
 * A parsed model as the table its triggers capture. Prisma relation fields aren't columns; a
 * Prisma field's column is its @map name. Throws when the model has no primary key, since its
 * records couldn't be identified.
 */
export function auditTableFromModel(model: PrismaSchema.PrismaModel, modelNames: Iterable<string>): AuditTable {
  const models = new Set(modelNames);
  const fields = model.fields.filter((field) => !(field.isRelation && models.has(field.type)));
  const byField = new Map(fields.map((field) => [field.name, columnName(field)]));
  let primaryKey = fields.filter((field) => field.isId).map((field) => byField.get(field.name)!);
  if (primaryKey.length === 0) {
    const composite = model.indexes
      .map((index) => index.match(/^@@id\\(\\s*\\[([^\\]]*)\\]/)?.[1] ?? index.match(/^PRIMARY\\s+KEY\\s*\\(([^)]*)\\)/i)?.[1])
      .find((list) => list !== undefined);
    primaryKey = (composite ?? "")
      .split(",")
      .map((part) => part.trim().replace(/^[\`"[]|[\`"\\]]$/g, ""))
      .filter(Boolean)
      .map((name) => byField.get(name) ?? name);
  }
  const table = model.mapName ?? model.name;
  if (primaryKey.length === 0) throw new Error(\`\${table} has no primary key, so its records can't be identified in audit events\`);
  return { table, columns: fields.map((field) => ({ name: columnName(field), kind: columnKind(field.type) })), primaryKey };
}

// ---------------------------------------------------------------------------------------------
// SQL building blocks

const quoteIdent = (dialect: ${AuditDialect}, name: string): string =>
  dialect === "mysql" ? "\`" + name.replace(/\`/g, "\`\`") + "\`" : '"' + name.replace(/"/g, '""') + '"';

const literal = (text: string): string => "'" + text.replace(/'/g, "''") + "'";

// Trigger and function names stay within PostgreSQL's 63 and MySQL's 64 characters: a long table
// name is shortened and suffixed with a hash of the full name, so two tables never share one.
function objectName(table: string, suffix: string): string {
  const name = \`\${AUDIT_TRIGGER_PREFIX}\${table}\${suffix}\`;
  if (name.length <= 63) return name;
  let hash = 0;
  for (const char of name) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  const tag = \`_\${hash.toString(16).padStart(8, "0")}\${suffix}\`;
  return \`\${AUDIT_TRIGGER_PREFIX}\${table}\`.slice(0, 63 - tag.length) + tag;
}

// Every capture trigger carries Trigger Manager's ownership marker where its dialect's catalog
// shows it: the PostgreSQL function's body, the MySQL and SQLite trigger bodies. The marker, not
// the acaraje_audit_ name, is what makes a trigger a managed audit trigger. Next to it, the
// table's capture settings, so the Audit Triggers page can show and edit what is installed. Block
// comments, so the mysql client and every driver keep them in the stored body.
export const AUDIT_TRIGGER_VERSION = ${AUDIT_TRIGGER_VERSION};
const OWNERSHIP_COMMENT = ${JSON.stringify(`/* ${managedTriggerMarker("audit", AUDIT_TRIGGER_VERSION)} */`)};
const SETTINGS_TAG = "acaraje:audit-capture ";

/**
 * The comment recording a table's capture settings, as JSON, with the checksum of the trigger's
 * text once it is known. A "*" followed by "/" inside a name is written with JSON's escaped slash,
 * so the comment always ends where it should.
 */
function settingsComment(capture: AuditCapture & { checksum?: string }): string {
  return "/* " + SETTINGS_TAG + JSON.stringify(capture).split("*/").join("*\\\\/") + " */";
}

function header(p: Plan, indent: string): string {
  const settings: AuditCapture = {
    operations: ${AUDIT_OPERATIONS}.filter((operation) => p.capture.operations.includes(operation)),
    fields: p.monitored.map((column) => column.name),
    mode: p.capture.mode,
    summaryKeys: p.capture.mode === "Summary" && p.capture.summaryKeys,
  };
  return OWNERSHIP_COMMENT + "\\n" + indent + settingsComment(settings);
}

/** Where the settings comment is in a text: its start, its end, and its JSON. */
function settingsSpan(text: string): { start: number; end: number; json: string } | null {
  const start = text.indexOf("/* " + SETTINGS_TAG);
  if (start === -1) return null;
  const end = text.indexOf(" */", start);
  if (end === -1) return null;
  return { start, end: end + 3, json: text.slice(start + 3 + SETTINGS_TAG.length, end) };
}

function readSettingsComment(text: string | null): { settings: AuditCapture; checksum: string | null } | null {
  const span = text ? settingsSpan(text) : null;
  if (!span) return null;
  let value: unknown;
  try {
    value = JSON.parse(span.json);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const { operations, fields, mode, summaryKeys, checksum } = value as Record<string, unknown>;
  const strings = (list: unknown): list is string[] => Array.isArray(list) && list.every((item) => typeof item === "string");
  if (!strings(operations) || !operations.every((operation) => (${AUDIT_OPERATIONS} as readonly string[]).includes(operation))) return null;
  if (!strings(fields) || (mode !== "Detailed" && mode !== "Summary") || typeof summaryKeys !== "boolean") return null;
  return { settings: { operations: operations as ${AuditOperation}[], fields, mode, summaryKeys }, checksum: typeof checksum === "string" ? checksum : null };
}

/**
 * The capture settings recorded in a capture trigger's definition (or, on PostgreSQL, its
 * function's), as the triggers were generated: the enabled operations, the captured columns in
 * table order, the mode and, in Summary, whether record keys are kept. null when the text has no
 * settings comment or it can't be read.
 */
export function readAuditCaptureSettings(text: string | null): AuditCapture | null {
  return readSettingsComment(text)?.settings ?? null;
}

// The checksum covers a capture trigger's text as this module wrote it, settings included: from the
// ownership marker to the body's last END, with the settings comment written without the checksum,
// and whitespace outside quoted SQL read as one space, since a catalog may lay it out differently.
// On PostgreSQL it is the function's text, which pg_get_functiondef returns as written.
function checksumOf(text: string, dialect: ${AuditDialect}): string | null {
  const start = text.indexOf(OWNERSHIP_COMMENT);
  const end = text.lastIndexOf("END");
  const read = readSettingsComment(text);
  if (start === -1 || end < start || !read) return null;
  let body = text.slice(start, end + 3);
  const span = settingsSpan(body);
  if (!span) return null;
  body = body.slice(0, span.start) + settingsComment(read.settings) + body.slice(span.end);
  const collapse = (text: string) => text.replace(/\\s+/g, " ");
  let normalized = "";
  let offset = 0;
  for (const token of ${tokenize}(body, dialect)) {
    if (token.kind !== "string" && token.kind !== "quoted" && token.kind !== "dollar") continue;
    normalized += collapse(body.slice(offset, token.start)) + body.slice(token.start, token.end);
    offset = token.end;
  }
  normalized += collapse(body.slice(offset));
  return "v2:" + createHash("sha256").update(normalized.trim()).digest("hex").slice(0, 16);
}

function withChecksum(statement: string, dialect: ${AuditDialect}): string {
  const span = settingsSpan(statement);
  const read = readSettingsComment(statement);
  const checksum = checksumOf(statement, dialect);
  if (!span || !read || !checksum) return statement;
  return statement.slice(0, span.start) + settingsComment({ ...read.settings, checksum }) + statement.slice(span.end);
}

/**
 * Whether a capture trigger's text (its definition, or its function's on PostgreSQL) is still what
 * this module wrote: "generated" when its body matches the checksum recorded with its settings,
 * "modified" when it doesn't (it was edited by hand), "unknown" when no current checksum was recorded.
 */
export function auditTriggerIntegrity(text: string | null, dialect: ${AuditDialect}): "generated" | "modified" | "unknown" {
  const recorded = readSettingsComment(text)?.checksum ?? null;
  if (!text || !recorded?.startsWith("v2:")) return "unknown";
  return checksumOf(text, dialect) === recorded ? "generated" : "modified";
}

const SUFFIX: Record<${AuditOperation}, string> = { INSERT: "_insert", UPDATE: "_update", DELETE: "_delete" };

interface Plan {
  dialect: ${AuditDialect};
  table: AuditTable;
  capture: AuditCapture;
  /** The captured columns: selected, capturable, in table order. */
  monitored: AuditColumn[];
}

function plan(dialect: ${AuditDialect}, table: AuditTable, capture: AuditCapture): Plan {
  if (table.table === ${AUDIT_LOG_TABLE}) throw new Error(\`\${AUDIT_LOG_TABLE} is the audit table itself and is never captured\`);
  if (table.primaryKey.length === 0) throw new Error(\`\${table.table} has no primary key, so its records can't be identified in audit events\`);
  const names = new Set(table.columns.map((column) => column.name));
  const unknown = [...capture.fields, ...table.primaryKey].filter((name) => !names.has(name));
  if (unknown.length) throw new Error(\`\${table.table} has no column \${unknown.map((name) => \`"\${name}"\`).join(", ")}\`);
  // A record key is stored whole, so a key holding a credential or binary part would leak it.
  const unsafeKey = table.primaryKey.filter((name) => !isCapturable(table.columns.find((column) => column.name === name)!));
  if (unsafeKey.length && (capture.mode === "Detailed" || capture.summaryKeys)) {
    throw new Error(
      \`\${table.table} is identified by \${unsafeKey.map((name) => \`"\${name}"\`).join(", ")}, a credential or binary column that audit events never store, \` +
        "so its records' keys can't be kept: capture it in Summary mode without keys",
    );
  }
  const selected = new Set(capture.fields);
  return { dialect, table, capture, monitored: table.columns.filter((column) => selected.has(column.name) && isCapturable(column)) };
}

// A column's value as the event stores it, read from the row reference (NEW or OLD).
function valueSql(p: Plan, row: "NEW" | "OLD", column: AuditColumn): string {
  const ref = \`\${row}.\${quoteIdent(p.dialect, column.name)}\`;
  if (column.kind !== "exact") return ref;
  return p.dialect === "postgresql" ? \`\${ref}::text\` : p.dialect === "mysql" ? \`CAST(\${ref} AS CHAR)\` : \`CAST(\${ref} AS TEXT)\`;
}

// The record's canonical key: each primary-key column as text.
function keySql(p: Plan, row: "NEW" | "OLD"): string {
  const parts = p.table.primaryKey.map((name) => {
    const ref = \`\${row}.\${quoteIdent(p.dialect, name)}\`;
    const text = p.dialect === "postgresql" ? \`\${ref}::text\` : p.dialect === "mysql" ? \`CAST(\${ref} AS CHAR)\` : \`CAST(\${ref} AS TEXT)\`;
    return \`\${literal(name)}, \${text}\`;
  });
  const fn = { postgresql: "jsonb_build_object", mysql: "JSON_OBJECT", sqlite: "json_object" }[p.dialect];
  return \`\${fn}(\${parts.join(", ")})\`;
}

// The context marker's column, or NULL outside a panel transaction. On PostgreSQL and SQLite the
// marker is found through the README templates' index on operation: only the transaction's own
// marker is visible to it, and reading takes no locks. MySQL locks the rows a write's triggers
// read, other transactions' markers included, so there the marker is looked up by the key the
// panel put in AUDIT_MARKER_VARIABLE (a key that names no marker finds nothing).
function contextSql(dialect: ${AuditDialect}, column: "action" | "actor" | "source"): string {
  const t = quoteIdent(dialect, ${AUDIT_LOG_TABLE});
  const operation = \`\${quoteIdent(dialect, "operation")} = 'CONTEXT'\`;
  if (dialect === "mysql") return \`(SELECT \${quoteIdent(dialect, column)} FROM \${t} WHERE \${quoteIdent(dialect, "id")} = \${AUDIT_MARKER_VARIABLE} AND \${operation})\`;
  return \`(SELECT \${quoteIdent(dialect, column)} FROM \${t} WHERE \${operation} LIMIT 1)\`;
}

// A change outside the panel is its own event (affectedCount 1). Inside a panel transaction (its
// context has a source) the trigger writes a pending row (affectedCount 0) that the panel folds,
// with the transaction's other changes, into one event per table and operation before it commits
// (closeAuditContext in lib/audit/context.ts). A committed row never has affectedCount 0.
function affectedCount(source: string): string {
  return \`CASE WHEN \${source} IS NULL THEN 1 ELSE 0 END\`;
}

// Whether a column differs between OLD and NEW, nulls included. A column's own equality follows
// its collation, which may ignore letter case (MySQL's default, SQLite's NOCASE, a nondeterministic
// PostgreSQL collation), so the stored values are compared exactly: as jsonb on PostgreSQL (whose
// text equality is bytewise), as binary strings on MySQL, with the BINARY collation on SQLite.
function differs(p: Plan, name: string): string {
  const col = quoteIdent(p.dialect, name);
  if (p.dialect === "postgresql") return \`to_jsonb(OLD.\${col}) IS DISTINCT FROM to_jsonb(NEW.\${col})\`;
  if (p.dialect === "mysql") return \`NOT (CAST(OLD.\${col} AS BINARY) <=> CAST(NEW.\${col} AS BINARY))\`;
  return \`OLD.\${col} IS NOT NEW.\${col} COLLATE BINARY\`;
}

// A compound SELECT in SQLite is limited to 500 terms. Nest chunks so wide tables can collect
// changed columns without exceeding the limit, keeping the same column order.
function sqliteChangedRows(p: Plan, columns: AuditColumn[], select: (column: AuditColumn) => string): string {
  const rows = columns.map((column, index) => \`SELECT \${select(column)}, \${index} AS position WHERE \${differs(p, column.name)}\`);
  const limit = 500;
  if (rows.length <= limit) return rows.join(" UNION ALL ");
  const groups: string[] = [];
  for (let start = 0; start < rows.length; start += limit) {
    groups.push("SELECT * FROM (" + rows.slice(start, start + limit).join(" UNION ALL ") + ")");
  }
  return groups.join(" UNION ALL ");
}

// A Detailed update records only the names of omitted changes. An explicit empty list distinguishes
// a fully captured edit from one written before the triggers recorded coverage.
function uncapturedFieldsSql(p: Plan): string {
  if (p.capture.mode !== "Detailed") return "";
  const omitted = p.table.columns.filter((column) => !p.monitored.includes(column));
  let fields: string;
  if (p.dialect === "postgresql") {
    fields = omitted.map(({ name }) => \`CASE WHEN \${differs(p, name)} THEN jsonb_build_array(\${literal(name)}::text) ELSE '[]'::jsonb END\`).join(" || ") || "'[]'::jsonb";
  } else if (p.dialect === "mysql") {
    const parts = omitted.map(({ name }) => \`IF(\${differs(p, name)}, JSON_ARRAY(\${literal(name)}), JSON_ARRAY())\`);
    fields = parts.length ? \`JSON_MERGE_PRESERVE(JSON_ARRAY(), \${parts.join(", ")})\` : "JSON_ARRAY()";
  } else {
    const rows = sqliteChangedRows(p, omitted, ({ name }) => \`\${literal(name)} AS name\`);
    fields = rows ? \`json((SELECT json_group_array(name) FROM (\${rows} ORDER BY position)))\` : "json_array()";
  }
  return \`, 'uncapturedFields', \${fields}\`;
}

// ---------------------------------------------------------------------------------------------
// PostgreSQL: one plpgsql function for the table, and one trigger per enabled operation.

function postgresql(p: Plan): AuditTriggerSql {
  const table = quoteIdent("postgresql", p.table.table);
  const fn = quoteIdent("postgresql", objectName(p.table.table, ""));
  const { mode, summaryKeys } = p.capture;
  const keepRecords = mode === "Detailed" || summaryKeys;
  const values = (row: "NEW" | "OLD") =>
    p.monitored.length
      ? \`jsonb_build_object(\${p.monitored.map((column) => \`\${literal(column.name)}, \${valueSql(p, row, column)}\`).join(", ")})\`
      : \`'{}'::jsonb\`;
  const allFields = \`'\${JSON.stringify(p.monitored.map((column) => column.name)).replace(/'/g, "''")}'::jsonb\`;
  const changedChecks = p.monitored
    .map(
      (column) => \`    IF \${differs(p, column.name)} THEN
      changed := changed || to_jsonb(\${literal(column.name)}::text);
      before_values := before_values || jsonb_build_object(\${literal(column.name)}, \${valueSql(p, "OLD", column)});
      after_values := after_values || jsonb_build_object(\${literal(column.name)}, \${valueSql(p, "NEW", column)});
    END IF;\`,
    )
    .join("\\n");
  const record = (key: string, sides: string) => (mode === "Detailed" ? \`jsonb_build_object('key', \${key}\${sides})\` : \`jsonb_build_object('key', \${key})\`);

  const body = \`DECLARE
  changed jsonb := '[]'::jsonb;
  before_values jsonb := '{}'::jsonb;
  after_values jsonb := '{}'::jsonb;
  record_change jsonb;
  context_action text;
  context_actor text;
  context_source text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    changed := \${allFields};
    record_change := \${record(keySql(p, "NEW"), \`, 'after', \${values("NEW")}\`)};
  ELSIF TG_OP = 'DELETE' THEN
    changed := \${allFields};
    record_change := \${record(keySql(p, "OLD"), \`, 'before', \${values("OLD")}\`)};
  ELSE
    IF to_jsonb(OLD) IS NOT DISTINCT FROM to_jsonb(NEW) THEN
      RETURN NULL;
    END IF;
\${changedChecks}
    record_change := \${record(keySql(p, "NEW"), \`, 'before', before_values, 'after', after_values\${uncapturedFieldsSql(p)}\`)};
  END IF;
  SELECT "action", "actor", "source" INTO context_action, context_actor, context_source
    FROM \${quoteIdent("postgresql", ${AUDIT_LOG_TABLE})} WHERE "operation" = 'CONTEXT' LIMIT 1;
  INSERT INTO \${quoteIdent("postgresql", ${AUDIT_LOG_TABLE})} ("tableName", "operation", "action", "actor", "source", "captureMode", "affectedCount", "payload")
  VALUES (\${literal(p.table.table)}, TG_OP, context_action, context_actor, context_source, \${literal(mode)}, \${affectedCount('context_source')}, jsonb_build_object('version', 1, 'fields', changed\${keepRecords ? ", 'records', jsonb_build_array(record_change)" : ""}));
  RETURN NULL;
END;\`;

  const create = [
    \`CREATE OR REPLACE FUNCTION \${fn}() RETURNS trigger LANGUAGE plpgsql AS $acaraje_audit$\\n\${header(p, "")}\\n\${body}\\n$acaraje_audit$\`,
    ...AUDIT_OPERATIONS.filter((operation) => p.capture.operations.includes(operation)).map(
      (operation) =>
        \`CREATE TRIGGER \${quoteIdent("postgresql", objectName(p.table.table, SUFFIX[operation]))} AFTER \${operation} ON \${table} FOR EACH ROW EXECUTE FUNCTION \${fn}()\`,
    ),
  ];
  const drop = [
    ...AUDIT_OPERATIONS.map((operation) => \`DROP TRIGGER IF EXISTS \${quoteIdent("postgresql", objectName(p.table.table, SUFFIX[operation]))} ON \${table}\`),
    \`DROP FUNCTION IF EXISTS \${fn}()\`,
  ];
  return { create, drop };
}

// ---------------------------------------------------------------------------------------------
// MySQL: one trigger per enabled operation, each a BEGIN ... END block (one statement: run it as
// is through a driver; a mysql client script needs a DELIMITER around it).

function mysql(p: Plan): AuditTriggerSql {
  const table = quoteIdent("mysql", p.table.table);
  const { mode, summaryKeys } = p.capture;
  const keepRecords = mode === "Detailed" || summaryKeys;
  const path = (name: string) => literal(\`$."\${name.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"')}"\`);
  const values = (row: "NEW" | "OLD") =>
    p.monitored.length ? \`JSON_OBJECT(\${p.monitored.map((column) => \`\${literal(column.name)}, \${valueSql(p, row, column)}\`).join(", ")})\` : "JSON_OBJECT()";
  const allFields = p.monitored.length ? \`JSON_ARRAY(\${p.monitored.map((column) => literal(column.name)).join(", ")})\` : "JSON_ARRAY()";
  const record = (key: string, sides: string) => (mode === "Detailed" ? \`JSON_OBJECT('key', \${key}\${sides})\` : \`JSON_OBJECT('key', \${key})\`);
  const insert = (operation: ${AuditOperation}, fields: string, recordSql: string) =>
    \`INSERT INTO \${quoteIdent("mysql", ${AUDIT_LOG_TABLE})} (\\\`tableName\\\`, \\\`operation\\\`, \\\`action\\\`, \\\`actor\\\`, \\\`source\\\`, \\\`captureMode\\\`, \\\`affectedCount\\\`, \\\`payload\\\`)
    VALUES (\${literal(p.table.table)}, '\${operation}', context_action, context_actor, context_source, \${literal(mode)}, \${affectedCount('context_source')}, JSON_OBJECT('version', 1, 'fields', \${fields}\${keepRecords ? \`, 'records', JSON_ARRAY(\${recordSql})\` : ""}));\`;
  // MySQL refuses an INSERT whose values read the table it inserts into, so the panel's context is
  // read into variables first, by statements of their own; outside a panel transaction (no marker
  // key in the session) nothing is read.
  const declareContext = \`DECLARE context_action TEXT;
  DECLARE context_actor TEXT;
  DECLARE context_source TEXT;\`;
  const readContext = (indent: string) =>
    [
      \`\${indent}IF \${AUDIT_MARKER_VARIABLE} IS NOT NULL THEN\`,
      ...(["action", "actor", "source"] as const).map((column) => \`\${indent}  SET context_\${column} = \${contextSql("mysql", column)};\`),
      \`\${indent}END IF;\`,
    ].join("\\n");

  const bodies: Record<${AuditOperation}, string> = {
    INSERT: \`BEGIN
  \${header(p, "  ")}
  \${declareContext}
\${readContext("  ")}
  \${insert("INSERT", allFields, record(keySql(p, "NEW"), \`, 'after', \${values("NEW")}\`))}
END\`,
    DELETE: \`BEGIN
  \${header(p, "  ")}
  \${declareContext}
\${readContext("  ")}
  \${insert("DELETE", allFields, record(keySql(p, "OLD"), \`, 'before', \${values("OLD")}\`))}
END\`,
    UPDATE: \`BEGIN
  \${header(p, "  ")}
  DECLARE changed JSON DEFAULT JSON_ARRAY();
  DECLARE before_values JSON DEFAULT JSON_OBJECT();
  DECLARE after_values JSON DEFAULT JSON_OBJECT();
  \${declareContext}
  IF \${p.table.columns.map((column) => differs(p, column.name)).join(" OR ")} THEN
\${p.monitored
  .map(
    (column) => \`    IF \${differs(p, column.name)} THEN
      SET changed = JSON_ARRAY_APPEND(changed, '$', \${literal(column.name)});
      SET before_values = JSON_SET(before_values, \${path(column.name)}, \${valueSql(p, "OLD", column)});
      SET after_values = JSON_SET(after_values, \${path(column.name)}, \${valueSql(p, "NEW", column)});
    END IF;\`,
  )
  .join("\\n")}
\${readContext("    ")}
    \${insert("UPDATE", "changed", record(keySql(p, "NEW"), ", 'before', before_values, 'after', after_values" + uncapturedFieldsSql(p)))}
  END IF;
END\`,
  };

  const create = ${AUDIT_OPERATIONS}.filter((operation) => p.capture.operations.includes(operation)).map(
    (operation) =>
      \`CREATE TRIGGER \${quoteIdent("mysql", objectName(p.table.table, SUFFIX[operation]))} AFTER \${operation} ON \${table} FOR EACH ROW\\n\${bodies[operation]}\`,
  );
  const drop = ${AUDIT_OPERATIONS}.map((operation) => \`DROP TRIGGER IF EXISTS \${quoteIdent("mysql", objectName(p.table.table, SUFFIX[operation]))}\`);
  return { create, drop };
}

// ---------------------------------------------------------------------------------------------
// SQLite: one trigger per enabled operation. Trigger bodies have no variables, so the payload is
// built in one INSERT, with the changed columns gathered by subqueries.

function sqlite(p: Plan): AuditTriggerSql {
  const table = quoteIdent("sqlite", p.table.table);
  const { mode, summaryKeys } = p.capture;
  const keepRecords = mode === "Detailed" || summaryKeys;
  const values = (row: "NEW" | "OLD") =>
    p.monitored.length ? \`json_object(\${p.monitored.map((column) => \`\${literal(column.name)}, \${valueSql(p, row, column)}\`).join(", ")})\` : "json_object()";
  const allFields = \`json_array(\${p.monitored.map((column) => literal(column.name)).join(", ")})\`;
  // The changed monitored columns, in table order: as a list of names, or one side's values.
  const changedRows = (select: (column: AuditColumn) => string) =>
    sqliteChangedRows(p, p.monitored, select);
  const changedFields = p.monitored.length
    ? \`(SELECT json_group_array(name) FROM (\${changedRows((column) => \`\${literal(column.name)} AS name\`)} ORDER BY position))\`
    : "json_array()";
  const changedValues = (row: "NEW" | "OLD") =>
    p.monitored.length
      ? \`json((SELECT json_group_object(name, value) FROM (\${changedRows((column) => \`\${literal(column.name)} AS name, \${valueSql(p, row, column)} AS value\`)} ORDER BY position)))\`
      : "json_object()";
  const record = (key: string, sides: string) => (mode === "Detailed" ? \`json_object('key', \${key}\${sides})\` : \`json_object('key', \${key})\`);
  const insert = (operation: ${AuditOperation}, fields: string, recordSql: string) =>
    \`INSERT INTO \${quoteIdent("sqlite", ${AUDIT_LOG_TABLE})} ("tableName", "operation", "action", "actor", "source", "captureMode", "affectedCount", "payload")
  VALUES (\${literal(p.table.table)}, '\${operation}', \${contextSql("sqlite", "action")}, \${contextSql("sqlite", "actor")}, \${contextSql("sqlite", "source")}, \${literal(mode)}, \${affectedCount(contextSql("sqlite", "source"))}, json_object('version', 1, 'fields', json(\${fields})\${keepRecords ? \`, 'records', json_array(\${recordSql})\` : ""}));\`;

  const bodies: Record<${AuditOperation}, { when?: string; body: string }> = {
    INSERT: { body: insert("INSERT", allFields, record(keySql(p, "NEW"), \`, 'after', \${values("NEW")}\`)) },
    DELETE: { body: insert("DELETE", allFields, record(keySql(p, "OLD"), \`, 'before', \${values("OLD")}\`)) },
    UPDATE: {
      when: p.table.columns.map((column) => differs(p, column.name)).join(" OR "),
      body: insert("UPDATE", changedFields, record(keySql(p, "NEW"), \`, 'before', \${changedValues("OLD")}, 'after', \${changedValues("NEW")}\${uncapturedFieldsSql(p)}\`)),
    },
  };

  const create = ${AUDIT_OPERATIONS}.filter((operation) => p.capture.operations.includes(operation)).map((operation) => {
    const { when, body } = bodies[operation];
    return \`CREATE TRIGGER \${quoteIdent("sqlite", objectName(p.table.table, SUFFIX[operation]))} AFTER \${operation} ON \${table} FOR EACH ROW\${
      when ? \` WHEN \${when}\` : ""
    }\\nBEGIN\\n  \${header(p, "  ")}\\n  \${body}\\nEND\`;
  });
  const drop = ${AUDIT_OPERATIONS}.map((operation) => \`DROP TRIGGER IF EXISTS \${quoteIdent("sqlite", objectName(p.table.table, SUFFIX[operation]))}\`);
  return { create, drop };
}

/** The SQL that installs (and removes) a table's capture triggers in the given database. */
export function auditTriggerSql(dialect: ${AuditDialect}, table: AuditTable, capture: AuditCapture): AuditTriggerSql {
  const p = plan(dialect, table, capture);
  const sql = dialect === "postgresql" ? postgresql(p) : dialect === "mysql" ? mysql(p) : sqlite(p);
  return { create: sql.create.map((statement) => withChecksum(statement, dialect)), drop: sql.drop };
}
`;

export default writeAuditTriggers;
