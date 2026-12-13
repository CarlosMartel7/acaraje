import { code } from "ts-poet";
import { AUDIT_LOG_COLUMNS, AUDIT_LOG_TABLE, MAX_AUDIT_PAYLOAD_BYTES } from "../../../src/shared/audit-log";

// Written to lib/audit/contract.ts: the AuditLogs event contract as the panel reads and writes it.
// The table itself and its schema templates are described in src/shared/audit-log.ts.
const writeAuditContract = () => code`
/** The audit table's name, in every database. */
export const AUDIT_LOG_TABLE = ${JSON.stringify(AUDIT_LOG_TABLE)};

/** The columns every compatible audit table has. Extra columns are allowed and ignored. */
export const AUDIT_LOG_COLUMNS = ${JSON.stringify(AUDIT_LOG_COLUMNS)} as const;

/** The largest payload one event may hold, in UTF-8 bytes of its JSON. */
export const MAX_AUDIT_PAYLOAD_BYTES = ${MAX_AUDIT_PAYLOAD_BYTES};

/** The databases the panel reads audit events from. */
export type AuditDialect = "postgresql" | "mysql" | "sqlite";

/**
 * How a query selects occurredAt so every driver returns the same instant, whatever the time
 * zone of the database session or the panel's server: epoch milliseconds on PostgreSQL
 * (TIMESTAMPTZ) and MySQL (TIMESTAMP, which mysql2 would otherwise read as local time), and
 * SQLite's stored text or number as it is. readAuditTimestamp reads every one of them.
 */
export const AUDIT_OCCURRED_AT_SQL: Record<AuditDialect, string> = {
  postgresql: 'CAST(EXTRACT(EPOCH FROM "occurredAt") * 1000 AS BIGINT)',
  mysql: "CAST(ROUND(UNIX_TIMESTAMP(\`occurredAt\`) * 1000) AS SIGNED)",
  sqlite: '"occurredAt"',
};

/** The database operations triggers record. */
export const AUDIT_OPERATIONS = ["INSERT", "UPDATE", "DELETE"] as const;
export type AuditOperation = (typeof AUDIT_OPERATIONS)[number];

/**
 * The panel actions an event can name. Create and Duplicate are both INSERTs: only the action
 * tells an ordinary creation from a confirmed duplication. Restore (a historical edit reverted
 * from Record History) and Undo (a recent change undone from its toast) are reversals: their
 * operation is the database operation the reversal ran, and originalEventId links the event they
 * reverse when it is known. Changes made outside the panel name none.
 */
export const AUDIT_ACTIONS = ["Create", "Update", "Delete", "Duplicate", "Import", "Restore", "Undo"] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/**
 * Detailed events keep each changed record's key and captured values; Summary events keep the
 * changed field names, plus the records' keys when the trigger was configured to store them.
 */
export const CAPTURE_MODES = ["Detailed", "Summary"] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];

/** Where a change came from, when known. Changes without verified panel context have none. */
export const AUDIT_SOURCE_PANEL = "panel";

/** The payload format this panel writes and reads. */
export const AUDIT_PAYLOAD_VERSION = 1;

/**
 * A record's canonical identity: its primary-key columns, each value as text, so a lookup matches
 * the same record whatever type the key has.
 */
export type AuditRecordKey = Record<string, string>;

/**
 * One changed record. Values are keyed by column name, as recorded when the event was written.
 * A column that is present was captured, even when its value is null; a column that is absent was
 * not captured (not monitored, a credential, or unchanged by an update).
 *   INSERT: after holds the captured initial values.
 *   UPDATE: before and after hold the captured columns whose value changed.
 *   DELETE: before holds the captured last values.
 * Summary records carry only the key.
 */
export interface AuditRecordChange {
  key: AuditRecordKey;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  /** Detailed UPDATE only: changed columns whose values weren't kept. Older triggers omit this. */
  uncapturedFields?: string[];
}

/**
 * An event's payload (the payload column's JSON):
 *   fields   the monitored columns the event changed, in the order first recorded. Empty when
 *            only unmonitored columns changed: the event is recorded, with no values captured.
 *   records  Detailed: every changed record. Summary: every changed record's key when keys are
 *            stored, otherwise absent. The event's affectedCount counts records either way.
 */
export interface AuditPayload {
  version: typeof AUDIT_PAYLOAD_VERSION;
  fields: string[];
  records?: AuditRecordChange[];
}

/** One event, read from any database through any driver. */
export interface AuditEvent {
  id: number;
  /** ISO 8601, UTC. */
  occurredAt: string;
  tableName: string;
  /** INSERT, UPDATE or DELETE for events this panel's triggers record; other sources may differ. */
  operation: string;
  /** Null when the change came without panel context. */
  action: string | null;
  /** Null when no verified actor was recorded: show it as unknown. */
  actor: string | null;
  /** Null when the source is unknown. */
  source: string | null;
  captureMode: string;
  affectedCount: number;
  payload: AuditPayloadResult;
  originalEventId: number | null;
}

/** An event without its payload: what the Audit Logs list reads. */
export type AuditEventMetadata = Omit<AuditEvent, "payload">;

export type AuditPayloadResult = { ok: true; payload: AuditPayload } | { ok: false; reason: string };

/** A captured value, or the fact that the column wasn't captured. */
export type CapturedValue = { captured: true; value: unknown } | { captured: false };

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Whether the audit table's columns provide the contract; extra columns are ignored. */
export function checkAuditLogColumns(columnNames: readonly string[]): { ok: true } | { ok: false; missing: string[] } {
  const missing = AUDIT_LOG_COLUMNS.filter((column) => !columnNames.includes(column));
  return missing.length ? { ok: false, missing } : { ok: true };
}

/**
 * One side of a record's change, for one column: captured (even as null) or not captured.
 * A missing side (no before on an INSERT) captured nothing.
 */
export function capturedValue(values: Record<string, unknown> | undefined, column: string): CapturedValue {
  if (!values || !Object.prototype.hasOwnProperty.call(values, column)) return { captured: false };
  return { captured: true, value: values[column] };
}

/**
 * Reads a payload as a driver returns it: PostgreSQL's jsonb and MySQL's JSON arrive parsed,
 * SQLite's TEXT as the JSON string. Anything that doesn't follow the contract is reported, never
 * guessed at.
 */
export function readAuditPayload(raw: unknown): AuditPayloadResult {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { ok: false, reason: "the payload is not valid JSON" };
    }
  }
  if (!isObject(value)) return { ok: false, reason: "the payload is not a JSON object" };
  if (value.version !== AUDIT_PAYLOAD_VERSION) {
    return { ok: false, reason: \`the payload's version is \${JSON.stringify(value.version ?? null)}, not \${AUDIT_PAYLOAD_VERSION}\` };
  }
  const fields = value.fields;
  if (!Array.isArray(fields) || !fields.every((field) => typeof field === "string")) {
    return { ok: false, reason: "the payload's fields are not a list of column names" };
  }
  if (value.records === undefined) return { ok: true, payload: { version: AUDIT_PAYLOAD_VERSION, fields } };
  if (!Array.isArray(value.records)) return { ok: false, reason: "the payload's records are not a list" };

  const records: AuditRecordChange[] = [];
  for (const record of value.records) {
    if (!isObject(record) || !isObject(record.key) || !Object.values(record.key).every((part) => typeof part === "string")) {
      return { ok: false, reason: "a record in the payload has no valid key" };
    }
    if ((record.before !== undefined && !isObject(record.before)) || (record.after !== undefined && !isObject(record.after))) {
      return { ok: false, reason: "a record in the payload has invalid values" };
    }
    const uncaptured = record.uncapturedFields;
    if (uncaptured !== undefined && (!Array.isArray(uncaptured) || !uncaptured.every((field) => typeof field === "string"))) {
      return { ok: false, reason: "a record in the payload has an invalid list of uncaptured fields" };
    }
    records.push({
      key: record.key as AuditRecordKey,
      ...(record.before !== undefined ? { before: record.before as Record<string, unknown> } : {}),
      ...(record.after !== undefined ? { after: record.after as Record<string, unknown> } : {}),
      ...(uncaptured !== undefined ? { uncapturedFields: uncaptured } : {}),
    });
  }
  return { ok: true, payload: { version: AUDIT_PAYLOAD_VERSION, fields, records } };
}

/** The uncaptured changes to one record. Null when any change predates coverage tracking. */
export function uncapturedAuditFields(changes: AuditRecordChange[]): string[] | null {
  const fields = new Set<string>();
  for (const change of changes) {
    if (change.uncapturedFields === undefined) return null;
    for (const field of change.uncapturedFields) fields.add(field);
  }
  return [...fields];
}

// "2026-01-31 12:00:00" and "2026-01-31 12:00:00.123": SQLite's CURRENT_TIMESTAMP (what a Prisma
// SQLite table defaults to) and MySQL's text form, both UTC when the panel reads them.
const ZONELESS = /^(\\d{4}-\\d{2}-\\d{2})[ T](\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?)$/;

/**
 * An event's time as ISO 8601 UTC, from what the drivers return: a Date (pg, mysql2, Prisma), an
 * ISO string (the SQLite template's default), a zoneless UTC string, or epoch milliseconds as a
 * number or digits. Null when it can't be read.
 */
export function readAuditTimestamp(value: unknown): string | null {
  let date: Date | null = null;
  if (value instanceof Date) date = value;
  else if (typeof value === "number" || typeof value === "bigint") date = new Date(Number(value));
  else if (typeof value === "string") {
    const text = value.trim();
    const zoneless = text.match(ZONELESS);
    if (/^\\d+$/.test(text)) date = new Date(Number(text));
    else if (zoneless) date = new Date(\`\${zoneless[1]}T\${zoneless[2]}Z\`);
    else date = new Date(text);
  }
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

const readInteger = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && /^-?\\d+$/.test(value.trim())) return Number(value);
  return null;
};

const readText = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

/**
 * One audit table row's metadata. Throws when the row doesn't follow the contract's metadata (an
 * id, a time, a table, an operation, a capture mode and a count).
 */
export function readAuditMetadata(row: Record<string, unknown>): AuditEventMetadata {
  const { payload: _payload, ...metadata } = readAuditEvent({ ...row, payload: null });
  return metadata;
}

/**
 * One audit table row as an event. Throws when the row doesn't follow the contract's metadata
 * (an id, a time, a table, an operation, a capture mode and a count); a payload that doesn't
 * follow it is kept as an unreadable payload, so the event's metadata stays visible.
 */
export function readAuditEvent(row: Record<string, unknown>): AuditEvent {
  const id = readInteger(row.id);
  const occurredAt = readAuditTimestamp(row.occurredAt);
  const affectedCount = readInteger(row.affectedCount);
  const tableName = readText(row.tableName);
  const operation = readText(row.operation);
  const captureMode = readText(row.captureMode);
  if (id === null || occurredAt === null || affectedCount === null || !tableName || !operation || !captureMode) {
    throw new Error("The audit row doesn't follow the AuditLogs contract");
  }
  return {
    id,
    occurredAt,
    tableName,
    operation,
    action: readText(row.action),
    actor: readText(row.actor),
    source: readText(row.source),
    captureMode,
    affectedCount,
    payload: readAuditPayload(row.payload),
    originalEventId: readInteger(row.originalEventId),
  };
}
`;

export default writeAuditContract;
