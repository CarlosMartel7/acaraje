import { code, imp } from "ts-poet";

import { AUDIT_TRIGGER_PREFIX } from "../../../src/shared/audit-log";

const z = imp("z@zod");
const AUDIT_OPERATIONS = imp("AUDIT_OPERATIONS@@/lib/audit/contract");
const AUDIT_ACTIONS = imp("AUDIT_ACTIONS@@/lib/audit/contract");
const AUDIT_OCCURRED_AT_SQL = imp("AUDIT_OCCURRED_AT_SQL@@/lib/audit/contract");
const checkAuditLogColumns = imp("checkAuditLogColumns@@/lib/audit/contract");
const readAuditEvent = imp("readAuditEvent@@/lib/audit/contract");
const readAuditMetadata = imp("readAuditMetadata@@/lib/audit/contract");
const AuditEventMetadata = imp("t:AuditEventMetadata@@/lib/audit/contract");
const AuditRecordChange = imp("t:AuditRecordChange@@/lib/audit/contract");
const isCredentialField = imp("isCredentialField@@/lib/crud/duplication");

type Dialect = "postgresql" | "mysql" | "sqlite";

const q = (dialect: Dialect, name: string) => (dialect === "mysql" ? "`" + name + "`" : `"${name}"`);

// Replaced at runtime by AUDIT_OCCURRED_AT_SQL, which lib/audit/contract.ts owns.
const OCCURRED_AT = "%OCCURRED_AT%";

// The SQL fragments the queries are assembled from, for one database. `?` marks a parameter; the
// runtime numbers them ($1, $2, ...) on PostgreSQL.
function fragments(dialect: Dialect) {
  const c = (name: string) => q(dialect, name);
  const t = c("AuditLogs");
  const occurredAt = `${c("occurredAt")}`;
  // Metadata only: the list never reads payload values, only the changed field names.
  //
  // One malformed event must not break the list, and these fragments run on every event before
  // the tolerant payload reader (lib/audit/contract.ts) sees any: each one reads only a payload of
  // the shape it expects, and treats any other as having no fields or no records. PostgreSQL's
  // jsonb and MySQL's JSON column only hold valid JSON; SQLite's payload is text (with no
  // json_valid check in Prisma's model), so it is checked first, by a CASE, which SQLite evaluates
  // in order. MySQL's path wildcards already skip a value of the wrong shape.
  const p = c("payload");
  const fields = {
    postgresql: `${p}->'fields'`,
    mysql: `JSON_EXTRACT(${p}, '$.fields')`,
    sqlite: `CASE WHEN json_valid(${p}) THEN json_extract(${p}, '$.fields') END`,
  }[dialect];
  const metadata = [
    c("id"),
    // Read in a time-zone-independent form: lib/audit/contract.ts's AUDIT_OCCURRED_AT_SQL.
    `${OCCURRED_AT} AS ${c("occurredAt")}`,
    ...["tableName", "operation", "action", "actor", "source", "captureMode", "affectedCount", "originalEventId"].map(c),
  ].join(", ");
  // A time bound, given as ISO 8601 (PostgreSQL, SQLite) or epoch seconds (MySQL, whose TIMESTAMP
  // comparisons happen in the session's time zone, as FROM_UNIXTIME's result does).
  const since = { postgresql: `${occurredAt} >= ?::timestamptz`, mysql: `${occurredAt} >= FROM_UNIXTIME(?)`, sqlite: `julianday(${occurredAt}) >= julianday(?)` }[dialect];
  const until = { postgresql: `${occurredAt} <= ?::timestamptz`, mysql: `${occurredAt} <= FROM_UNIXTIME(?)`, sqlite: `julianday(${occurredAt}) <= julianday(?)` }[dialect];
  // Whether any record of the event has a key part equal to the parameter (keys are stored as
  // text). Detailed events and Summary events with keys have records; others never match.
  const record = {
    postgresql: `EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${p}->'records') = 'array' THEN ${p}->'records' ELSE '[]'::jsonb END) AS r(value), jsonb_each_text(CASE WHEN jsonb_typeof(r.value->'key') = 'object' THEN r.value->'key' ELSE '{}'::jsonb END) AS k WHERE k.value = ?)`,
    mysql: `COALESCE(JSON_CONTAINS(JSON_EXTRACT(${p}, '$.records[*].key.*'), JSON_QUOTE(?)), 0) = 1`,
    sqlite: `CASE WHEN json_valid(${p}) THEN CASE WHEN json_type(${p}, '$.records') = 'array' THEN EXISTS (SELECT 1 FROM json_each(${p}, '$.records') AS r, json_each(CASE WHEN r.type = 'object' THEN CASE WHEN json_type(r.value, '$.key') = 'object' THEN r.value END END, '$.key') AS k WHERE k.value = ?) ELSE 0 END ELSE 0 END`,
  }[dialect];
  const at = `(SELECT ${occurredAt} FROM ${t} WHERE ${c("id")} = ?)`;
  // The capture triggers' names start with the prefix; its underscores are escaped for LIKE.
  const triggerName = `'${AUDIT_TRIGGER_PREFIX.replace(/_/g, "\\_")}%'`;
  return {
    columns: {
      postgresql: `SELECT column_name AS "name" FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'AuditLogs'`,
      mysql: "SELECT COLUMN_NAME AS `name` FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'AuditLogs'",
      sqlite: `SELECT name AS "name" FROM pragma_table_info('AuditLogs')`,
    }[dialect],
    // The tables with an Audit Logs capture trigger, from the database's own catalog.
    capturedTables: {
      postgresql: `SELECT DISTINCT event_object_table AS "name" FROM information_schema.triggers WHERE trigger_schema = current_schema() AND trigger_name LIKE ${triggerName} ORDER BY 1`,
      mysql: `SELECT DISTINCT EVENT_OBJECT_TABLE AS \`name\` FROM information_schema.triggers WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME LIKE ${triggerName} ORDER BY 1`,
      sqlite: `SELECT DISTINCT tbl_name AS "name" FROM sqlite_master WHERE type = 'trigger' AND name LIKE ${triggerName} ESCAPE '\\' ORDER BY 1`,
    }[dialect],
    list: `SELECT ${metadata}, ${fields} AS ${c("fields")} FROM ${t}`,
    detail: `SELECT ${metadata}, ${c("payload")} FROM ${t} WHERE ${c("id")} = ? AND ${c("operation")} <> 'CONTEXT'`,
    event: `${c("operation")} <> 'CONTEXT'`,
    table: `${c("tableName")} = ?`,
    operation: `${c("operation")} = ?`,
    action: `${c("action")} = ?`,
    actor: `${c("actor")} = ?`,
    since,
    until,
    record,
    // After the cursor event in newest-first order (occurredAt, then id, descending).
    after: `(${occurredAt} < ${at} OR (${occurredAt} = ${at} AND ${c("id")} < ?))`,
    order: ` ORDER BY ${occurredAt} DESC, ${c("id")} DESC LIMIT `,
  };
}

/**
 * lib/audit/queries.ts: Audit Logs' read-only queries (setup check, the newest-first list and an
 * event's detail), for the project's database. Both API layers and both clients use it, through a
 * function that runs one parameterized statement (lib/audit/database.ts).
 */
export const writeAuditQueries = (dialect: Dialect) => code`
/** Runs one statement with its parameters and returns its rows. */
export type AuditQuery = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

const SQL = withOccurredAt(${JSON.stringify(fragments(dialect), null, 2)});

function withOccurredAt<T extends Record<string, string>>(fragments: T): T {
  const occurredAt = ${AUDIT_OCCURRED_AT_SQL}[${JSON.stringify(dialect)}];
  return Object.fromEntries(Object.entries(fragments).map(([name, sql]) => [name, sql.replace(${JSON.stringify(OCCURRED_AT)}, occurredAt)])) as T;
}
${dialect === "postgresql" ? code`
// Numbers the ? parameters as PostgreSQL's $1, $2, ... (the fragments hold no other ?).
function numbered(sql: string): string {
  let n = 0;
  return sql.replace(/\\?/g, () => "$" + ++n);
}` : code`
const numbered = (sql: string): string => sql;`}

/**
 * Whether the panel can read audit events: the AuditLogs table exists (unconfigured otherwise)
 * and has every contract column (incompatible otherwise, with the missing ones). A ready table
 * only stores events: \`capturedTables\` lists the tables whose changes are being recorded, those
 * with Audit Logs capture triggers installed, and is empty until some are.
 */
export type AuditSetup =
  | { state: "ready"; capturedTables: string[] }
  | { state: "unconfigured" }
  | { state: "incompatible"; missing: string[] };

export async function readAuditSetup(query: AuditQuery): Promise<AuditSetup> {
  const rows = await query(SQL.columns, []);
  if (rows.length === 0) return { state: "unconfigured" };
  const check = ${checkAuditLogColumns}(rows.map((row) => String(row.name)));
  if (!check.ok) return { state: "incompatible", missing: check.missing };
  const captured = await query(SQL.capturedTables, []);
  return { state: "ready", capturedTables: captured.map((row) => String(row.name)) };
}

const isoInstant = ${z}.iso.datetime({ offset: true });
const optionalText = (max: number) => ${z}.string().trim().min(1).max(max).optional();

/**
 * The list's filters and page. Every filter is optional and they combine with AND. \`record\` is a
 * record's primary key (a part of it, for composite keys), as text: it finds the events whose
 * stored records include it. \`cursor\` is the id of the last event of the previous page.
 */
export const auditListInput = ${z}.object({
  table: optionalText(255),
  operation: ${z}.enum(${AUDIT_OPERATIONS}).optional(),
  action: ${z}.enum(${AUDIT_ACTIONS}).optional(),
  actor: optionalText(1000),
  record: optionalText(1000),
  from: isoInstant.optional(),
  to: isoInstant.optional(),
  cursor: ${z}.coerce.number().int().positive().optional(),
  limit: ${z}.coerce.number().int().min(1).max(100).default(50),
});
export type AuditListInput = ${z}.infer<typeof auditListInput>;
/** The list's filters, as the viewer sends them (every one optional). */
export type AuditFilters = Omit<${z}.input<typeof auditListInput>, "cursor" | "limit">;

/** How many records an event's detail shows per page. */
export const AUDIT_RECORDS_PAGE = 25;

/** An event of the list: its metadata and the names of the fields it changed. */
export interface AuditListItem extends ${AuditEventMetadata} {
  /** Null when the payload's field list can't be read. */
  fields: string[] | null;
}

export interface AuditListResult {
  setup: AuditSetup;
  events: AuditListItem[];
  /** Pass as \`cursor\` for the next page; null on the last one. */
  nextCursor: number | null;
}

// A time bound as the database's parameter (see SQL.since).
const timeParam = (iso: string): unknown => ${dialect === "mysql" ? "Date.parse(iso) / 1000" : "new Date(iso).toISOString()"};

function readFields(value: unknown): string[] | null {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return Array.isArray(parsed) && parsed.every((field) => typeof field === "string") ? parsed : null;
}

/** The newest events matching \`input\`, one page at a time. */
export async function listAuditEvents(query: AuditQuery, input: AuditListInput): Promise<AuditListResult> {
  const setup = await readAuditSetup(query);
  if (setup.state !== "ready") return { setup, events: [], nextCursor: null };

  const where: string[] = [SQL.event];
  const params: unknown[] = [];
  const add = (condition: string, ...values: unknown[]) => {
    where.push(condition);
    params.push(...values);
  };
  if (input.table) add(SQL.table, input.table);
  if (input.operation) add(SQL.operation, input.operation);
  if (input.action) add(SQL.action, input.action);
  if (input.actor) add(SQL.actor, input.actor);
  if (input.from) add(SQL.since, timeParam(input.from));
  if (input.to) add(SQL.until, timeParam(input.to));
  if (input.record) add(SQL.record, input.record);
  if (input.cursor) add(SQL.after, input.cursor, input.cursor, input.cursor);

  // One more than a page tells whether there is a next one.
  const rows = await query(numbered(SQL.list + " WHERE " + where.join(" AND ") + SQL.order + (input.limit + 1)), params);
  const events = rows.slice(0, input.limit).map((row) => ({ ...${readAuditMetadata}(row), fields: readFields(row.fields) }));
  return { setup, events, nextCursor: rows.length > input.limit ? events[events.length - 1].id : null };
}

/** Which event to open, and which page of its records. */
export const auditEventInput = ${z}.object({
  id: ${z}.coerce.number().int().positive(),
  offset: ${z}.coerce.number().int().min(0).default(0),
  limit: ${z}.coerce.number().int().min(1).max(100).default(AUDIT_RECORDS_PAGE),
});
export type AuditEventInput = ${z}.infer<typeof auditEventInput>;

export interface AuditEventDetail extends ${AuditEventMetadata} {
  /** Null when the payload can't be read; \`payloadError\` says why. */
  fields: string[] | null;
  payloadError: string | null;
  /**
   * One page of the event's records, null when it stores none (Summary without keys). A value
   * present as null was captured as null; a field absent from before/after wasn't captured.
   */
  records: { total: number; offset: number; items: ${AuditRecordChange}[] } | null;
}

export type AuditEventResult = { setup: AuditSetup; event: AuditEventDetail | null };

// Credential values are never captured, in values or keys, but an event written by another
// source, or before a column was renamed into a credential, may hold one: it is withheld from
// every read, a record key's credential part included.
function withoutCredentials<T extends Record<string, unknown>>(values: T): T {
  return Object.fromEntries(Object.entries(values).filter(([name]) => !${isCredentialField}({ name }))) as T;
}

/** One event with a page of its records; \`event\` is null when there is no such event. */
export async function readAuditEventDetail(query: AuditQuery, input: AuditEventInput): Promise<AuditEventResult> {
  const setup = await readAuditSetup(query);
  if (setup.state !== "ready") return { setup, event: null };
  const [row] = await query(numbered(SQL.detail), [input.id]);
  if (!row) return { setup, event: null };

  const { payload, ...metadata } = ${readAuditEvent}(row);
  if (!payload.ok) return { setup, event: { ...metadata, fields: null, payloadError: payload.reason, records: null } };
  const all = payload.payload.records;
  const records = all
    ? {
        total: all.length,
        offset: input.offset,
        items: all.slice(input.offset, input.offset + input.limit).map((record) => ({
          key: withoutCredentials(record.key),
          ...(record.before ? { before: withoutCredentials(record.before) } : {}),
          ...(record.after ? { after: withoutCredentials(record.after) } : {}),
        })),
      }
    : null;
  return { setup, event: { ...metadata, fields: payload.payload.fields, payloadError: null, records } };
}
`;

/**
 * lib/audit/database.ts: runs Audit Logs' queries on the project's client. Kept apart from
 * lib/audit/queries.ts, which needs no client.
 */
export const writeAuditDatabase = (orm: "prisma" | "pure-sql") =>
  orm === "prisma"
    ? code`
import { prisma } from "@/lib/prisma";
import type { AuditQuery } from "@/lib/audit/queries";

/** Runs one Audit Logs statement on the project's Prisma Client. */
export const auditQuery: AuditQuery = (sql, params) => prisma.$queryRawUnsafe(sql, ...params);
`
    : code`
import { CompiledQuery } from "kysely";
import { db } from "@/lib/db";
import type { AuditQuery } from "@/lib/audit/queries";

/** Runs one Audit Logs statement on the project's Kysely client. */
export const auditQuery: AuditQuery = async (sql, params) =>
  (await db.executeQuery<Record<string, unknown>>(CompiledQuery.raw(sql, params))).rows;
`;

export default writeAuditQueries;
